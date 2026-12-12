---
name: app-development
description: Use FIRST when the user asks for a mobile app, Android app, APK, phone app, installable app or desktop app (also "gumawa ng app"). Chooses PWA vs native Android vs cross-platform and sets the delivery plan.
---
# App development (master skill)

## Choose the route
| Situation | Route | Skill |
|---|---|---|
| Needs to work on any phone quickly, no store, simple features, offline OK | **PWA** (installable web app) | `pwa-app` |
| User explicitly wants an APK / Android app, uses device features (notifications, sensors, files, background work), or a native browser/tool | **Native Android** (Kotlin + Jetpack Compose) | `android-kotlin-compose` |
| iOS + Android from one codebase, JS skills | Expo / React Native | follow Expo docs; same test loop |
| Desktop app | Tauri or Electron wrapping a web UI | build the UI with `web-development` first |

If unsure, build the PWA first (fast, testable in the browser tool) and offer native later.

## Always
1. Write a short spec: name, package id (`com.name.app`), screens, data, permissions, offline needs.
2. Build the smallest working vertical slice first (one screen, real data flow), then add screens.
3. Keep state in one place (ViewModel / store), UI stateless where possible.
4. Handle empty, loading, error and offline states on every screen.
5. Ask only for permissions you use; explain why in the UI.
6. Never hardcode secrets. Use build config / user-provided keys stored locally.

## Delivery
- PWA: a served folder + install instructions.
- Android: a debug APK path (`app/build/outputs/apk/debug/app-debug.apk`) delivered with `show_file`; list the exact install steps.
- Heavy builds (Gradle) belong on the cloud terminal (`/cloud`); a phone will be slow or run out of memory.

## Verify
- PWA: browser tool at 390x844, Lighthouse-style checks (manifest, service worker, offline reload).
- Android: `./gradlew assembleDebug` must succeed with zero errors; run unit tests; list any warnings you chose to ignore. State plainly that you could not run it on a device if you could not.
