---
name: nextjs-app
description: Build a Next.js (App Router, TypeScript, Tailwind) web app - multi-page sites, dashboards, auth, API routes, database. Use after web-development picks the "Next.js" route.
---
# Next.js app

## Create
```sh
npx create-next-app@latest APP --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --yes
cd APP && npm run dev -- -H 0.0.0.0 -p 3000
```
Check `node -v` (Next needs a current Node LTS). On a phone/Termux the install is heavy: prefer the cloud terminal (`/cloud`, then run these commands there). Start dev servers with `start_process`, never `run_command`.

## Structure (App Router)
```
src/app/layout.tsx        root layout, fonts, metadata
src/app/page.tsx          home (server component by default)
src/app/(group)/route/page.tsx
src/app/api/thing/route.ts   GET/POST handlers
src/components/           reusable UI
src/lib/                  db, utils, validators
public/                   static files
```
Rules: server components by default; add `"use client"` only for state, effects, event handlers, browser APIs. Fetch data in server components or route handlers, not in `useEffect` when avoidable. Use `next/link`, `next/image` (with width/height) and `next/font`. Export `metadata` for SEO.

## Data / auth / forms
- Validate every input with `zod` on the server. Return typed errors.
- Server Actions (`"use server"`) for form mutations; revalidate with `revalidatePath`.
- Database: SQLite via `better-sqlite3`/Drizzle for simple apps, Postgres (Neon/Supabase) for hosted. Keep secrets in `.env.local`, never commit it, never expose without `NEXT_PUBLIC_`.
- Auth: Auth.js (NextAuth) or Clerk; do not hand-roll password storage. If hashing is unavoidable use `bcrypt`/`argon2`.

## Quality
- TypeScript strict; no `any` unless justified. Run `npx tsc --noEmit` and `npm run lint`.
- Loading and error states: `loading.tsx`, `error.tsx`, `not-found.tsx`.
- Responsive Tailwind, mobile first (`sm: md: lg:`). Dark mode via `dark:` classes.
- Accessibility: labels, focus rings, semantic landmarks.

## Verify (mandatory)
1. `npm run build` must pass (this catches type and lint errors that `dev` hides).
2. `start_process` `npm run dev` (or `npm start` after build); wait for "Ready".
3. `browser` open `http://127.0.0.1:3000` at 390x844 and desktop. Click through every route and form; read the console.
4. Fix, rebuild, retest. Report the URL, scripts (`dev`, `build`, `start`) and env vars needed.

## Deploy notes
Vercel: push to GitHub, import the repo, set env vars. Self-host: `npm run build && npm start` behind a reverse proxy. Static export (`output: 'export'`) only if no server features are used.
