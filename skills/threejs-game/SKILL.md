---
name: threejs-game
description: Build 3D scenes and browser games with three.js or Canvas 2D, including touch controls for phones, game loop, collisions and testing with the browser tool. Use for any game or 3D request.
---
# three.js / browser games

## Setup (no build step)
Use an import map with a pinned version, or `npm i three` with Vite. Look up the current `three` version via `web_search`; pin it.
```html
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@<PINNED>/build/three.module.js"}}</script>
<script type="module" src="game.js"></script>
```
Offline needs? download the module into the project and import it relatively.

## Game architecture
```js
const clock = new THREE.Clock();
function frame() { const dt = Math.min(clock.getDelta(), 0.05); update(dt); renderer.render(scene, camera); requestAnimationFrame(frame); }
```
- Fixed small `dt` clamp so tab switches do not teleport things.
- State object (`score`, `lives`, `phase: 'menu'|'play'|'over'`); one `update`, one `render`.
- Resize: on `resize` update camera aspect and `renderer.setSize`; cap pixel ratio with `Math.min(devicePixelRatio, 2)`.
- Performance on phones: few lights, no real-time shadows unless needed, reuse geometries/materials, instancing for many objects, dispose what you remove.

## Touch controls (required for phones)
- Virtual joystick (left thumb) + action button (right thumb) as HTML overlays with `touch-action:none` and pointer events.
- Also support keyboard (WASD/arrows) for desktop testing.
- Prevent page scroll/zoom: `meta viewport ... user-scalable=no`, `overscroll-behavior:none`.

## Gameplay checklist
Clear goal in 5 seconds, instant restart, score + best score (localStorage), difficulty ramp, juice (particles, screen shake, sound with WebAudio after first tap).

## Test (mandatory)
1. `preview`, then `browser` open 390x844. Screenshot the menu and gameplay.
2. `browser press` keys / `click` the on-screen buttons; take another screenshot; verify the score or position changed.
3. `eval` `renderer.info.render.calls` / FPS counter to catch heavy scenes.
4. Read console errors (WebGL context failures show up there; headless uses software rendering, so slow FPS there is not proof of slowness on a phone).
