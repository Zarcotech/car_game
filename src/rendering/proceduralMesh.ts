import { Geometry, Mesh } from 'playcanvas';
import type { GraphicsDevice } from 'playcanvas';

/**
 * Procedural geometry builders for the M1 highway corridor. Every builder
 * returns a {@link GeometryData} (positions + smooth normals + UVs + indices)
 * which is assembled into a PlayCanvas {@link Mesh} via {@link Mesh.fromGeometry}.
 *
 * All builders stay inside WebGL 2 limits (small vertex/index counts, 16-bit
 * indices) so the same meshes work unchanged on the WebGPU and WebGL 2 paths.
 */

export interface GeometryData {
    positions: number[];
    normals: number[];
    uvs: number[];
    indices: number[];
}

const TAU = Math.PI * 2;

function toU16(indices: number[]): Uint16Array {
    return new Uint16Array(indices);
}

/** Appends one vertex (position + normal + uv) to a mutable accumulator. */
function vertex(
    out: { positions: number[]; normals: number[]; uvs: number[] },
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number
): void {
    out.positions.push(x, y, z);
    out.normals.push(nx, ny, nz);
    out.uvs.push(u, v);
}

/**
 * Surface of revolution around the local Y axis. `profile` is a list of
 * [radius, height] points ordered from bottom to top. Normals are radial
 * (smooth around the axis), which suits tyres and rim barrels. The resulting
 * surface is open (no caps).
 */
export function latheGeometry(profile: [number, number][], segments: number): GeometryData {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rows = profile.length;

    for (let i = 0; i <= segments; i++) {
        const theta = (i / segments) * TAU;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        for (let j = 0; j < rows; j++) {
            const radius = profile[j][0];
            const height = profile[j][1];
            positions.push(radius * cos, height, radius * sin);
            normals.push(cos, 0, sin);
            uvs.push(i / segments, j / (rows - 1));
        }
    }

    for (let i = 0; i < segments; i++) {
        for (let j = 0; j < rows - 1; j++) {
            const a = i * rows + j;
            const b = (i + 1) * rows + j;
            const c = (i + 1) * rows + j + 1;
            const d = i * rows + j + 1;
            indices.push(a, b, c, a, c, d);
        }
    }

    return { positions, normals, uvs, indices };
}

/**
 * Unit box with per-face normals and 0..1 UVs per face. Used as the primitive
 * for spokes and any other rigid geometry merged into a compound mesh.
 */
export function boxGeometry(hx: number, hy: number, hz: number): GeometryData {
    const out = { positions: [] as number[], normals: [] as number[], uvs: [] as number[] };
    const indices: number[] = [];

    // Each face: normal, two tangent axes (u, v) spanning the face.
    const faces: { n: [number, number, number]; u: [number, number, number]; v: [number, number, number] }[] = [
        { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
        { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
        { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
        { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
        { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
        { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] }
    ];

    for (const face of faces) {
        const [nx, ny, nz] = face.n;
        const [ux, uy, uz] = face.u;
        const [vx, vy, vz] = face.v;
        const cx = nx * hx;
        const cy = ny * hy;
        const cz = nz * hz;
        const hu = nx !== 0 ? hz : hx;
        const hv = ny !== 0 ? hz : hy;

        const base = out.positions.length / 3;
        // Corner lattice (u, v) in [-1, 1].
        const corners: [number, number][] = [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1]
        ];
        for (const [su, sv] of corners) {
            const x = cx + ux * hu * su + vx * hv * sv;
            const y = cy + uy * hu * su + vy * hv * sv;
            const z = cz + uz * hu * su + vz * hv * sv;
            const u = (su + 1) / 2;
            const v = (sv + 1) / 2;
            vertex(out, x, y, z, nx, ny, nz, u, v);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    return { positions: out.positions, normals: out.normals, uvs: out.uvs, indices };
}

/**
 * Rotates geometry around the local X axis (used to orient radial spokes) and
 * translates it. Rotation is applied before translation.
 */
export function transformGeometry(
    data: GeometryData,
    opts: { angleX?: number; angleZ?: number; translate?: [number, number, number] }
): GeometryData {
    const { angleX = 0, angleZ = 0, translate = [0, 0, 0] } = opts;
    const cosX = Math.cos(angleX);
    const sinX = Math.sin(angleX);
    const cosZ = Math.cos(angleZ);
    const sinZ = Math.sin(angleZ);
    const positions = new Array<number>(data.positions.length);
    const normals = new Array<number>(data.normals.length);

    for (let i = 0; i < data.positions.length; i += 3) {
        let x = data.positions[i];
        let y = data.positions[i + 1];
        let z = data.positions[i + 2];
        if (angleX !== 0) {
            const ny = y * cosX - z * sinX;
            const nz = y * sinX + z * cosX;
            y = ny;
            z = nz;
        }
        if (angleZ !== 0) {
            const nx = x * cosZ - y * sinZ;
            const ny = x * sinZ + y * cosZ;
            x = nx;
            y = ny;
        }
        positions[i] = x + translate[0];
        positions[i + 1] = y + translate[1];
        positions[i + 2] = z + translate[2];
    }

    for (let i = 0; i < data.normals.length; i += 3) {
        let x = data.normals[i];
        let y = data.normals[i + 1];
        let z = data.normals[i + 2];
        if (angleX !== 0) {
            const ny = y * cosX - z * sinX;
            const nz = y * sinX + z * cosX;
            y = ny;
            z = nz;
        }
        if (angleZ !== 0) {
            const nx = x * cosZ - y * sinZ;
            const ny = x * sinZ + y * cosZ;
            x = nx;
            y = ny;
        }
        normals[i] = x;
        normals[i + 1] = y;
        normals[i + 2] = z;
    }

    return { positions, normals, uvs: data.uvs.slice(), indices: data.indices.slice() };
}

/** Merges several geometry chunks into one, rebasing indices. */
export function mergeGeometry(...chunks: GeometryData[]): GeometryData {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let base = 0;
    for (const chunk of chunks) {
        positions.push(...chunk.positions);
        normals.push(...chunk.normals);
        uvs.push(...chunk.uvs);
        for (const index of chunk.indices) {
            indices.push(index + base);
        }
        base += chunk.positions.length / 3;
    }
    return { positions, normals, uvs, indices };
}

/** Builds a PlayCanvas Mesh from GeometryData. */
export function geometryToMesh(device: GraphicsDevice, data: GeometryData): Mesh {
    const geometry = new Geometry();
    geometry.positions = new Float32Array(data.positions);
    geometry.normals = new Float32Array(data.normals);
    geometry.uvs = new Float32Array(data.uvs);
    geometry.indices = toU16(data.indices);
    return Mesh.fromGeometry(device, geometry);
}

/**
 * SUV tyre with a rounded sidewall profile and a flat tread band, axis along
 * local X. `radius` and `width` are the outer tread radius and section width.
 * UVs wrap the tread around `u` and run across the width in `v`, ready for a
 * canvas tread texture.
 */
export function buildTyreMesh(device: GraphicsDevice, radius: number, width: number): Mesh {
    const halfWidth = width / 2;
    const rimRadius = radius * 0.58;
    const profile: [number, number][] = [
        [rimRadius, -halfWidth],
        [radius * 0.74, -halfWidth + 0.012],
        [radius * 0.93, -halfWidth + 0.03],
        [radius - 0.008, -halfWidth + 0.05],
        [radius, -halfWidth + 0.09],
        [radius, halfWidth - 0.09],
        [radius - 0.008, halfWidth - 0.05],
        [radius * 0.93, halfWidth - 0.03],
        [radius * 0.74, halfWidth - 0.012],
        [rimRadius, halfWidth]
    ];
    return geometryToMesh(device, transformGeometry(latheGeometry(profile, 28), { angleZ: Math.PI / 2 }));
}

/**
 * Alloy rim with an open barrel, five full-width radial spokes (visible from
 * both sides of the wheel) and a central hub, axis along local X.
 */
export function buildRimMesh(device: GraphicsDevice, radius: number, width: number): Mesh {
    const rimRadius = radius * 0.58;
    const halfWidth = width / 2;

    // Barrel: a thin open cylinder around Y, rotated so its axis is X.
    const barrel = transformGeometry(
        latheGeometry(
            [
                [rimRadius, -halfWidth],
                [rimRadius, halfWidth]
            ],
            24
        ),
        {
            angleZ: Math.PI / 2
        }
    );
    // Hub: a short open cylinder around X, spanning slightly past the spokes.
    const hub = transformGeometry(
        latheGeometry(
            [
                [rimRadius * 0.2, -halfWidth * 1.02],
                [rimRadius * 0.2, halfWidth * 1.02]
            ],
            16
        ),
        { angleZ: Math.PI / 2 }
    );

    // Five radial spokes spanning the full barrel width so the face reads from
    // either side; each is a box whose length runs along local Y (the radial
    // direction after the X rotation below).
    const spokes: GeometryData[] = [];
    for (let k = 0; k < 5; k++) {
        const angle = (k / 5) * TAU;
        const spoke = transformGeometry(boxGeometry(halfWidth * 0.96, rimRadius * 0.4, rimRadius * 0.2), {
            angleX: angle,
            translate: [0, rimRadius * 0.58 * Math.cos(angle), rimRadius * 0.58 * Math.sin(angle)]
        });
        spokes.push(spoke);
    }

    return geometryToMesh(device, mergeGeometry(barrel, ...spokes, hub));
}

/**
 * Sky dome (upper hemisphere) with UVs mapped so `v = 0` at the horizon and
 * `v = 1` at the zenith. Normals point inward for an unlit gradient sky.
 */
export function buildSkyDomeMesh(device: GraphicsDevice, radius: number, segments: number, rings: number): Mesh {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let ring = 0; ring <= rings; ring++) {
        const elev = (ring / rings) * (Math.PI / 2);
        const y = Math.sin(elev) * radius;
        const ringRadius = Math.cos(elev) * radius;
        for (let seg = 0; seg <= segments; seg++) {
            const theta = (seg / segments) * TAU;
            const x = Math.cos(theta) * ringRadius;
            const z = Math.sin(theta) * ringRadius;
            positions.push(x, y, z);
            // Inward normals so the dome is lit/rendered from the inside.
            normals.push(-x / radius, -y / radius, -z / radius);
            // v = 0 at the zenith (canvas top) and v = 1 at the horizon.
            uvs.push(seg / segments, 1 - ring / rings);
        }
    }

    const vertsPerRing = segments + 1;
    for (let ring = 0; ring < rings; ring++) {
        for (let seg = 0; seg < segments; seg++) {
            const a = ring * vertsPerRing + seg;
            const b = a + vertsPerRing;
            const c = b + 1;
            const d = a + 1;
            // Winding chosen so the inward-facing side is the front face.
            indices.push(a, b, c, a, c, d);
        }
    }

    return geometryToMesh(device, { positions, normals, uvs, indices });
}
