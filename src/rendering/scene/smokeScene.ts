import { Color, Entity } from 'playcanvas';
import type { AppBase } from 'playcanvas';

export interface SmokeScene {
    cube: Entity;
    camera: Entity;
    light: Entity;
    dispose(): void;
}

/**
 * Temporary M0 smoke scene: preserves the starter's rotating-cube sanity check
 * inside the PlayCanvas adapter boundary. M1/M2 replace it with real world
 * rendering.
 */
export function createSmokeScene(app: AppBase): SmokeScene {
    const cube = new Entity('cube');
    cube.addComponent('render', { type: 'box' });
    app.root.addChild(cube);

    const camera = new Entity('camera');
    camera.addComponent('camera', { clearColor: new Color(0.36, 0.47, 0.68) });
    camera.setPosition(0, 0, 3);
    app.root.addChild(camera);

    const light = new Entity('light');
    light.addComponent('light');
    light.setEulerAngles(45, 0, 0);
    app.root.addChild(light);

    const onUpdate = (dt: number): void => {
        cube.rotate(10 * dt, 20 * dt, 30 * dt);
    };
    app.on('update', onUpdate);

    return {
        cube,
        camera,
        light,
        dispose(): void {
            app.off('update', onUpdate);
            cube.destroy();
            camera.destroy();
            light.destroy();
        }
    };
}
