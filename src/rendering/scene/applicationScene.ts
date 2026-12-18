import { Color, Entity, StandardMaterial } from 'playcanvas';
import type { AppBase } from 'playcanvas';

export interface ApplicationScene {
    root: Entity;
    camera: Entity;
    light: Entity;
    dispose(): void;
}

/**
 * AmeriDrive application bootstrap stage. This replaces the PlayCanvas starter
 * smoke scene with the real application scene shell: a composed camera,
 * lighting, and a static staging surface that proves the render pipeline is
 * live without any gameplay or animated starter geometry.
 */
export function createApplicationScene(app: AppBase): ApplicationScene {
    const stage = new Entity('AmeriDriveStage');
    app.root.addChild(stage);

    const camera = new Entity('MainCamera');
    camera.addComponent('camera', {
        clearColor: new Color(0.055, 0.085, 0.13),
        fov: 55,
        nearClip: 0.1,
        farClip: 600
    });
    camera.setPosition(0, 2.6, 9.5);
    camera.lookAt(0, 1.0, -10);
    stage.addChild(camera);

    const light = new Entity('SunLight');
    light.addComponent('light', {
        type: 'directional',
        color: new Color(1.0, 0.94, 0.84),
        intensity: 1.5
    });
    light.setEulerAngles(52, 26, 0);
    stage.addChild(light);

    const groundMaterial = new StandardMaterial();
    groundMaterial.diffuse = new Color(0.075, 0.1, 0.145);
    groundMaterial.gloss = 0.18;
    groundMaterial.metalness = 0.05;
    groundMaterial.update();

    const ground = new Entity('StageGround');
    ground.addComponent('render', {
        type: 'box',
        material: groundMaterial,
        castShadows: false,
        receiveShadows: true
    });
    ground.setLocalScale(80, 0.2, 160);
    ground.setLocalPosition(0, -0.1, -55);
    stage.addChild(ground);

    const laneMaterial = new StandardMaterial();
    laneMaterial.diffuse = new Color(0.3, 0.68, 0.86);
    laneMaterial.emissive = new Color(0.03, 0.12, 0.18);
    laneMaterial.gloss = 0.35;
    laneMaterial.update();

    const edgeMaterial = new StandardMaterial();
    edgeMaterial.diffuse = new Color(0.72, 0.78, 0.86);
    edgeMaterial.emissive = new Color(0.04, 0.05, 0.07);
    edgeMaterial.gloss = 0.25;
    edgeMaterial.update();

    const addMarker = (
        name: string,
        material: StandardMaterial,
        x: number,
        z: number,
        sx: number,
        sz: number
    ): void => {
        const marker = new Entity(name);
        marker.addComponent('render', {
            type: 'box',
            material,
            castShadows: false,
            receiveShadows: false
        });
        marker.setLocalScale(sx, 0.02, sz);
        marker.setLocalPosition(x, 0.015, z);
        stage.addChild(marker);
    };

    addMarker('StageEdgeLeft', edgeMaterial, -7.2, -45, 0.16, 120);
    addMarker('StageEdgeRight', edgeMaterial, 7.2, -45, 0.16, 120);
    for (let i = 0; i < 10; i++) {
        addMarker(`StageLaneDash${i + 1}`, laneMaterial, 0, 8 - i * 9, 0.14, 3.4);
    }

    return {
        root: stage,
        camera,
        light,
        dispose(): void {
            stage.destroy();
            groundMaterial.destroy();
            laneMaterial.destroy();
            edgeMaterial.destroy();
        }
    };
}
