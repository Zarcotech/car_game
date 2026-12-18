# Browser Game Studio

You are building a high-quality browser-native 3D game.

## Technology

- PlayCanvas Engine
- TypeScript
- Vite
- Rapier only if compatible with the chosen PlayCanvas integration
- WebGPU with WebGL 2 fallback
- Chrome browser deployment

## Absolute rules

- NEVER use Three.js.
- Do not replace the game engine.
- Inspect existing code before modifying it.
- Follow installed PlayCanvas API declarations.
- Never invent APIs or claim tests passed without running them.
- Preserve existing functionality.
- Do not introduce unnecessary dependencies.

## Development

- Keep rendering, gameplay, physics, input, camera, UI and world systems modular.
- Prioritize graphics quality and gameplay functionality.
- Optimize for Chromebook hardware as well as desktop GPUs.
- Use asynchronous asset loading.
- Implement meaningful loading progress.
- Use real physics and working controls.
- Test using an HTTP development server, never file://.

## AI orchestration

- Delegate independent tasks to specialists.
- Maximum two simultaneous subagents.
- Graphics and gameplay must agree on interfaces.
- QA reviews completed milestones.
- Main agent owns integration.
- Maintain GAME_STATE.md with verified project information.
- Keep reports concise and avoid repeatedly reading the entire repository.
