# Changes made by Freebuff

All changes listed here were made by Freebuff. Items from `D:\Claude` are marked "from Claude"
and are described in `from-claude/README.md`.

## 2027-01-02 (morning) - version 1.0.33: Refresh app (repair) fixed in packaged builds

- `src/main.js`: new `checkAsar(archive)` reads the `app.asar` header and file index with built-in
  `fs` (with `process.noAsar` around the read), replacing `require('@electron/asar')` in
  `repairApp()`, which failed in packaged apps because the build ships no npm modules. It checks
  that `package.json`, `src/main.js`, `src/preload.js`, `src/renderer/app.js` and
  `src/renderer/index.html` are listed in the archive.
- `package.json` version 1.0.33; `mobile/android.json` versionCode 34, releasedVersionCode 33.
- Release 1.0.33: installer, portable exe, win-x64 zip and a new signed APK.
- Master copy at `D:\Programs\SSB Prep Trainer`: program files replaced with the 1.0.33
  `win-unpacked` build, `MASTER` marker kept; Desktop shortcut restored to the master EXE.
- Incident: a wrong silent-install flag installed 1.0.33 into `D:\ssb prep trainer`; its
  uninstaller deleted that folder. Source was re-cloned from GitHub; `data/ppdt/` and
  `digest-tool/config.json` were restored from the master copy; the master's live profile and
  `from-claude/keys`, `work`, `ssb-notes` were lost (see `docs/PROJECT_LOG.md`).
- 1.0.33 was installed cleanly to `%LOCALAPPDATA%\Programs\SSB Prep Trainer` and probed:
  Settings > Updates > Refresh app (repair) reports `OK: store OK; digest engine OK; app package OK`.

## 2027-01-02 - version 1.0.32: installer, Refresh app (repair) button

### 1. Windows installer — new
- `npm run dist` builds the NSIS installer `SSB Prep Trainer Setup 1.0.32.exe` (configuration was
  already in `package.json`: per user, folder choice, Desktop and Start Menu shortcuts, uninstaller
  in Windows Settings).

### 2. Refresh app (repair) — new
- `src/main.js`: `repairApp()` checks the store (restores from `.bak` if damaged), re-copies the
  digest engine code, parses the bundled wat/srt/tat data, and lists the packaged app.asar. IPC
  channels `app:repair` and `app:refresh`; new smoke check.
- `src/preload.js`: `repairApp` and `refreshApp`.
- `src/renderer/app.js`: PC-only **Refresh app (repair)** button (id `refreshApp`) in Settings →
  Updates with a status line (`refreshOut`).
- `package.json` version 1.0.32; `mobile/android.json` versionCode 33, releasedVersionCode 32.
- Release 1.0.32: installer, portable exe, win-x64 zip and a new signed APK.

## 2027-01-01 (night) - version 1.0.31: PC Web UI, wide layout, Claude folder moved

### 1. Web UI (PC only) — new
- New `src/webui.js`: a small HTTP server on `127.0.0.1` (port 43110, next free port if busy)
  that serves the same `src/renderer` page and data files to a normal web browser.
  - `/` serves `index.html` with `connect-src 'self'` instead of `'none'` and loads
    `webui-bridge.js` before `app.js`.
  - `/webui-bridge.js` builds `window.api` from the functions in `src/preload.js`, with each call
    sent to `/api/call` (POST).
  - `/api/call` runs the real main-process IPC handlers (recorded by `src/main.js`), so offline
    features and online lookups run in main exactly as in the Electron window.
  - `/api/events` (server-sent events) carries digest engine events (`digest:log/done/started`).
  - `/api/local` serves local picture files (only image types and only under the app folder, the
    app data folder or the user's Pictures folder) so local TAT/PPDT pictures load in the browser.
  - `/data/*` and renderer static files are served read-only.
- `src/main.js`: wraps `ipcMain.handle` to record all handlers; adds `webui:open` (starts the
  server, opens the URL in the default browser, logs it); `sendDigest` forwards to web clients;
  new smoke check opens the server, requests the page, bridge, CSS, API calls, unknown channel
  (404), and loads the page in a hidden browser window to check the bridge and app boot.
- `src/preload.js`: adds `webUiOpen` (`webui:open`).
- `src/renderer/app.js`: new **Web UI** button in the top bar beside **Home** (shown only in the
  PC app, hidden in the browser page and on phones, so the phone and web pages do not show it).
  `fileUrl()` maps local Windows paths to `/api/local?p=...` when `window.api.webui` is true.
- `src/renderer/styles.css`: Web UI button uses the existing `.navlink` style.

### 2. Wide PC layout — changed
- `src/renderer/styles.css`: `.wrap` max width raised from `1060px * scale` to `1500px * scale`
  so the empty side space on a wide window is used; Home tile grid adds 6 columns at 1500px.

### 3. From Claude folder — moved and marked
- `D:\Claude\keys` → `from-claude/keys`
- `D:\Claude\work` → `from-claude/work` (includes the `topics-db` git worktree; repaired with
  `git worktree repair`; `from-claude/work/topics-db` is now listed by `git worktree list`)
- `D:\Claude\ssb-notes` → `from-claude/ssb-notes`
- `D:\Claude\app-data` → `from-claude/app-data`; a junction at `D:\Claude\app-data` still points
  there, so the installed app's desktop shortcut (`--user-data-dir="D:\Claude\app-data\SSB Prep
  Trainer"`) keeps its data.
- New `from-claude/README.md` marks every item as from Claude. `.gitignore` ignores
  `from-claude/*` except the README (keys, build scratch, notes and app profile are never
  committed).
- Active path references updated: `tools/make-patch.js` defaults, `AGENTS.md`,
  `docs/WORKFLOW.md`, comments in `mobile/updates.js` and `src/renderer/app.js`. Historical
  entries in `docs/PROJECT_LOG.md` were left as written.
- Not moved (not app files): `D:\Claude\tools`, `D:\Claude\cache`, `D:\Claude\env.ps1`,
  `D:\Claude\claude-chats-notes-code-2026-11-26.zip`.

### 4. Home news board refresh fix (earlier the same day) — changed
- `src/main.js` (`news:board`): moved `const source = row.source;` above its first use to fix the
  "Cannot access 'source' before initialization" error that made every section fail.

### 5. Release 1.0.31 (PC + APK)
- `package.json` version 1.0.31; `mobile/android.json` versionCode 32, releasedVersionCode 31.
- Built portable exe, win-x64 zip and a new signed APK (phone gets no feature change; the APK
  exists so phones do not see an "update" pointing at the older 1.0.30 APK).
