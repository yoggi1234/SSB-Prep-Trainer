# Working flow

How this project is developed, tested and released. Follow it in order; every step is cheap
compared with shipping a broken installer.

## 1. Ground rules

- Windows, Git Bash. `npm install` once; the only dev dependencies are Electron and electron-builder.
- There is no compile step and no runtime dependency. Edit `src/**` or `data/**`, then restart.
- Never edit inside `release/` or inside an installed copy — those are generated.
- `D:\news-digest` is the original standalone digest project. **Do not edit it.** `digest-tool/`
  is this app's copy; changes made there are intentional and stay here.
- Preserve the alpine green/white theme and the zero-dependency rule unless the task explicitly
  changes them.

## 2. Run from source

```bash
npm install        # first time only
npm start
```

If a previous instance is still running, close it first. The app is a single window with no
hot reload: after editing main/preload, stop and `npm start` again. Renderer-only edits also need
a restart because the page is not served by a dev server.

## 3. Change loop

1. Read the relevant part of `src/main.js` (main/IPC) or `src/renderer/app.js` (screens).
2. Make the smallest change that satisfies the request.
3. `node --check src/main.js && node --check src/preload.js && node --check src/renderer/app.js`
4. `npm run smoke` — the executable specification. It must pass in full.
5. If packaging changed, `npm run dist`, then `node tools/verify-package.js`.
6. Update `docs/PROJECT_LOG.md` with what changed and why.

## 4. The smoke suite

```bash
npm run smoke
```

It launches the real window with `--smoke`, drives every feature, captures numbered screenshots
into `screenshots/`, writes `screenshots/report.json` and prints a report between
`=== SMOKE RESULTS ===` and `=== SMOKE END ===`. Exit code 0 means every check passed.

Under `--smoke` only: native open/save dialogs are stubbed and `shell.openExternal` is recorded
instead of launching a browser. No other behaviour changes.

When you add a feature, add a check. A feature without a check is not finished.

Inspect screenshots with `screenshots/index.html`. Numeric checks (computed colours, element
sizes) do not catch visual ugliness; look at the images for layout work.

## 5. Building installers

```bash
npm run dist
```

Output in `release/`:

- `SSB Prep Trainer Setup 1.0.0.exe` — installer
- `SSB-Prep-Trainer-1.0.0-portable.exe` — single file

The build takes several minutes and is unsigned. Do not claim a build succeeded from a log line;
wait for both executables to exist and then run verification.

### Verify the package

```bash
node tools/verify-package.js
```

It unpacks `release/win-unpacked/resources/app.asar` in memory and compares every tracked file
with the working tree, then counts classic plates (43), museum pictures (2001) and digest engine
files. It exits non-zero on any mismatch. Common cause of a mismatch: the build started before the
last edit. Rebuild, do not adjust the check.

### Test the packaged binary

```bash
SSB_SMOKE_OUT="$PWD/screenshots" "release/win-unpacked/SSB Prep Trainer.exe" --smoke
```

This is the real test of the real artifact: same checks, same screenshots, from inside the asar.

### Refresh the download page

`release/download.html` is a static page pointing at the two executables with their exact sizes and
SHA-256 prefixes. Update both after a rebuild:

```bash
ls -l release/*.exe
sha256sum release/*.exe
```

Then open it with `register_preview` (path inside the workspace) so the user can download.

### The Android build

```bash
node tools/build-mobile.js       # renderer + data -> mobile/www (43/43 plates, 22.6 MB)
npx cap sync android
cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`android/` and `mobile/www/` are generated and git-ignored; `android/local.properties` needs a
`sdk.dir` line and is regenerated whenever the Android tree is recreated. On this PC the SDK lives
at `%LOCALAPPDATA%\Android\Sdk`.

The phone build shares `app.js` and `styles.css` with the desktop app and swaps only the bridge
(the `mobile/*.js` modules, assembled into `window.api` by `mobile/api.js`). A new bridge function
goes in the module that owns its concern and nowhere else: the facade throws at boot if two modules
define the same key. That means a renderer change must be checked twice: `npm run smoke` for
desktop, and the device scenario below for the phone. The two bridges must keep the same shapes —
`tatBin()` returns an array on both sides, because the renderer calls `.length` and `.map()` on it.

`tools/prepare-android.js` (after `npx cap sync android`) also copies the notification icon
(`mobile/android-res/drawable/ic_stat_ssb.xml`) and strips the plugin's `SCHEDULE_EXACT_ALARM`
permission (`removePermissions` in `mobile/android.json`). It rewrites `versionCode`/`versionName`
from `mobile/android.json`/`package.json`, so run it only when you mean to set the version.

### Phone updates without a new APK (signed patches)

From APK 1.0.29 on, phones take the app's web part (`mobile/www`: screens, styles, data, the
`mobile/*.js` bridge) as a **patch** — no new APK, no Play Store. Use a patch for anything inside
`mobile/www`. A change to the native side (a new Capacitor plugin, a permission, the SDK, the app id,
`capacitor.config.json`) needs a new APK: release one, then raise `patchMinApk` in
`mobile/android.json` so later patches are not offered to older APKs.

**Keys.** The patch-signing key is ECDSA P-256. The private key is only at
`from-claude\keys\ssb-patch-private.pem` inside the project (Freebuff 2027-01-01: moved from
`D:\Claude\keys`; never in the repo; back it up somewhere safe — without it no
phone will take another patch until a new APK with a new public key is installed). The public key
(SPKI, base64) is `PUBLIC_KEY` in `mobile/updates.js`. `make-patch` refuses a private key that does
not match it.

**Make a patch** (PowerShell, after `. D:\Claude\env.ps1`; the version must be newer than what phones run):

```powershell
node tools/make-patch.js --version 1.0.30 --notes "First thing that is new; Second thing"
```

It runs `tools/build-mobile.js --version 1.0.30` (so the patched app reports 1.0.30), zips
`mobile/www` (files at the root, `/` separators, read back and checked), takes the SHA-256, signs the
manifest and checks it with the app's own verifier, then writes
`from-claude\work\patches\1.0.30\patch.json` and `ssb-patch-1.0.30.zip` (about 30 MB: the whole
bundle, mostly the PPDT pictures; Freebuff 2027-01-01: moved from `D:\Claude\work\patches`) and
**prints the upload commands; it uploads nothing**. Options:
`--min-apk`, `--url`, `--out`, `--key`, `--force`. Afterwards `mobile/www` reports the patch version:
run `node tools/build-mobile.js` again before building an APK.

**Publish it** (the printed commands, in this order — the zip must be downloadable before any phone
reads the manifest):

1. `gh release create patch-1.0.30 "<zip>" --repo yoggi1234/SSB-Prep-Trainer --prerelease --title "Phone patch 1.0.30" --notes "…"`
   — a **pre-release**, so `releases/latest` (the PC and APK update checks) never points at it.
2. `curl.exe -sSL -o NUL -w "%{http_code} %{size_download}" "<url>"` — expect `200` and the exact size.
3. Put `patch.json` on the `content` branch (next to `pack.json`) with `gh api -X PUT
   repos/yoggi1234/SSB-Prep-Trainer/contents/patch.json …` (printed in full, including the `sha` of the
   previous `patch.json` when there is one).
4. Check: `gh api "repos/yoggi1234/SSB-Prep-Trainer/contents/patch.json?ref=content" -H "Accept: application/vnd.github.raw+json" --jq .version`.

**What a phone does.** At start and at most every 4 hours (Online lookup on), it reads `patch.json`,
checks the signature (over version, minApk, url, sha256, size, notes, published), that `minApk` is not
above its APK and that the version is newer, and shows "Update 1.0.30 is ready: <notes>" with
**Download** on the Home news board (on Wi-Fi it downloads straight away). `@capgo/capacitor-updater`
downloads the zip and checks its SHA-256 against the signed one. Then "Restart to finish the update"
(one tap), or it is switched in at the next start; never while a test, PPDT round or lecturette runs
(the plugin's "apply on background" is held with a `kill` delay). After the switch the notes show as
"New in 1.0.30" for 4 hours. If the new version cannot draw Home within 30 s the plugin rolls back
to the previous one and that version is never offered again. Installing a new APK drops all patches.

**Withdraw a patch**: put a `patch.json` with an older version back (or delete it); phones that
already took it keep it until the next patch or APK.

### Exercise the phone build

With the phone connected over USB debugging and the app running:

```bash
adb forward tcp:9223 localabstract:webview_devtools_remote_$(adb shell pidof in.ssbprep.trainer)
node tools/mobile-probe/drive.js tools/mobile-probe/scenarios/phone.js
```

Each check prints PASS/FAIL and a description; screenshots land in `screenshots/mobile/`. The
scenario drives the real WebView over the Chrome DevTools Protocol, so it sees the same page a
person does. Two traps it already handles: `location.reload()` destroys the execution context
(the runner retries), and `Page.captureScreenshot` can hang while a screen animates (the runner
uses `adb exec-out screencap -p` instead).

What is still desktop-only on the phone: the museum library, folder imports, the Python digest
engine, and saving a file (exports copy to the clipboard). The APK is an unsigned debug build —
not a Play Store release.

## 6. Rebuilding bundled data

**Classic TAT plates** (from a PDF + a folder):

```bash
python tools/build-tat-classic.py --pdf path/to/tat.pdf --folder path/to/pictures
```

It normalises to JPEG, trims borders, de-duplicates by perceptual hash, writes
`data/tat-classic/` and `data/tat-classic.json`. Re-run `npm run smoke` afterwards: a check asserts
the count and that a plate decodes.

**Museum picture library** (network, resumable):

```bash
npx electron tools/build-tat-images.js 2000
```

It de-duplicates by SHA-256 of file content and rewrites the manifest periodically. Do not
regenerate this casually — it is 92 MB and takes a long time.

**WAT model sentences** live in `data/wat-hints/`. Every built-in word must keep five styles;
the smoke suite checks 238 entries and the result screen.

## 7. Release checklist

1. `node --check` on all three JS files.
2. `npm run smoke` — all checks pass, 0 console errors.
3. `npm run dist` — both executables exist.
4. `node tools/verify-package.js` — all files match.
5. Packaged `--smoke` run — all checks pass.
6. Update `release/download.html` sizes and hashes.
7. Update `README.md` and `docs/PROJECT_LOG.md`.
8. Report limitations honestly (unsigned build, Python requirement, unexercised paths).

## 8. Things that are easy to get wrong

- **Asar.** Anything read by Python must be in `extraResources`, not `files`.
- **CSP.** The renderer cannot fetch. New online behaviour belongs in `main.js`.
- **Timer drift.** Do not decrement a counter per tick; compute from a deadline.
- **Store shape.** Adding a config key requires a default in `defaults()`; otherwise old stores
  behave differently from new ones.
- **Package cache.** `release/win-unpacked` is only replaced by a completed build. Never test it
  while `npm run dist` is still running.
- **Digest engine refresh.** `ensureDigestEngine()` copies code on every launch but never
  overwrites `config.json`, drafts or output. Keep that distinction.
