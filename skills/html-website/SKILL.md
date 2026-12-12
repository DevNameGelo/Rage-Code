---
name: html-website
description: Build a static website with plain HTML, CSS and vanilla JavaScript (no build step) - landing pages, portfolios, small tools, forms, simple games. Use after web-development picks the "static" route.
---
# HTML / CSS / JS website

## File layout
```
site/
  index.html
  style.css
  script.js
  assets/        (svg, icons; optional)
```
Single-file (`index.html` with `<style>` and `<script>`) is fine for tiny pages; split files once past ~300 lines. Always use relative paths so the `preview` tool can serve the folder.

## Starter skeleton (adapt, do not paste blindly)
```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Brand - short promise</title>
  <meta name="description" content="One sentence for search results.">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="nav"><a class="logo" href="#">Brand</a><nav><a href="#features">Features</a><a href="#contact">Contact</a></nav></header>
  <main>
    <section class="hero"><h1>Clear headline</h1><p>One supporting sentence.</p><a class="btn" href="#contact">Get started</a></section>
    <section id="features" class="grid">...</section>
    <section id="contact">...</section>
  </main>
  <footer>&copy; 2026 Brand</footer>
  <script src="script.js" defer></script>
</body>
</html>
```
```css
:root{--bg:#0f1115;--fg:#f2f3f5;--muted:#9aa3b2;--accent:#6c8cff;--radius:14px}
@media (prefers-color-scheme:light){:root{--bg:#fff;--fg:#14161a;--muted:#5b6472}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));max-width:1100px;margin:auto;padding:24px 16px}
.btn{display:inline-block;min-height:44px;padding:12px 20px;border-radius:var(--radius);background:var(--accent);color:#fff;text-decoration:none}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
```

## JavaScript rules
- `defer` on scripts; query elements once; use event listeners, not inline `onclick`.
- Persist small state in `localStorage` inside try/catch (private mode can throw).
- Forms: `preventDefault`, validate, show inline errors and a success state. No real backend? say so and simulate.
- Use `fetch` only to URLs that exist; handle failure with a visible message.
- Animations: CSS transitions/keyframes first, `IntersectionObserver` for scroll reveals, `requestAnimationFrame` for canvas.

## Test checklist (use RageCode tools)
1. `preview` path `site` -> `browser` open the URL at 390x844 and 1280x800.
2. Read `Console:`. Zero errors/warnings that you caused.
3. `browser click` each nav link and button; `type` into each input; confirm results in the next screenshot.
4. `browser eval` `document.documentElement.scrollWidth <= innerWidth` is `true`.
5. Fix and retest until clean. Offer `open_on_phone` or the Preview tab to the user.
