# Building the FieldPulse Android app (pilot)

The Android project is in `app/android/` (Capacitor 9, app id `com.fieldpulse.app`, Android 8.0+ / API 26+,
built against API 37). The app uses the phone's location only when a rep taps Check in / Check out, and the
camera only when they add a photo.

## Tools needed on the build PC (one-time, about 500 MB)
| Tool | Version | Status on the dev PC (2026-12-02) |
|---|---|---|
| Node | 24+ (Capacitor 9 CLI) | v22 installed; the commands below run Node 24 through `npx -p node@24` |
| JDK | 21 (Temurin or Microsoft OpenJDK) | **missing** |
| Android SDK platform | 37 + build-tools 37 | SDK present, only platforms 32–33; **platform 37 missing** |
| Gradle | downloaded by `gradlew` on first build | not yet |

Install (needs permission for the downloads):
```
winget install --id EclipseAdoptium.Temurin.21.JDK
setx JAVA_HOME "C:\Program Files\Eclipse Adoptium\jdk-21..."   # the folder winget created
%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin\sdkmanager "platforms;android-37" "build-tools;37.0.0"
```

## Build a test APK (debug, for the pilot phones)
```
cd app
npm run build
npx -y -p node@24 node node_modules/@capacitor/cli/bin/capacitor sync android
cd android
gradlew.bat assembleDebug
```
The APK is `app/android/app/build/outputs/apk/debug/app-debug.apk`. Send it to the reps' phones
(WhatsApp/Drive) and allow "install unknown apps" once. APKs are git-ignored.

## Before the Play Store (later)
- Create an upload keystore and keep it in the password manager; never commit it (`*.jks`, `*.keystore` are ignored).
- `gradlew.bat bundleRelease` → `.aab`, upload to Play Console ($25 one-time developer account).
- Privacy policy URL and data-safety form: location (only at check-in/out), photos, contact details of shops.

## What must be checked on a real phone
- Location permission prompt on first check-in; check-in works with GPS off (shows a clear message).
- Camera opens from "Add a photo"; the photo uploads on a slow connection.
- CSV download from Reports saves to Downloads (Android WebView downloads are the least tested part).
- Back button behaviour on every page; keyboard does not cover the save buttons.
