# Android wrapper review (hardening pass)

Scope: `android/` (MainActivity, NativeBridge, ManualStore, manifest, res/xml, Gradle, tests). The web app in `app/` was not edited.
Result: all fixes are in. 21 JVM unit tests pass (15 ManualStore + 6 new WebPolicy). The signed release APK and AAB were rebuilt and copied to `dist/`.
Not runtime-tested on a device or emulator (no KVM here). See "Device smoke test" at the end.

Severity: **High** = exploitable or crashes the app, **Medium** = robustness or data-loss, **Low** = defence in depth or polish.

| # | Issue | Sev | Fix |
|---|---|---|---|
| 1 | **The JS bridge could reach other origins.** `addJavascriptInterface` injects `HVACNative` into *every* frame. Main-frame navigation was pinned to the app, but `shouldInterceptRequest` returned `null` for any non-app URL. Any http(s) iframe or sub-resource therefore loaded from the network, and an https iframe navigation never even reaches `shouldOverrideUrlLoading`. A third-party frame would have had the bridge (save, delete or list manuals, open URLs). | High | New `WebPolicy.decide()`. The app host goes to the asset loader, and a miss returns **404 instead of going to the real network**. Google Fonts (`fonts.googleapis.com` / `fonts.gstatic.com`, https, sub-resource only) and picker-granted `content://` files are allowed. **Everything else returns an empty 403**, frames included. Defence in depth: the bridge goes inert (`isNative()` false, other calls no-op) if `onPageStarted` ever reports a non-app main frame. `addWebMessageListener` with origin rules would be stronger, but it is async and the page's contract is synchronous (`listSaved()`, `savedUrl()`…), and the web app couldn't be changed. |
| 2 | **Content access was unrestricted.** `setAllowContentAccess(true)` let the page load any `content://` URL. | Medium | Kept on, because the file-chooser flow must not break, but now only URIs that the picker or camera just handed to the page may load (and never as a main frame). Everything else is 403. |
| 3 | **Cleartext allowed app-wide** (`usesCleartextTraffic="true"`). | Medium | Replaced with `network_security_config.xml`: cleartext is off, except for `globalimageserver.com`, the only http host in `manuals.json` (2 of 18,215 links). A blocked http link now gives the clear error "Insecure (http) link blocked", and the page's existing fallback offers to open it in the browser. The WebView never needs cleartext. |
| 4 | **Downloader followed https→http redirects.** | Medium | Refused with "Insecure redirect (https to http)" (`ManualStore.isDowngrade`, tested). |
| 5 | **Shared temp file.** `<id>.pdf.part` was shared between a download and `importPdfBase64` of the same id. Leftovers from a killed process were never removed. | Medium | Unique `File.createTempFile` per attempt. A `finally` block always deletes the temp file. `cleanupPartials()` runs on every activity start. Tested: unique temps, cleanup, an existing saved copy survives a failed re-download, and 1-character ids work. |
| 6 | **Truncated downloads could be saved.** If the connection dropped early, a partial PDF that starts with `%PDF` was committed. | Medium | Sends `Accept-Encoding: identity` and rejects the file when bytes received ≠ Content-Length ("Download incomplete"). Tested with a server that sends a wrong length. |
| 7 | **No overall download time limit.** A server that trickles data never hits the 30 s read timeout. No free-space check. Downloads kept running after the activity was destroyed. | Low | 15-minute total cap. Refuses a download when its declared size plus 20 MB is more than the free space. `shutdown()` interrupts the executor and the read loop stops with "Cancelled", deleting its temp file (tested). `execute()` after shutdown no longer throws into JS, because `RejectedExecutionException` is handled. The bridge stops calling `evaluateJavascript` once its WebView is gone. |
| 8 | **WebView renderer crash or OOM kill crashed the whole app.** `onRenderProcessGone` was not handled. | High | The WebView and bridge are destroyed and rebuilt, and `START_URL` reloads. A pending file chooser is cancelled. More than 3 crashes in 60 s ends with a message instead of looping. |
| 9 | **Photo conversion on Android 8.x could OOM.** The sample-size loop allowed decoding up to ~2× the limit (a 12,000 px photo was decoded at 6,000 px, about 108 MB). The rotated copy doubled memory without recycling the original, and the bitmap leaked on exceptions. | High (8.x) | `WebPolicy.sampleSizeFor()` guarantees the long edge is ≤ 4000 px (tested over a range). Decoding retries at half size on OOM. The original is recycled after rotation, and rotation OOM keeps the unrotated image. `recycle()` is in `finally`. A failed `compress()` deletes the file. The comment said 2400 px while the code used 4000; the constant is now named and documented. Android 9+ (ImageDecoder) already applied EXIF and scaled. |
| 10 | **HEIC on Android 8.x** (no ImageDecoder): BitmapFactory can't decode it. | Low | Documented. The original URI is still passed through, as before. A real fix needs a HEIF library. This is rare, since HEIC camera output arrived with Android 9+ devices. |
| 11 | **Process death while the camera or picker is open.** The WebView callback is lost and the photo was dropped silently. | Medium | It can't be delivered (the page is gone), so a toast now says "please pick the file again". `pickingImage` is saved in the instance state. Null ClipData items are filtered out. |
| 12 | **Camera FileProvider grant never revoked.** | Low | `revokeUriPermission(cameraUri, READ\|WRITE)` after the camera returns. |
| 13 | **External links.** `shouldOverrideUrlLoading` launched apps for frame navigations too. The intent always had `FLAG_ACTIVITY_NEW_TASK`, and a `SecurityException` from `startActivity` was not caught. | Low | `WebPolicy.isExternalLinkAllowed`: only http(s) with a host, `mailto:` and `tel:`. Tested to reject `intent:`, `file:`, `content:`, `javascript:`, `market:` and `data:`. Main-frame only. NEW_TASK only for non-Activity contexts. `SecurityException` is caught. The bridge's `openExternal` and the download listener use the same path. |
| 14 | **`/saved/` handler.** The regex id check already stopped traversal, but symlinks were followed. | Low | `WebPolicy.resolveSaved()` requires a regular non-symlink file whose canonical parent is the manuals dir (tested with `..`, sub-paths, `.part`, a directory and a symlink). Adds `X-Content-Type-Options: nosniff`. |
| 15 | **Back button could go dead.** If the page never answered `HVACBack()` (busy OCR or hung renderer), nothing happened, and repeated presses queued up. `onBackPressed` is deprecated and is no longer called once targetSdk is 36. | Medium | 1.5 s fallback to native back or exit. Presses are de-duplicated. On Android 13+ the app now uses `OnBackInvokedCallback` (`enableOnBackInvokedCallback="true"`), with `onBackPressed` kept for 8–12. |
| 16 | **Dark mode: white flash, possible double-darkening.** The WebView background was hard-coded white, so dark-theme users saw a white flash before the page painted. | Low | The background follows night mode (`#0e0f12` / `#fff`, matching the page's `--bg`) and updates in `onConfigurationChanged`. Algorithmic darkening is explicitly off, because the page has its own `light-dark()` theme. The `values-night` theme already makes `prefers-color-scheme` follow the system. |
| 17 | **Photo picker package visibility (Android 13+).** `resolveActivity(ACTION_PICK_IMAGES)` could return null without a `<queries>` entry, which silently fell back to `GET_CONTENT`. | Low | Added `<queries>` for `android.provider.action.PICK_IMAGES`. |
| 18 | **Smaller WebView settings and robustness items.** | Low | `setGeolocationEnabled(false)`. A main frame restored from saved state is reloaded if it isn't the app origin. URL parsing is lenient, so `\|`, `^` or `{}` in a query or fragment can never get an app request blocked. Asset paths containing NUL are rejected. |

## Checked, no change needed
- **File access**: off; file-URL universal access is off by default; mixed content is NEVER_ALLOW; SSL errors are cancelled by default; multiple windows are off.
- **Exported components**: only the launcher activity and androidx's `ProfileInstallReceiver` (protected by the DUMP permission). The FileProvider is `exported=false`, and its paths are limited to `cache/camera/` and `cache/plates/`.
- **Permissions**: `INTERNET` only, with no CAMERA permission (the system camera intent is used).
- **Backup**: manuals are excluded in both the API ≤30 and API 31+ rules.
- **R8**: minify is off. Keep rules for `@JavascriptInterface` members are present, in case it is ever turned on.
- **Signing**: the APK is signed with the existing upload/release key (same certificate as before; the password was not touched).

## Needs a decision (not changed)
1. **targetSdk 36 for Play.** Google Play's yearly rule very likely requires API 36 for updates by now (Aug 2026). The SDK here only has `android-35`. Moving up means installing `platforms;android-36`, bumping `compileSdk`/`targetSdk` and smoke-testing. Back handling is already ready for it. Sideloaded installs are unaffected.
2. **Backup of WebView data** (`app_webview/`, i.e. IndexedDB with settings, history and *imported* PDFs) is included in Auto Backup. If it grows past Google's 25 MB quota (a few imported PDFs), Android skips the app's backup entirely. The options are to exclude `app_webview/` (losing settings on a new phone) or to leave it as is.
3. **versionCode is still 1.** Raise it before any Play upload, or before sideloading over a build that has a higher code.

## Tests and build
- `./sync-web.sh && ./gradlew assembleRelease bundleRelease testReleaseUnitTest`: BUILD SUCCESSFUL. `lintRelease` shows only version-update warnings.
- New: `app/src/test/.../WebPolicyTest.java` (6 tests). `ManualStoreTest` was extended from 9 to 15 tests. `TinyServer` can now send a Content-Length different from the body and tolerates malformed request lines.
- Outputs: `dist/HVAC-Field-Codes.apk` and `dist/HVAC-Field-Codes.aab` (signed). `dist/HVAC-Field-Codes-debug.apk` was rebuilt from the same sources.

## Device smoke test (before release)
- The app opens offline and the fonts fall back cleanly. Online, the Archivo font still loads.
- Take a photo of a plate, then choose a saved photo (including a HEIC on Android 9+). OCR runs both times.
- Save a manual (an https one, plus the globalimageserver http one), open it, delete it. A bad link shows the fallback panel.
- Outside links, `tel:` and `mailto:` open other apps.
- Back closes panels and the plate zoom first, then exits.
- Switch system dark mode while the app is open (check whether the page follows without a restart).
- Optional: `adb shell am crash` / kill the renderer through `chrome://inspect` to see the WebView reload.
