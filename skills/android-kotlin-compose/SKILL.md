---
name: android-kotlin-compose
description: Build a native Android app in Kotlin with Jetpack Compose, Material 3, ViewModel, Room/DataStore and produce a debug APK via Gradle. Use after app-development picks the native Android route.
---
# Android (Kotlin + Jetpack Compose)

## Project shape
```
app/
  build.gradle.kts
  src/main/AndroidManifest.xml
  src/main/java/com/example/app/
    MainActivity.kt          setContent { AppTheme { AppNav() } }
    ui/theme/                Color.kt Theme.kt Type.kt
    ui/screens/              one file per screen (Composable + UiState)
    data/                    Room entities/DAO, repository, DataStore
    domain/                  models, use cases
    di/                      (optional) Hilt modules
build.gradle.kts  settings.gradle.kts  gradle/libs.versions.toml
```
Use the **version catalog** (`libs.versions.toml`) and the Compose BOM so versions stay aligned. Look up current AGP / Kotlin / Compose BOM versions with `web_search` before writing the Gradle files; never guess them.

## Architecture rules
- Single Activity, Navigation Compose. One `ViewModel` per screen exposing `StateFlow<UiState>`; the UI collects with `collectAsStateWithLifecycle()`.
- Unidirectional data flow: UI sends events up, state flows down. No business logic in composables.
- Coroutines: `viewModelScope`, `Dispatchers.IO` for disk/network. Never block the main thread.
- Persistence: Room for structured data, DataStore for settings. Networking: Retrofit/Ktor + kotlinx.serialization.
- Material 3 theming, dynamic color on Android 12+, dark mode, edge-to-edge, 48dp touch targets, content descriptions.

## Manifest and permissions
Declare only needed permissions; request runtime permissions with the Activity Result API. `INTERNET` for network. Set `android:exported` explicitly on every component. Use a unique `applicationId`.

## Build (cloud terminal recommended)
```sh
# needs JDK 17 and the Android SDK (cmdline-tools, platform, build-tools)
./gradlew assembleDebug --no-daemon
./gradlew testDebugUnitTest lintDebug
```
Output APK: `app/build/outputs/apk/debug/app-debug.apk`. Deliver it with `show_file` (cloud chats copy it down automatically). If the SDK is missing, install `cmdline-tools` and accept licenses with `sdkmanager --licenses`; if it cannot be installed in this environment, say so and give the Gradle project plus exact build steps instead of pretending it built.

## Verification checklist
- Build passes with no errors; lint has no new errors.
- Unit tests for ViewModels/repositories (fake data sources).
- Screens covered: empty, loading, error, content. Rotation/process death safe (state in ViewModel or `rememberSaveable`).
- No secrets in the repo; ProGuard/R8 rules if you enable minify.

## Common traps
- Compose compiler/Kotlin version mismatch -> use the Kotlin Compose Gradle plugin that matches your Kotlin version.
- Forgetting `android:usesCleartextTraffic` rules: use HTTPS.
- Heavy work in `onCreate` -> move to ViewModel/WorkManager.
- WebView-based apps (browsers): enable only the JS interfaces you need; handle `onRenderProcessGone`.
