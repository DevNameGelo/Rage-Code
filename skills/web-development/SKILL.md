---
name: web-development
description: Use FIRST whenever the user asks for a website, landing page, web app, portfolio, dashboard, store or any HTML/CSS/JS/Next.js page (also "gumawa ng website"). Picks the right stack, sets design and quality rules, and the build-test-fix loop.
---
# Web development (master skill)

Load this before writing any web code. It decides the stack, then hands off.

## 1. Pick the stack (decide in one step, do not ask unless truly unclear)
| Request looks like | Use | Next skill |
|---|---|---|
| landing page, portfolio, one-page site, small tool, calculator, game page, "simple website" | plain HTML + CSS + JS (no build) | `html-website` |
| multi-page app, login/accounts, database, API routes, SEO-heavy site, dashboard, blog/CMS, "Next.js", "React" | Next.js (App Router, TypeScript) | `nextjs-app` |
| needs a server/API/database behind it | add | `backend-api` |
| should install on a phone like an app | add | `pwa-app` |
| 3D scene or game | | `threejs-game` |

Default to the **simplest stack that satisfies the request**. Static HTML beats Next.js for anything without server logic.

## 2. Before coding: write a 5-line brief
Audience, goal of the page, sections, tone/colors, must-have features. If the user gave a topic only, invent sensible content (real-sounding copy, no "Lorem ipsum").

## 3. Design rules (what makes it look professional)
- Mobile-first: design at 390px wide, then enhance for 768px and 1200px. Add `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- One accent color + neutrals. Define CSS variables (`--bg --fg --accent --muted --radius`). Support dark mode with `prefers-color-scheme`.
- Type scale: 16px body min, line-height 1.5, headings with `clamp()`. Max 2 font families (system font stack is fine).
- Spacing in a 4/8px scale. Generous whitespace. Max content width ~1100px, centered.
- Real hierarchy: hero (headline + subline + one primary button), proof/features, details, call to action, footer.
- Buttons: min 44px tall tap target, visible `:hover`, `:focus-visible`, `:active`.
- Images: use inline SVG, CSS gradients, emoji or generated shapes. Never hotlink random image URLs that may 404. Add `alt`.
- Motion: small, purposeful (150-300ms), respect `prefers-reduced-motion`.
- Accessibility: semantic tags (`header nav main section footer`), labels on inputs, contrast >= 4.5:1, keyboard reachable.
- SEO basics: `<title>`, meta description, one `<h1>`, Open Graph tags.

## 4. Build-test-fix loop (mandatory, never say "done" without it)
1. Write files (small files first, then fill in).
2. Serve: static -> `preview` tool; dev server -> `start_process` then read its log.
3. `browser` open at **390x844** and screenshot; then 1280x800. Read the console output.
4. Click the main buttons/forms with `browser` (`click`, `type`). Check results visually.
5. Fix every console error, overflow, overlap, unreadable text, broken link. Re-test.
6. Report: what was built, how to open it, what you tested.

## 5. Pitfalls
- Horizontal scroll on mobile = a bug. Check `document.documentElement.scrollWidth <= innerWidth` with `browser eval`.
- Do not leave TODO placeholders or dead buttons. Every visible control must work.
- Heavy installs (`npm install` for Next.js) on a phone are slow: suggest `/cloud` if the device is low on RAM.
- Never put API keys in front-end code.
