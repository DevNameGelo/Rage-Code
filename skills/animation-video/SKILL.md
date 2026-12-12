---
name: animation-video
description: Make animations and videos (cartoons, explainers, vertical shorts, motion graphics, stick-figure stories) by rendering HTML/SVG/canvas frames with render_frames and encoding MP4 with make_video. Use for any animation, video or motion request.
---
# Animation and video pipeline

RageCode renders a page by calling `window.renderFrame(i)` for each frame, screenshotting it, then encodes frames with ffmpeg. **Deterministic frames** are the whole trick: frame `i` must look identical every time you draw it.

## Step 1 - plan (write it down)
- Format: vertical 720x1280 (shorts), 1280x720 (landscape), 1080x1080 (square). fps 24 (cinematic) or 30. Duration -> `count = fps * seconds` (max 1800 frames per render).
- Storyboard: list scenes with start/end frame, what moves, narration/subtitle text.
- Keep a `timeline` array so changes are easy:
```js
const FPS = 24;
const timeline = [
  { name: 'intro', from: 0,   to: 48,  draw: (t, f) => scene1(t, f) },   // t = 0..1 progress, f = local frame
  { name: 'main',  from: 48,  to: 168, draw: (t, f) => scene2(t, f) },
];
```

## Step 2 - the page
```html
<canvas id="c" width="720" height="1280"></canvas>
<script>
const ctx = document.getElementById('c').getContext('2d');
const ease = (t) => t * t * (3 - 2 * t);               // smoothstep
const lerp = (a, b, t) => a + (b - a) * t;
window.renderFrame = (i) => {
  const s = timeline.find((x) => i >= x.from && i < x.to) || timeline.at(-1);
  const t = (i - s.from) / Math.max(1, s.to - s.from);
  ctx.clearRect(0, 0, 720, 1280);
  s.draw(ease(t), i - s.from);
};
</script>
```
Rules: no `Date.now()`, no `Math.random()` without a seeded PRNG, no `setTimeout`/rAF loops driving state. Derive everything from `i`. Preload images/fonts before the first frame (draw once, `await document.fonts.ready`). SVG/CSS also works: set attributes/`style` from `i`.

Techniques: easing for natural motion, squash and stretch, anticipation, parallax layers, camera = translate/scale of a root group, stick figures from lines and circles with joint angles driven by `sin`, text reveals by slicing characters, subtitles at the bottom safe area (keep 10% margins).

## Step 3 - test one frame first
1. `preview` the folder; `render_frames` with `count: 1` (or a few) at the final size.
2. `show_file`/screenshot the frame and `ask_user` to approve the look BEFORE rendering everything.
3. Render all frames to `frames/` (`frame-00000.png`...). Large jobs: use `/cloud`.
4. `make_video` `{framesDir:'frames', fps:24, audio:'optional.mp3'}`. Output is yuv420p H.264 MP4 (plays everywhere).
5. `show_file` the MP4. Report resolution, fps, duration.

## Recovery and speed
- If a render stops, list `frames/`, find the last good index, and re-render from there (call `render_frames` into the same folder with a page that offsets `i`), then encode.
- Lower the resolution while iterating (360x640), full size for the final.
- Audio: generate or use a provided file; `-shortest` is applied so video length wins.

## Pitfalls
- Flicker = non-deterministic drawing. Blurry text = canvas size differs from viewport size.
- Odd dimensions break encoders (RageCode pads to even).
- Do not exceed the 1800-frame cap; split long videos into parts.
