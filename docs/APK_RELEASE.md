# Android app download and in-app update

Share this link: **https://dhisai-map-hzya.onrender.com/get/** (it shows "coming soon" until a version is published).

There is no Dhisai APK yet (mobile app is Phase 6 in ROADMAP.md). Everything below is ready for when there is.

## Publish a release
1. Build and sign the APK. Keep the signing key outside the repo.
2. On GitHub: Releases > new tag (e.g. `v1.0.0`) > attach `dhisai-1.0.0.apk`. Do not commit the APK.
3. Write the manifest (computes size and SHA-256):
   ```
   node infra/scripts/apk-manifest.mjs path/to/dhisai-1.0.0.apk 1.0.0 \
     https://github.com/MADHAVAN-ZIPNOW/Map/releases/download/v1.0.0/dhisai-1.0.0.apk \
     --note "First release" --min 1.0.0
   ```
   (Use the real repo path in the URL. The URL must be https.)
4. Commit `apps/web/public/get/latest.json` and push. Render redeploys; the page and popup update on their own.

`--min X.Y.Z` is the oldest version still allowed. Anything older gets an "Update required" popup that cannot be dismissed. Leave it at the current version only when an old build is unsafe or incompatible.

## How the popup works (`apps/web/src/update.ts`)
- It only runs inside the installed app. The native wrapper must expose its version by either setting
  `window.DHISAI_APP_VERSION = '1.0.0'` before the page script runs, or loading the web app with `?appv=1.0.0`.
  Normal web visitors have neither, so they never see it.
- It fetches `/get/latest.json` (no cache) and compares versions. Newer version available: "Update available" with Later.
  Dismissing hides that version until a newer one ships. Below `minSupported`: "Update required", no Later, Esc is blocked.
- The Update button opens `/get/`. Nothing identifying is sent.

## Hosting and signing (as built for 1.0.0)
- The APK is served straight from the Render static site: `apps/web/public/get/dhisai-1.0.0.apk`, link `https://dhisai-map-hzya.onrender.com/get/dhisai-1.0.0.apk`. Each new version adds ~3 MB to the repo; once releases are frequent, move APKs to GitHub Releases and point `latest.json` at them.
- Release builds are signed with a private key (`dhisai-release.jks`) that is **not** in this repo. Back it up. If it is lost, installed users cannot update in place. Never commit it (`.gitignore` blocks `*.jks`).
- Build: `cd apps/android && npm install`, build the web app with `VITE_API`, `VITE_SITE`, `VITE_APP_VERSION` set, `npx cap sync android`, then `cd android && ./gradlew assembleRelease`, then `zipalign -p 4` and `apksigner sign` with your key.
- Windows note: build on a healthy drive; set `JAVA_HOME` to JDK 17 and `ANDROID_HOME` to the SDK.
