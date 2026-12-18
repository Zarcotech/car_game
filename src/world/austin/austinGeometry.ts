import { Entity, MeshInstance } from 'playcanvas';
import type { GraphicsDevice, Mesh, StandardMaterial } from 'playcanvas';

import {
    boxGeometry,
    geometryToMesh,
    latheGeometry,
    mergeGeometry,
    transformGeometry
} from '../../rendering/proceduralMesh.ts';
import type { GeometryData } from '../../rendering/proceduralMesh.ts';

import type { WorldPoint } from './austinGeo.ts';

/**
 * Per-chunk static geometry builder. All boxes/ribbons/primitives are emitted
 * into buckets keyed by shared material and merged into one mesh instance per
 * material per chunk, keeping draw calls low and disposal simple.
 */

export interface Vec3 {
    x: number;
    y: number;
    z: number;
}

export interface BucketSpec {
    name: string;
    material: StandardMaterial;
    castShadows: boolean;
}

/** Rotates geometry around the Y axis then translates it (yaw placement). */
export function transformGeometryYaw(
    data: GeometryData,
    yawRad: number,
    translate: [number, number, number]
): GeometryData {
    const cos = Math.cos(yawRad);
    const sin = Math.sin(yawRad);
    const positions = new Array<number>(data.positions.length);
    const normals = new Array<number>(data.normals.length);
    for (let i = 0; i < data.positions.length; i += 3) {
        const x = data.positions[i];
        const y = data.positions[i + 1];
        const z = data.positions[i + 2];
        positions[i] = x * cos + z * sin + translate[0];
        positions[i + 1] = y + translate[1];
        positions[i + 2] = -x * sin + z * cos + translate[2];
        const nx = data.normals[i];
        const ny = data.normals[i + 1];
        const nz = data.normals[i + 2];
        normals[i] = nx * cos + nz * sin;
        normals[i + 1] = ny;
        normals[i + 2] = -nx * sin + nz * cos;
    }
    return { positions, normals, uvs: data.uvs.slice(), indices: data.indices.slice() };
}

const MAX_VERTS_PER_MESH = 60000;

export class ChunkGeometry {
    private readonly buckets = new Map<StandardMaterial, GeometryData[]>();
    private readonly meshes: Mesh[] = [];
    readonly specs: BucketSpec[];

    constructor(specs: BucketSpec[]) {
        this.specs = specs;
    }

    private push(material: StandardMaterial, geom: GeometryData): void {
        let list = this.buckets.get(material);
        if (!list) {
            list = [];
            this.buckets.set(material, list);
        }
        list.push(geom);
    }

    /** Axis-aligned or yaw-rotated box, `half` = half extents, `at` = centre. */
    addBox(material: StandardMaterial, at: Vec3, half: Vec3, yawDeg = 0): void {
        if (yawDeg === 0) {
            this.push(
                material,
                transformGeometry(boxGeometry(half.x, half.y, half.z), {
                    translate: [at.x, at.y, at.z]
                })
            );
            return;
        }
        this.push(
            material,
            transformGeometryYaw(boxGeometry(half.x, half.y, half.z), (yawDeg * Math.PI) / 180, [at.x, at.y, at.z])
        );
    }

    private rightAt(pts: WorldPoint[], i: number): WorldPoint {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const dx = next.x - prev.x;
        const dz = next.z - prev.z;
        const len = Math.hypot(dx, dz) || 1;
        return { x: -dz / len, z: dx / len };
    }

    /**
     * Flat ribbon between two lateral offsets (negative = left of travel) along
     * a polyline. UVs: u spans the offsets in metres, v is the distance along
     * in metres (so metre-based material tiling just works).
     */
    addRibbon(material: StandardMaterial, pts: WorldPoint[], offA: number, offB: number, yTop: number): void {
        if (pts.length < 2) {
            return;
        }
        const positions: number[] = [];
        const normals: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        let dist = 0;
        for (let i = 0; i < pts.length; i++) {
            if (i > 0) {
                dist += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
            }
            const r = this.rightAt(pts, i);
            positions.push(
                pts[i].x + r.x * offA,
                yTop,
                pts[i].z + r.z * offA,
                pts[i].x + r.x * offB,
                yTop,
                pts[i].z + r.z * offB
            );
            normals.push(0, 1, 0, 0, 1, 0);
            uvs.push(0, dist, Math.abs(offB - offA), dist);
            if (i > 0) {
                const p = (i - 1) * 2;
                // CCW-from-above winding so the top face is front-facing (+Y normal).
                indices.push(p, p + 1, p + 3, p, p + 3, p + 2);
            }
        }
        this.push(material, { positions, normals, uvs, indices });
    }

    /** Vertical wall (guardrail beam) along a polyline at a lateral offset. */
    addWall(material: StandardMaterial, pts: WorldPoint[], offset: number, yBottom: number, height: number): void {
        if (pts.length < 2) {
            return;
        }
        const positions: number[] = [];
        const normals: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        let dist = 0;
        for (let i = 0; i < pts.length; i++) {
            if (i > 0) {
                dist += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
            }
            const r = this.rightAt(pts, i);
            const x = pts[i].x + r.x * offset;
            const z = pts[i].z + r.z * offset;
            positions.push(x, yBottom, z, x, yBottom + height, z);
            normals.push(r.x, 0, r.z, r.x, 0, r.z);
            uvs.push(dist, 0, dist, 1);
            if (i > 0) {
                const p = (i - 1) * 2;
                indices.push(p, p + 1, p + 3, p, p + 3, p + 2);
            }
        }
        this.push(material, { positions, normals, uvs, indices });
    }

    /** Lathe-based solid of revolution (tree trunks, foliage cones, mesas). */
    addLathe(material: StandardMaterial, profile: [number, number][], segments: number, at: Vec3, scaleY = 1): void {
        const geom = latheGeometry(profile, segments);
        const positions: number[] = [];
        const normals: number[] = [];
        const uvs: number[] = [];
        for (let i = 0; i < geom.positions.length; i += 3) {
            positions.push(
                geom.positions[i] + at.x,
                geom.positions[i + 1] * scaleY + at.y,
                geom.positions[i + 2] + at.z
            );
            normals.push(geom.normals[i], geom.normals[i + 1], geom.normals[i + 2]);
            uvs.push(geom.uvs[(i / 3) * 2], geom.uvs[(i / 3) * 2 + 1]);
        }
        this.push(material, { positions, normals, uvs, indices: geom.indices.slice() });
    }

    /** Builds one render entity per material bucket (split at 16-bit index). */
    buildMeshEntities(device: GraphicsDevice, parent: Entity): void {
        for (const [material, chunks] of this.buckets) {
            if (chunks.length === 0) {
                continue;
            }
            const spec = this.specs.find((s) => s.material === material);
            const castShadows = spec?.castShadows ?? false;
            let batch: GeometryData[] = [];
            let verts = 0;
            const flush = (): void => {
                if (batch.length === 0) {
                    return;
                }
                const mesh = geometryToMesh(device, mergeGeometry(...batch));
                this.meshes.push(mesh);
                const entity = new Entity(`ChkMesh-${spec?.name ?? 'static'}`);
                const instance = new MeshInstance(mesh, material);
                instance.castShadows = castShadows;
                entity.addComponent('render', {
                    meshInstances: [instance],
                    castShadows,
                    receiveShadows: true
                });
                parent.addChild(entity);
                batch = [];
                verts = 0;
            };
            for (const chunk of chunks) {
                if (verts + chunk.positions.length / 3 > MAX_VERTS_PER_MESH) {
                    flush();
                }
                batch.push(chunk);
                verts += chunk.positions.length / 3;
            }
            flush();
        }
        this.buckets.clear();
    }

    /** Destroys meshes built by `buildMeshEntities` (entities own the rest). */
    destroyMeshes(): void {
        for (const mesh of this.meshes) {
            mesh.destroy();
        }
        this.meshes.length = 0;
    }
}
