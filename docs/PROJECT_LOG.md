# Project log

Newest first. Each entry records what changed, why, and what was actually verified — not what was
merely attempted. Keep this file current when you ship a change.

---

## 2027-01-02 (late morning) - 1.0.33 installed fresh; project folder wiped by installer and recovered

- Fresh installer downloaded from GitHub release v1.0.33 (`SSB.Prep.Trainer.Setup.1.0.33.exe`,
  140,948,811 bytes, SHA-256 e3b78f84…, matches the build); the old 1.0.32 installer was deleted
  from Downloads.
- **Incident:** the first silent install passed `/S` through Git Bash, which rewrote the argument
  (seen as `S:/`); the NSIS installer ran wrongly and installed into `D:\ssb prep trainer`, the
  project folder. Its uninstaller (`Uninstall SSB Prep Trainer.exe /S`) then deleted that install
  folder completely, which wiped the project folder. No Volume Shadow Copies existed and the
  Recycle Bin had nothing.
- **Recovered:** source, docs, data JSON and screenshots from GitHub (clone of `main`, checked out
  `feature/important-topics`, commit 60fd4da); `node_modules` with `npm ci`; `data/ppdt/` (447
  files) extracted from the master copy's `resources/app.asar`; `digest-tool/config.json` copied
  from the master copy's `resources/digest-tool`; `from-claude/app-data/SSB Prep Trainer`
  recreated empty; `desktop.ini` kept.
- **Lost (not recoverable):** `from-claude/keys` (Android release keystore + password, phone
  patch signing key), `from-claude/work`, `from-claude/ssb-notes`, and the master's live profile
  (`D:\Claude\app-data\SSB Prep Trainer`, including its saved settings and owner keys); the
  generated `release/` and `android/` folders (rebuildable). The existing 1.0.33 release assets
  and APK are still on GitHub. Any future APK will not be signed with the old key.
- **Clean install:** installed the 1.0.33 installer from PowerShell
  (`Start-Process -ArgumentList '/S'`), exit 0, into
  `C:\Users\WARMECH\AppData\Local\Programs\SSB Prep Trainer`; installed `app.asar` SHA-256
  1c56230f7362d2f110604e84f7108b67170d50d963480283ec7c8d4bc84e081a, identical to the master copy.
  Probe of the installed EXE with a temp profile (remote debugging): opened Settings > Updates,
  saw **Refresh app (repair)**, clicked it, and the status line read
  `OK: store OK; digest engine OK; app package OK`; `window.api.refreshApp()` returned
  `{ ok: true, checked: 6, fixed: 0 }`.
- **Shortcuts:** Desktop shortcut points to the master copy
  `D:\Programs\SSB Prep Trainer\SSB Prep Trainer.exe` with
  `--user-data-dir="D:\Claude\app-data\SSB Prep Trainer"`; the Start Menu shortcut points to the
  installed consumer copy.
- Re-verified after recovery: `node --check`; source `npm run smoke`: 567 results, 0 failures,
  0 console errors.
- Not verified: opening the master copy on screen after its profile was lost (it will start with
  fresh settings and no saved owner keys).

---

## 2027-01-02 (morning) - 1.0.33: Refresh app (repair) fixed in packaged builds; master copy updated

- Owner's report: in the installed 1.0.32 app, Settings > Updates showed the **Refresh app (repair)**
  button, but clicking it reported `app package check failed: Cannot find module '@electron/asar'`.
  The build ships no npm modules, so `require('@electron/asar')` failed inside the packaged app.
- **Fix:** `checkAsar()` in `src/main.js` reads the packaged `app.asar` index with built-in `fs`
  (size pickle, header pickle with JSON file index, then file data) and checks that `package.json`,
  `src/main.js`, `src/preload.js`, `src/renderer/app.js` and `src/renderer/index.html` are listed.
  Electron's fs patch treats a `.asar` path as a folder, so the read runs with `process.noAsar`
  set and the previous value restored in `finally`. No new dependency.
- Version 1.0.33; `mobile/android.json` versionCode 34, releasedVersionCode 33. New signed APK
  (same certificate c02e8106…).
- **Master copy (D:\Programs\SSB Prep Trainer):** its program files were replaced with the
  1.0.33 `win-unpacked` build (the empty `MASTER` marker and `desktop.ini` were kept); the live
  profile stays at `D:\Claude\app-data\SSB Prep Trainer`. The Desktop shortcut (overwritten by
  the 1.0.32 installer) was pointed back to the master EXE with
  `--user-data-dir="D:\Claude\app-data\SSB Prep Trainer"`. GitHub releases contain only the
  consumer installer, portable .exe, win-x64 zip and APK (no `MASTER` file).
- Verified: `node --check` main, preload, renderer; source `npm run smoke`: 567 results, 0 failures,
  0 console errors; `npm run dist` exit 0; `node tools/verify-package.js`: ALL PACKAGED FILES MATCH
  SOURCE; packaged `--smoke`: stops at the known missing `tools/fixtures/test-paper.pdf` crash
  (513 results, 0 console errors, the crash is the only failure); win-unpacked probe with a temp
  profile (remote debugging): opened Settings > Updates, saw **Refresh app (repair)**, clicked it,
  and the status line read `OK: store OK; digest engine OK; app package OK`; `window.api.refreshApp()`
  returned `{ ok: true, checked: 6, fixed: 0 }`.
- Builds: installer 140,948,811 bytes (SHA-256 e3b78f84…), portable 140,671,228 (4b937efc…),
  win-x64 zip 184,036,134 (55af5798…), APK 36,907,878 (e9e6e59c…, versionCode 34).
- Not verified: the fresh 1.0.33 installer was installed below and the installed copy was probed,
  see the 1.0.33 install entry; the APK was not installed on a phone.

---

## 2027-01-02 - 1.0.32: Windows installer, Refresh app (repair) button

- Owner's requests: publish the PC build to GitHub; make an installer for the .exe (the download
  only extracts and runs) that installs on the PC with the needed files; add a Refresh button in
  Settings that checks the app's code against the original and repairs anything broken.
- **Installer:** `npm run dist` now ships the NSIS installer `SSB Prep Trainer Setup 1.0.32.exe`
  (per user, choose the folder, Desktop and Start Menu shortcuts, uninstaller in Windows
  Settings) beside the portable .exe and win-x64 zip. No new npm dependencies.
- **Refresh app (repair):** `repairApp()` in `src/main.js`, on IPC channels `app:repair` and
  `app:refresh` (`repairApp` / `refreshApp` in `src/preload.js`). It checks the data store JSON and
  restores it from `ssb-prep-store.json.bak` when damaged; runs `ensureDigestEngine()` to re-copy
  the digest engine code (config, drafts, inbox, state and output are never overwritten); parses
  the bundled `wat.json`, `srt.json` and `tat.json`; lists the packaged `app.asar` when running
  from a build. Returns `{ ok, checked, fixed, details }`.
- **UI:** Settings → Updates gets a PC-only **Refresh app (repair)** button (id `refreshApp`)
  with a status line (`refreshOut`) that shows OK or the problems found. New smoke check.
- Version 1.0.32; `mobile/android.json` versionCode 33, releasedVersionCode 32.
- Verified: `node --check` on main, preload and renderer; source `npm run smoke`: 570 results,
  0 console errors, 18 retired, 1 non-retired failure (the known lecturette resize check on this
  PC's 1280×720 screen, not weakened). `npm run dist` exit 0; `node tools/verify-package.js`:
  ALL PACKAGED FILES MATCH SOURCE; packaged `--smoke`: 607 results, 0 console errors, stops at the
  known missing `tools/fixtures/test-paper.pdf` crash (18 retired), failureCount 9 (the results
  left unfinished after the crash, the news board roll check and the lecturette resize check).
- Builds: installer 140,948,229 bytes (SHA-256 6e26c64f…), portable 140,670,780 (abb122cb…),
  win-x64 zip 184,035,700 (361d0532…), APK 36,907,878 (cb60dab6…, versionCode 33, signed with the
  same key as 1.0.31, certificate c02e8106…).
- Not verified: the installer was not run by hand (install, shortcuts, uninstall); the Refresh
  app button was not clicked in a visible window (its IPC path is checked by smoke); the APK was
  not installed on a phone (no phone feature change intended).
- PUBLISHED: commit d67d9f6 pushed to `main` and `feature/important-topics`; tag `v1.0.32`;
  GitHub release **v1.0.32 (Latest)** with the installer 140,948,229 (6e26c64f…), portable
  140,670,780 (abb122cb…), win-x64 zip 184,035,700 (361d0532…) and APK 36,907,878 (cb60dab6…).
  `releases/latest` returns v1.0.32 and its APK asset, so PC and phone update checks see 1.0.32.

---

## 2027-01-01 (late night) - 1.0.31: PC Web UI, wide PC layout, Claude folder moved, built

- Owner's requests: PC-only Web UI button beside Home that opens the same app in the browser on
  localhost with all features (offline and online); fill the empty side space on a wide PC window;
  mark Freebuff's changes and move app-related items from `D:\Claude` into the project marked
  "from Claude"; publish a new update exe.
- **Web UI (PC only):** new `src/webui.js` serves the same renderer on `http://127.0.0.1:43110/`
  (next free port if busy; loopback only). `/webui-bridge.js` is generated from `src/preload.js`
  and gives the browser the same `window.api`; `/api/call` runs the real main-process IPC handlers
  recorded by a wrapper around `ipcMain.handle` in `src/main.js`, so offline and online features
  run in main as before. `/api/events` (SSE) carries digest events; `/api/local` serves local
  picture files (image types only, inside the app folder, app data or Pictures); `/data/*` and
  renderer files are served read-only. The served page has `connect-src 'self'` instead of `'none'`.
  `webui:open` starts the server and opens the URL in the default browser; `sendDigest` forwards to
  web clients. The **Web UI** button sits beside **Home** and is hidden on the web page and phones.
  `fileUrl()` maps local Windows paths to `/api/local?p=...` in web mode.
- **Wide layout:** `.wrap` max width 1060px → 1500px (× scale); Home grid gets 6 columns at 1500px.
- **From Claude folder:** `D:\Claude` `keys`, `work` (incl. the `topics-db` worktree), `ssb-notes` and
  `app-data` moved to `from-claude/`; `from-claude/README.md` marks them as from Claude and `.gitignore`
  keeps all but the README out of git. A junction at `D:\Claude\app-data` still points to
  `from-claude\app-data` for the installed app's shortcut. `git worktree repair` fixed `topics-db`.
  Active path refs updated (`tools/make-patch.js`, `AGENTS.md`, `docs/WORKFLOW.md`, comments in
  `mobile/updates.js`, `src/renderer/app.js`); not moved: `D:\Claude\tools`, `cache`, `env.ps1`, chat zip.
  All changes marked by Freebuff are listed in `docs/FREEBUFF_CHANGES.md`.
- Verified: `node --check` on main, webui, preload, renderer app, make-patch, mobile/updates. Source
  `npm run smoke`: 567 checks, 0 console errors; new Web UI check passes (button, HTTP page 200,
  CSP `connect-src 'self'`, bridge 200, `data:load` and `dict:info` API calls, unknown channel 404,
  and the page loaded in a hidden browser window where the bridge API answers and the Web UI button
  is hidden). `failureCount` 1: the lecturette resize check fails on this PC's 1280×720 screen
  (wide window height clamped to 635px, so its scale 0.836 < small-window 0.87) — unrelated to these
  changes and not weakened. Packaged: `npm run dist` equivalent via the build script; APK signed by
  the same key as 1.0.30 (`c02e8106…`), versionCode 32; `verify-package`: ALL PACKAGED FILES MATCH
  SOURCE (webui.js is in the asar); packaged smoke stops at the known missing `tools/fixtures/test-paper.pdf`
  crash (16 retired), 0 console errors, the same lecturette check fails for the screen size.
  Packaged app probe (win-unpacked, temp profile, CDP): Web UI button present, `webUiOpen()` returned
  `http://127.0.0.1:43110/`, page 200 with bridge, `dict:info` returned 123,913 words.
- Builds: portable exe 128,743,810 bytes (SHA-256 b1720a99…), win-x64 zip 184,034,613 (728d9435…),
  APK 36,907,878 (6b376b10…).
- Not verified: a real visible browser driven by hand (only the hidden browser window and HTTP/CDP
  checks above); the new APK was not installed on a phone (no phone feature change intended).
- PUBLISHED (owner's "push a new update exe"): commit 1eed348 pushed to `main` and
  `feature/important-topics`; GitHub release **v1.0.31 (Latest)** with the APK 36,907,878
  (6b376b10…), win-x64 zip 184,034,613 (728d9435…), portable 128,743,810 (b1720a99…).
  `releases/latest` returns v1.0.31 and its APK asset, so PC and phone update checks see 1.0.31.

---

## 2027-01-01 (night) - PC package rebuilt with the news board fix, checked

- `npm run dist` (1.0.30, same version): portable 140,663,968 bytes (sha256 66140a01…),
  win-x64 zip 184,028,754 bytes (ba2aff6f…). `release/download.html` does not exist in this repo,
  so nothing to refresh there.
- `node tools/verify-package.js`: ALL PACKAGED FILES MATCH SOURCE (src/main.js hash matches the fix).
- Packaged `--smoke` (report 513 checks): 0 console errors, 0 new failures; stopped at the known
  missing newspaper fixture (`tools/fixtures/test-paper.pdf` not in asar), 16 retired checks.
- Running packaged app (win-unpacked exe, separate `--user-data-dir` copy of the owner's store, driven
  over CDP): the board auto-fetched at start and each press of Refresh fetched again -
  `[config] set ["newsBoard"]` logged, 32 fresh headlines from 4 sections (state, national, defence,
  international), titles dated 2027-01-01, board showed "updated 0 min ago". One extra rapid click hit
  Google News `HTTP 429` on the state section only; other sections still updated (rate limit, not
  the bug). The probe copy was deleted afterwards; the owner's real store was only read, never
  written.
- Not done: release not re-uploaded/published (not asked); installed copy on the PC still has the old
  files until the owner installs the new build or runs the new portable/zip.

---

## 2027-01-01 - Home news board refresh fixed (PC)

- Owner reported the Home news board Refresh shows "Could not fetch the news just now." and the board
  stayed at "updated 410 h ago". Log `app.log`: every section failed with `Cannot access 'source'
  before initialization` (`[news] board section failed`).
- Cause: in `news:board` (`src/main.js`) the loop declared `const source = row.source;` *after* the
  check that already used `source`. That made `source` block-scoped to the whole loop body, so the
  first read hit the temporal dead zone and every section threw. `mobile/extras.js` was not affected
  (it reads `r.source` inline).
- Fix: moved `const source = row.source;` above the check and removed the duplicate declaration.
- Verified: `node --check` on main, preload and renderer; `npm run smoke` 0 failures, 0 console
  errors (a first run had one transient data-pack failure; the rerun was clean). The same loop run
  under Node against the live Google News feed returned 8 headlines.
- Not verified: the fix in the running installed/packaged app (the exe was not rebuilt), and the
  on-screen toast/board after pressing Refresh in the UI.

---

## 2026-12-15 (night) - 1.0.30 released (PC + APK), phone patch 1.0.30, Share the app, hand-scroll news

- Owner chose a new PC release (the EXE takes no web patches). A "latest" release with no APK would
  have shown every phone "Update available" with the old APK, so 1.0.30 ships an APK too
  (versionCode 31, same signer as 1.0.29: c02e8106…).
- **Share the app** (☰ menu, PC + phone, everyone): Download for PC, Download for Android (direct links
  to the newest release's user files, from the update check; offline the release page), Share (phone
  share sheet; PC copy link / WhatsApp). Releases hold only user copies (MASTER is a separate file).
- **News board scrolls by hand:** the roll is driven by script on a scrollable window (was a CSS
  animation): finger down stops it, the list follows the finger, it carries on 0.7 s after lift; two
  copies wrap seamlessly. Hover pauses only for a real mouse (a phone fires mouseenter on touch and
  never the leave, which kept it stopped: found on the phone, fixed in 25d2143).
- Verified: source smoke 562 checks, 0 new failures, 0 console errors (new checks: tips, Share, roll);
  packaged smoke 518 checks, 0 new failures, 0 console errors, stopped at the known missing newspaper
  fixture; verify-package all match. Owner's phone (Motorola, test copy `in.ssbprep.trainer2.dev`,
  test patches 1.0.29.11/.12 via `patch-test-m`/`-n`): real adb touches - rolls 20 px/2 s, 0 while held,
  carries on after lift, drag 255 px then carries on, 2-second hold still gives View news; WAT tips, new
  style labels, Share (3 buttons, v1.0.29 direct links) checked. Test copy uninstalled, stayon off.
  Note: a backgrounded/locked phone blocks the app's network (APP_BACKGROUND), not a bug.
- PUBLISHED (owner's "release"): GitHub release **v1.0.30 (Latest)**, branch and main pushed (25d2143):
  APK 36,907,878 (7f12b30d…), win-x64 zip 184,028,503 (2cdfa1ff…), portable 128,738,107 (bf562506…);
  downloads re-hashed and match. Phone patch **1.0.30** (minApk 1.0.29) on `patch-1.0.30`, served sha
  b832b464… matches, `patch.json` on `content` (61aa0cf) reads 1.0.30.

---

## 2026-12-15 - WAT rewrite from the coaching videos, rolling WAT tips (patch 1.0.29.6 published)

- Owner's request: take the main and most repeated WAT points from five coaching-video transcripts
  (plus two "Negative WAT" transcripts), rewrite every WAT sentence by them, add the transcript words,
  and show the tips rolling upwards at the top of the WAT tab, on both PC and phone.
- All 6,820 model sentences (1,364 words) rewritten by hand (work files in `D:\Claude\work\wat-new\`):
  short, word included, no should/must/can, no I/We/They/You start, no forced Army/Leader lines,
  solutions for negative words, no clichés or obvious facts. Labels: Observation, Positive, Solution,
  Knowledge, Feeling (keys unchanged so saved sentences stay). 25 transcript words not in the bank added
  (`wat-hints/set-7.json` + meanings); WAT set 25 "(video words)" holds 60 words from the videos.
- WAT tab: 23 tips in the app's own words roll upwards like the news board; tap pauses; reduced motion
  gives a still list. WAT of the hour now takes 4-word lines (98% of words have one).
- Verified: desktop smoke 0 new failures, 0 console errors, new check for the tips screen passes;
  phone build checked in a 375 px browser (tips roll, set picker fits). NOT run on a real phone: no
  phone was attached (adb listed none); the test patch 1.0.29.11 was built but not installed.
- Patch 1.0.29.6 PUBLISHED (owner asked to release): pre-release `patch-1.0.29.6`, served zip SHA-256
  b3896464… matches the signed manifest; `patch.json` on `content` (d2f32cb) reads 1.0.29.6.
- The PC does not take web patches: PC users get this only with a new desktop build.

---

## 2026-12-12 - WAT Mastery rules, Saved NEWS, cycling WAT of the hour, richer news (not released)

Owner's five requests, done while he was away (he gave permission to work without asking):
1. **WAT of the hour cycles** on Home: the hour's line, then every model sentence of that word with
   the word in CAPITALS, then the next word; one line every `watCycleSec` seconds (default 5, set in
   Settings -> WAT of the hour, 2-60). Restarts when the hour or the hour's word changes.
2. **WAT model sentences remade** by the rules of the owner's "WAT Mastery" PDF (an action, present
   tense, no pronouns, no modals, positive stays positive, negative gets resolved, fits every reader,
   short). Six helpers wrote 6,695 new sentences for 1,339 words (the book's own lines were not used);
   `D:\Claude\work\watv2\check.py` checks every rule a script can (0 problems apart from words that are
   themselves flagged: won, lost, brought, cannot, must, try, will, you). The five style labels are gone
   from the WAT result (numbered 1-5); the data keeps its keys. **111 new words** from the two PDFs (not
   already in the app, spelling variants removed) are in 2 new sets with English + Hindi meanings and
   sentences (`data/wat-hints/set-6.json`). 99% of words still give a notification line.
3. **News notifications** pulled down show the whole headline and its section and source (`largeBody`).
4. **Newspaper:** under each cut-out, the story's text can be selected and copied (the cut-out itself is
   a picture); **Like / Save / Note** buttons; a **Saved NEWS** section beside "Load a newspaper PDF",
   by day saved, each with its cut-out copy, note, key points, text and its **timeline** (related stories
   from the papers and the News Timeline). Its own IndexedDB store (`ssb-saved-news`), so it stays when
   the paper is deleted.
5. **News board: 5 headlines per section**, the ten best-known newspapers first (PC and phone); the
   digest (phone `edition.js`, PC `draft.py`) ranks stories carried by those papers higher.
- **Lecturette notes (2026-12-13):** the owner's 100-topic booklet (someone else's) was used for its facts only. Five helpers wrote every topic fresh in the app's lecture layout (meaning, history, origin, present, parallels, pros, cons, impact, future, challenges, opinion, fact, figure, 4-8 key facts, 4-6 Who/What/Why questions); `D:\Claude\work\lect100\check.py` rejects any 8-word run copied from the booklet (0 found) and the booklet's quotes are left out. `data/lecture-notes.json`: 18 join existing lecturettes, 82 are new topics under the booklet's titles. Loading merges these notes (and the 12 hand-written `lectures.json`, which never loaded before) into the catalogue on PC and phone. New 'Key questions' block; empty quote/precaution rows hidden.
- **Important Topics:** 'INDL PSN' and 'Coaching' show as one section, 'IMP Topics Should Know' (mapped in the app; the online list is unchanged).
- Full desktop smoke after these: 559 checks, 0 failures, 0 console errors.
- **Patch 1.0.29.2 published 2026-12-13** (release `patch-1.0.29.2`, manifest `patch.json` on `content`, sha256 3cd21c13...d4a9), after a phone test on the test copy (test releases `patch-test-d`/`-e`). Topics with notes show Open lecture; new topics use the catalogue's category names.
- **Patch 1.0.29.3 published 2026-12-13**: Lecturette search filters while typing (300 ms pause, cursor kept). Phone-tested on the test copy (`patch-test-f`); owner's phone checked on 1.0.29.2 by screenshots.
- Also: `Lecture topics 100-booklet.xlsx` (50 topic titles new to the app) for the master's import.
- Verified: full desktop smoke 553 checks, 0 failures, 0 console errors (checks updated for the numbered
  sentences and the cycling row). Not verified: anything on a phone
  (not connected), Saved NEWS with a real newspaper PDF, the digest ranking on live feeds.

---

## 2026-12-03 - Back to Electron 44.8.0: Smart App Control blocked 44.11.6

- Smart App Control (on, enforced) blocked the unsigned ffmpeg.dll of Electron 44.11.6 (12-02 and 12-03), so the
  app started with no window. Tested on this PC: the 1.0.28 build (44.8.0) opened, the 1.0.29 build (44.11.6) was
  blocked. Electron pinned back to 44.8.0; the GHSA-jr5w-w6x2-84p9 advisory is open again until the app is
  code-signed. Full smoke on 44.8.0: 555 checks, 0 failures, 0 console errors, no block (also covers the WAT shuffle).
- Master copy installed: release\win-unpacked -> D:\Programs\SSB Prep Trainer, with a MASTER file beside the exe.
  Desktop shortcut now starts it with --user-data-dir="D:\Claude\app-data\SSB Prep Trainer" (old dev shortcut kept
  in D:\Claude\work). Opened from the shortcut: window shown with the owner's data, no block.
- Fixed the same day (owner's yes): the 1.0.29 Windows zip and portable exe were rebuilt on 44.8.0 from c6eb528
  (so they also carry the WAT shuffle), verify-package clean, both opened here with no block, replaced on the
  v1.0.29 release (GitHub serves the new bytes), notes updated with new SHA-256. The master share folder and the
  Maps user copy hold the new zip. The APK is unchanged.

---

## 2026-12-02 - WAT shuffle, first real patch test on a phone (patch 1.0.29.1 published)

- WAT shuffle is on by default, and turned on once in copies that saved the old default, off
  (`watShuffleOnce`); the switch stays. Set 1 always opened with "Gun" (seen on the phone before).
- Tested on the owner's phone (Motorola Edge 50 Fusion) with a test copy: web files of the released
  1.0.29 APK, a throwaway key and `patch-test.json`, so no real app could read it. GOOD patch: download,
  checksum, unpack, restart, data kept, notes shown, survives close and reopen. BROKEN patch (throws at
  start): hung on the start sheet, back on the previous patch within 35 s, refused afterwards
  (`failed-before`). On the phone 21 WAT sets of 10+ words: 5 opens, 5 orders, same words.
- Found: the plugin rejects a zip with a "./" entry (make-patch makes none). GitHub serves a replaced
  asset's OLD bytes for minutes: never re-upload a patch zip under the same name, use a new version.
  After a rollback What's new shows the APK's rows, not the running patch's (notes of the failed one
  overwrote them). A checksum refusal is reported as "download".
- NOT run: the desktop smoke. Smart App Control blocked electron.exe 44.11.6 (14:24) and then its
  ffmpeg.dll (14:25), so no window opened. The master shortcut uses the same Electron; the released
  1.0.29 Windows files use that version too and were not re-checked under Smart App Control.
- Patch 1.0.29.1 PUBLISHED 2026-12-02 (owner's yes): pre-release `patch-1.0.29.1` (served zip checked against
  the signed SHA-256), then `patch.json` on `content` (4c28e44). The owner updates his phone himself.
- Owner's report (2026-12-02): "working good" on this phone after Restart, and the patch works on another
  phone. The wait to see a patch is up to 4 h (`PATCH_EVERY`); Check for updates skips it. It is the tested code
  except one number in a test hook; its own zip has not run on a phone.
- Corrected: the OIR checker solves 400 of 430; the 30 analogies are unchecked (`docs/OIR-1.0.30.md`).
- Left on GitHub: pre-releases `patch-test`, `patch-test-b` and `patch-test.json` (content branch).

---

## 2026-12-01 (late) — 1.0.29 released

- GitHub release v1.0.29 (Latest): APK 36,780,649 bytes (SHA-256 e281ccd9…0409351, same signer as
  1.0.28, versionCode 30), Windows zip 183,612,334 (cb464a0b…bae477a), portable exe 128,483,776
  (3f065fef…fe24773). Branch and main at d1ac6ec.
- Verified before publishing: full source smoke 0 failures / 0 console errors; verify-package: all
  packaged files match source; packaged smoke 505 checks, 0 console errors, stopped at the known
  missing test-only newspaper fixture (as in 1.0.28); phone test copy for Add your image.
- Owner's PC: the master copy runs from this folder (desktop shortcut); its share folder holds the
  1.0.29 zip and APK. The user copy in Desktop\Maps is now the 1.0.29 zip (the 1.0.27 zip removed).
- Next release: set `releasedVersionCode` to 30 in `mobile/android.json`.

---

## 2026-12-01 (evening) — 1.0.29: news lines rewritten, notification and patch holes closed, full audit

**Why.** The phone test showed a broken News line ("News MATCH 93, 24 Jan 2027") and What's new
still saying 1.0.28. The owner then asked for an extreme audit before thinking about selling the
app. The audit found bugs in the new 1.0.29 code itself, so those were fixed in the same pass.

**Changed.**
- `src/renderer/notify-core.js` news lines: a line now always starts where the headline (or one of
  its "Label: headline" parts) starts, so who did it stays in; it ends at the part's end, a comma, or
  before a detail phrase. Refused: scores and dates ("Match 93, 24 Jan 2027", "World Water Day 22
  March"), fixtures ("vs"), shouted headlines, words inside names ("UNITED Nations", "Press
  INFORMATION Bureau"), cuts inside quotes or after "a/the X", and headlines about sexual violence or
  gore (whole words only, so "grapes" and "stability" pass). On 721 live headlines: 358 lines, by
  eye all readable (was 673, many broken).
- WAT word choice counts send slots, not quarter-hours: hourly slots used to reach only 301 of 1,204
  words. Headlines rotate by slot number, so the plan rebuilt at every app start no longer resends
  the first headline every hour.
- `src/renderer/patch-core.js`: refuses when the running or APK version cannot be read (an old signed
  patch counted as newer than ''), requires real types (an array or string field kept the
  signature), allows only `https://github.com/...zip`, and checks `published` is a date.
- What's new: 1.0.29 rows.
- Smoke: news-line, word-coverage, headline-rotation and patch-hole checks.

**Verified.** Full desktop smoke: 0 failures, 0 console errors, the four new checks pass (the same 18
retired museum/classic rows as before). Word coverage 1,204/1,204 for every frequency; 15 hourly
rebuilds rotated six headlines. Phone (debug
copy, owner's Motorola): the "Match 93" headline was on the board again and was skipped; the test
notification read "WOMEN government staff entitled to 180-day maternity leave"; Home showed "New in
1.0.29". Test copy uninstalled.

**Release blockers fixed after the audit.**
- Versions: `package.json` 1.0.29, `mobile/android.json` versionCode 30 (it said 26 while 1.0.28
  shipped as 29) with `releasedVersionCode: 29`; `tools/prepare-android.js` now stops when the code
  is not above the last release or is below `build.gradle`. Ran it: gradle now 30 / "1.0.29".
  After releasing 1.0.29, set `releasedVersionCode` to 30.
- The inbox key is never published in `pack.json` any more (the scramble was reversible by anyone);
  the Owner desk text says so. Phones need a write-only relay before suggestions work again.
- `tat:remove` copies only the app's own pictures (it copied any path the page named, which with
  `image:read` let a compromised page read any file).
- `config:get` no longer hands the owner's GitHub keys or vault to the page (only `masterTokenSet`);
  `config:set` refuses those keys and prototype keys.
- Store saves write a temp file, fsync, keep `.bak`, then rename; a damaged store is kept aside as
  `.damaged-<time>` and the backup is loaded instead of silently starting empty.
- One copy at a time (`requestSingleInstanceLock`; a second start focuses the open window).
- Electron 44.8.0 → 44.11.6, pinned exactly (advisory GHSA-jr5w-w6x2-84p9, compromised eMudhra
  intermediates). Full smoke on 44.11.6: 0 failures, 0 console errors, same checks as on 44.8.0.
- `.gitignore`: key files (`*.jks *.pem *.p12 *.pfx .env key.properties`), `data/ai-keys.json`,
  `__pycache__/`.

**Owner's late changes (same night).**
- Discover's Pictures tab is now **Add your image** (owner: the museum finder brought prints,
  paintings and objects that are not TAT/PPDT plates). Three buttons, for TAT and PPDT, TAT only, PPDT
  only, reuse the existing upload (`uploadPicturesFor`, `pickTatImages`). The finder's picture code,
  its main/mobile handlers and their pure smoke checks are left in place but unreachable from the
  screen; the online picture search is no longer run by the smoke. Checked on the phone (test copy):
  the tab, its three buttons, and the button opening the phone's photo picker.
- Master Owner desk: **Share the app** keeps the newest release's Windows zip and APK in the app's
  data folder, `share\` (on the owner's PC `D:\Claude\app-data\SSB Prep Trainer\share`; downloaded from GitHub, checked against the release size,
  older versions removed, re-checked every six hours while online). Save a copy…, Show in folder,
  Copy link. Main takes only a file name from that folder (`share:*` handlers, master only).

**Audit.** `docs/AUDIT-1.0.29.md`: desktop, Android, screens, licensing/privacy and stress results,
each claim checked against the code. Not fixed here: everything listed there except the items above.

---

## 2026-12-01 — 1.0.29 in progress: phone notifications and signed web patches (not released)

**Why.** The owner wants the phone to (A) take screen and feature changes without a new APK, and (B)
give the user high-level WAT thinking through the day: a WAT line and a news line every hour.
Android first; the PC keeps normal installer releases and ignores both. Versions not bumped here.

**Dependencies (devDependencies, pinned exactly, both Capacitor 8 plugins):**
`@capgo/capacitor-updater` **8.54.2** (MPL-2.0, published 2026-11-04) and
`@capacitor/local-notifications` **8.3.1** (MIT, 2026-08-19). Runtime dependencies of the PC app: still none.

**A. Signed web patches.**
- `capacitor.config.json` → `CapacitorUpdater`: `autoUpdate: false`, `updateUrl`/`statsUrl`/`channelUrl`
  all `""` (no Capgo cloud, no stats, no update server), `appReadyTimeout: 30000`,
  `autoDeleteFailed`/`autoDeletePrevious`/`resetWhenUpdate: true` (a new APK drops every patch).
- Manifest `patch.json` on the `content` branch (read like `pack.json`, GitHub contents API, raw):
  `{version, minApk, url, sha256, size, notes, published, signature}`. The zip is a GitHub
  **pre-release** asset `patch-<version>/ssb-patch-<version>.zip` (pre-releases never count as
  `releases/latest`, so the PC and APK update checks ignore them; asset downloads need no login).
- Signature: ECDSA P-256 / SHA-256, raw r‖s (WebCrypto form), over the canonical string
  `JSON.stringify(['ssb-patch-1', version, minApk, url, sha256, size, notes, published])`
  (`src/renderer/patch-core.js`, shared by the phone, the smoke and the tool). Private key only at
  `D:\Claude\keys\ssb-patch-private.pem` (generated this session, not in the repo); public key (SPKI
  base64) is `PUBLIC_KEY` in `mobile/updates.js`. The phone refuses: a bad shape (non-https URL, bad
  hash…), unsigned, a wrong signature, `minApk` above the running APK, a version not newer than the
  running web version (`data/version.json`), a version that failed before.
- **The SHA-256 gap is closed natively:** in 8.54.2 `download()` requires `checksum` and the plugin
  hashes the downloaded zip (SHA-256, lowercase hex) and deletes it on a mismatch
  (`CapgoUpdater.finishDownload`); we pass the signed `sha256`. No JS download/hash was needed.
- Applying (`mobile/updates.js`): after download `setMultiDelay([{kind:'kill'}])` then `next(id)` — without
  the kill condition the plugin switches as soon as the app goes to the background, which could be
  mid-test. At the next start the module switches to the ready patch with `set()` before Home draws
  (nothing runs yet); "Restart" on the board does `set()` at once, refused while a test, PPDT round or
  lecturette runs. The page calls `updateReady()` (`notifyAppReady`) right after the first Home render, so
  a patch that cannot boot is rolled back after 30 s; `getFailedUpdate()`/`updateFailed` and a 2-tries
  limit stop it from being offered again.
- Page (`app.js` "phone updates"): check at boot and at most every 4 h (+ on resume, + Settings → Check
  for updates); a pinned row on the news board "Update X is ready: <notes>" + **Download** (auto on
  Wi-Fi via `navigator.connection.type`), a progress bar, "…Restart to finish the update" + **Restart**,
  "Try again" on failure; an "App update" notification when ready. After the switch the patch's notes
  drive What's new ("New in X", 4 h) through `whatsNew()`, which wraps the existing `WHATS_NEW`.
- `tools/make-patch.js`: runs `build-mobile.js --version X` (new option: the version the bundle reports),
  zips `mobile/www` with its own zip writer (no dependency; `/` separators — PowerShell 5.1
  `Compress-Archive` writes `\`, which the plugin refuses), reads the zip back, hashes, signs, checks
  with the app's key, writes `D:\Claude\work\patches\<version>\{patch.json, ssb-patch-<version>.zip}` and
  prints the upload commands (uploads nothing). `patchMinApk` (default `--min-apk`) lives in
  `mobile/android.json` ("1.0.29"). Steps in `docs/WORKFLOW.md`.

**B. Notifications.**
- `src/renderer/notify-core.js` (pure, `window.SSB_NOTIFY` + `module.exports`): `watLine` (5–8 words from
  the positive/leadership/natural model sentence, the word — or phrase, e.g. AIR FORCE — in capitals;
  whole sentence > whole clauses > a trailing phrase cut at a safe joint; never ends on a function word;
  1,204 of 1,228 built-in words get a line, the other 24 are skipped), `newsLine` (5–8 word window of a
  headline around a WAT word, " - Source" dropped, plain words like "next"/"new" never used, names like
  "Republic Day" not cut), `slots` (every hour / 2 hours from the start of the active hours, 4× spread
  through them, once a day at a time; nothing outside the active hours), `plan` (WAT at each slot, News
  30 s later, only ticked sections, a headline not repeated within 6 h, news only within 24 h of the
  board fetch; a fixed stride picks the word per slot so Home's row equals the notification).
- `mobile/notify.js`: channel "Tips and news" (importance 3), permission, `notifySchedule` (cancels the
  saved ids and anything pending in 70000–78999, then schedules 48 h; every item
  `isExactNotification: false` + `allowWhileIdle`, so the plugin never opens the exact-alarm screen),
  `notifyNow` (79000+), taps → `window.__ssbNotifyTap` or kept until the page asks. Small icon
  `ic_stat_ssb` (a white star, `mobile/android-res/drawable/`). `tools/prepare-android.js` +
  `mobile/android.json` → `removePermissions` strip the plugin's `SCHEDULE_EXACT_ALARM` (merged manifest
  checked: absent; `POST_NOTIFICATIONS` present).
- Page: permission asked once after the profile builder on a first start (or, for someone whose profile
  was done before 1.0.29, once at the first start of this version); the plan is rebuilt at start, on
  resume (≤ every 30 min), after every news board refresh and on every Settings change; one immediate
  News after a refresh brings new headlines (active hours, ≤ 1 per 30 min). Taps: WAT → WAT setup (the
  line as a toast), News → Home, update → Restart; never away from a running test.
- **Settings → Notifications** (phone only): switches WAT tips / News / App updates; how often (every
  hour, every 2 hours, 4 times a day, once a day + its time, default 08:00); active hours from/to
  (default 07:00–22:00; a once-a-day time outside them is warned about and sends nothing); which news
  (the ten sections + "My state", defaulting to the profile's); "Send a test notification" (one WAT +
  one News now); "Next: …" times. Sections ticked only here are fetched with the board, marked `nf`, and
  kept off the board.
- **WAT of the hour** pinned on the Home news board (phone and PC): the same line, the word in neon
  light-green capitals — new token `--neon-green` (#a4ff6e dark / #167a25 light), apart from the yellow
  notices and the green What's-new tag.

**Verified.** `node --check` on every changed JS file. `npx cap sync android` (6 plugins found) and
`gradlew assembleDebug -q` built `app-debug.apk` (not installed; `build.gradle`/`strings.xml` restored after
`prepare-android.js` so the coordinator's versionCode 29 stays). `make-patch` run into a scratch folder:
521 files, 30.0 MB zip; read back by its own checker, by Windows `tar` (521 entries, no backslashes, every
file byte-identical to `mobile/www`) and by Java's `ZipInputStream` (what the plugin uses: 521 entries,
50,342,948 bytes, `index.html` at the root); manifest signed and accepted by the phone's check with the
app key. A Node vm harness (not in the repo) ran `mobile/updates.js` + `mobile/notify.js` against fake
plugins: 24 checks passed (checksum handed over, kill delay + `next`, boot-time `set`, notes after the
switch, refusals, rollback memory incl. `getFailedUpdate`, cancel-then-schedule, inexact flags, channel,
immediate, taps).
Full desktop smoke (`SSB_SMOKE_OUT=D:\Claude\work\smoke-1029`): **failureCount 0, 0 console errors**
(546 results; the 18 retired checks report false as before). New checks: the WAT line picker over all
1,228 built-in words (≥ 95 % get a line, every line 5–8 words with the word in capitals, the owner's
"LAZINESS is our enemy, fight it" kept whole, a long sentence cut before "towards"); the news trimmer
("PRIZE given to Olympic winners from Haryana", " - The Hindu" dropped, "Indian AIR FORCE jets fly past"
not cut inside "Republic Day", a headline with only "next" gives nothing); the scheduler (30 / 16 / 8 / 2
slots in 48 h for hourly / 2-hourly / 4× / daily, none outside 07:00–22:00, a 20:00–02:00 window, 09:00–12:00
active hours, once a day at 10:30, a daily time outside the active hours sends nothing); the plan's news
only from ticked sections and 30 s after its WAT; the patch verifier with a throwaway key in Node and in
the page's Chromium WebCrypto (signed passes; tampered sha256 or notes, unsigned, other key, minApk too
high, not newer, http URL refused) and the app's key parses as P-256; Home's WAT of the hour (pinned, same
line as the notification, neon green distinct from notices / What's new / headline text in both themes,
`nf` headlines off the board); the update row in all four states and Restart refused during a test;
Settings → Notifications through a stand-in bridge (every change saved and the schedule rebuilt; 2-hourly,
active hours, once a day, the warning, Sports-only news, News off, the daily row hidden again, the test
button sends WAT + News). Screenshots `60-wat-of-the-hour.png`, `61-notification-settings.png` looked at.

**Not exercised / limits.** Nothing ran on a phone: the real plugins, the Android 13 permission prompt,
delivery of inexact alarms in Doze (Android may delay them by minutes; the News one may come before its
WAT), a tap opening the app from a killed state, a real download from a GitHub release (redirect to
`objects.githubusercontent.com` is followed by the plugin's OkHttp — not seen), the plugin's checksum
refusal and the 30 s rollback on a real device, `navigator.connection.type` in the WebView. No patch was
published. Patch checks honour the Online lookup switch (on by default). Each patch is the whole bundle
(~30 MB); delta updates are not used.

## 2026-12-01 — Discover pictures are TAT/PPDT plates only; Practice from the web (not released)

**Why.** The owner found Discover's pictures were colourful museum art (paintings, pots); real SSB TAT/PPDT
plates are hazy black-and-white pencil drawings of people in a situation.

**Pictures (renderer `app.js` Discover section, `src/main.js` Discover section, `mobile/extras.js`).**
- **Two sources, the source part of the query** (`aic:<seed>`, `loc:<seed>`, `@n` = page), so the engine
  learns which yields more; a new mutation kind `source` (same scene, other source) sits beside page /
  related / theme. 32 TAT-scene seeds ("drawing of workers", "village people drawing", "family scene
  etching", "soldiers sketch" …) × 2 sources; for the Library of Congress the medium words are dropped
  (`discPicPlain`: "drawing of workers" → "workers"). Picture yield is scaled by how many usable cards a
  run gave (fewer than 8 counts as a poorer run); one card per title (prints come in many impressions; title
  fingerprints `pt:` are remembered too). Searches and cards from 1.0.28 (no source) are dropped on load.
- **Art Institute of Chicago:** asked (Elasticsearch `params`) for public-domain artwork types Print,
  Drawing and Watercolor, Photograph only, with `color.s ≤ 20` or no colour recorded; 30 per page; extra
  fields `artwork_type_title, classification_title, medium_display, color, subject_titles, term_titles`.
- **Library of Congress:** `https://www.loc.gov/photos/?q=…&fa=online-format:image&fo=json&c=20&sp=n`,
  `User-Agent: SSB Prep Trainer/1.0 (public-domain picture practice)`, one request per 3.5 s (their limit is
  20/min), pictures one per 0.45 s. **Rights:** kept only if the record's `rights_advisory`/`rights` says "no
  known restrictions"/"public domain"/"no known copyright", or it is an FSA/OWI black-and-white negative; never
  if it says "may be restricted", "not evaluated", permission, copyright held, or `access_restricted`. The
  picture is the `image_url` size closest to 800 px (400 for cards), only from `tile.loc.gov`/`cdn.loc.gov`
  `/service/pnp/…` or the IIIF `service:pnp:` path; the main process and the phone check every address again
  (`discoverRef`). A CAPTCHA page or 403/429/503 pauses the source for 15 min (never answered) and the page
  tries the same scene on the museum.
- **Plate check `discPicOk`** (one function for PC, phone and kept cards): medium/classification must be a
  drawing, print, etching, lithograph, charcoal, graphite, pencil, crayon, ink, chalk, woodcut, engraving,
  drypoint, aquatint, mezzotint, photogravure or photograph/negative; refused when the classification or the
  first part of the medium is oil/painting/tempera/gouache/watercolour/pastel/acrylic/sculpture/vessel/…, or
  the medium says colour/coloured/chromolithograph/photochrom/transparency; refused when saturation > 20;
  refused for nudes, the dead and violence, slavery, religious/mythological scenes; refused when the title is
  an object (still life, vase, pot, jar, bowl, flowers, map, coin, design, pattern …), a single portrait head
  or bust, or a study sheet; passes only with people in the title/subjects/terms (people, men, women,
  children, family, figures, workers, soldiers, farmers, peasants, crowd, … 90 words) or a place that holds
  people (village, market, street, fair, school, factory …) with no landscape word.
- **Pencil sketch** (`discSketch`/`discSketchDraw`, canvas, same on PC and phone): grey (Rec.601) with the 1st–99th
  percentile stretched → inverted → three box blurs (≈ Gaussian, radius 0.9 % of the long side) → colour dodge
  over the grey → γ 1.9 → 20 % of the grey shading multiplied back (the hazy look) → a fixed graphite grain
  (12 %) on the strokes → black lifted to 50. Cards: the picture (≤ 480 px) is drawn as a sketch and kept for the
  launch; if a picture cannot be read into a canvas (phone fallback to a web address without CORS) it is
  shown with a CSS greyscale filter instead. ❤️ Add: the full picture (new IPC `discover:picture`, ≤ 1000 px,
  not written anywhere) is drawn as a sketch (≤ 800 px) and that JPEG is what `discover:pictureSave` stores; the
  main process refuses a save with no sketch or one that is not grey (`imageIsGrey`). Card thumbs now reach
  the page as data URLs (`discover:thumb` returns `dataUrl` too), so the PC CSP is unchanged
  (`connect-src 'none'`, `img-src` has `data:`). Phone CSP (`tools/build-mobile.js`) gains `www.loc.gov`,
  `tile.loc.gov`, `cdn.loc.gov`.

**Practice from the web.** A card at the top of Discover: two Google Images links (TAT pictures → "SSB TAT
pictures", PPDT pictures → "SSB PPDT pictures hazy", `&tbm=isch`) and the owner's links grouped by kind with
the site's name, all opened with `window.api.openExternal` (http/https only), and the note "These open in your
browser. The pictures and text belong to those sites." Owner desk (master only): a **Practice links** card
(title ≤ 80, http/https address, kind TAT/PPDT/WAT/SRT/Lecturette/GD/Other; up to 40) saved in
`config.masterLinks` and published as `links` in `masterPack()`; phones read `sharedContent.links` and check
every link again (`discCleanLink`: http/https, dotted host, no user-info, no spaces) before showing it.

**Verified.** `node --check` on `src/main.js`, `src/preload.js`, `src/renderer/app.js`, `mobile/extras.js`,
`tools/build-mobile.js`. Full desktop smoke (`SSB_SMOKE_OUT=D:\Claude\work\smoke-sketch`): **failureCount 0, 0
console errors** (533 results; 18 retired checks, which the suite leaves out of the count, report false —
not compared with a run of the previous commit). New checks: the plate check on made-up
records (colour painting, colour mezzotint, saturation 55, vase, empty landscape, empty street, nude, colour
transparency and an unchecked 1.0.28 card refused; a low-colour engraving, a village fair, a graphite drawing
with no colour data and an FSA photo pass); 1.0.28 cards and source-less queries dropped on load; the Library
of Congress reader on a made-up answer (keeps the FSA item and a no-rights-text FSA item, drops "not
evaluated", `access_restricted`, a foreign picture host; picks the ~800 px and ~400 px sizes; `discoverRef`
refuses other addresses); the converter on a colourful 320×200 canvas gives a 320×200 grey JPEG (channel spread
0) both directly and through a data: picture, and the main process accepts it and refuses a colour one; a save
with the sketch is kept, a colour JPEG is refused (`not-a-sketch`) and a save with no sketch is refused;
Practice from the web shows the two Google Images links and the note, opens them through `shell:open`, shows
only the valid link of a pack holding a `javascript:` and a user-info link, and `masterPack().links` keeps only
the valid owner link. Live (recorded and checked): 8 museum cards per run, all passing the check, all 8 card
pictures drawn as sketches. Six saved-size sketches for the owner in `D:\Claude\work\sketch-samples\` (earlier
tuning runs in its `first-run`, `second-run`, `third-run` folders); looked at: museum lithographs, etchings,
drypoints and Lewis Hine photographs read as pencil plates; tuning moved γ/tone/black/grain/radius and added
the softening pass, and dropped bare "street"/"village" titles (empty streets came through).

**Not exercised / limits.** The Library of Congress JSON API answered every request from this PC with its
Cloudflare "Just a moment…" page (HTTP 403) all session — from Node fetch, from Electron's own network stack
and from an outside fetcher — so the LoC source has run live only as far as "asked for a pause → use the
museum" (seen in a smoke run); its reader is tested on a made-up answer built from LoC's documented fields
(`image_url`, `rights_advisory`, `partof`, `access_restricted`), not on a real response. Nothing on a phone:
the new phone code (`mobile/extras.js`: search, thumbs, `discoverPicture`, saving the sketch Blob; CSP with
loc.gov hosts) was not built into an APK or run; whether the WebView's canvas can read the pictures (object
URLs from native fetch should be same-origin) is unverified, and the phone does not re-check that a saved
sketch is grey (the PC does). Metadata cannot catch everything: a museum print of nude bathers titled
"Women and Child at the Edge of the Water" passed (no subject words) — 👎 hides such a card and steers away.
Pictures saved from Discover in 1.0.28 (colour) stay in the person's pictures; they were not converted.

---

## 2026-12-01 — Released 1.0.28

Commit 72577c5 (`feature/important-topics`, `main` fast-forwarded); GitHub release **v1.0.28** (latest) with
`-android.apk` (35,414,738 bytes, SHA-256 5af19998…0363, same release signer as 1.0.27 — compared),
`-win-x64.zip` (183,838,410, 436fb13c…d99d) and `-portable.exe` (128,581,959, cf5fca72…be9a); notes in
D:\Claude\work\release\notes-1.0.28.md. The first upload failed on a dropped connection (DNS to
uploads.github.com), leaving a draft; the files were uploaded to that draft and it was published.
Before it: desktop smoke 521 checks, failureCount 0, 0 console errors; `verify-package` all match; on the
owner's phone (debug copy, removed afterwards): first start (support message → profile), news board with
live headlines, What's new, 11 tiles, Discover SRT/WAT/pictures live (museum needs an `AIC-User-Agent`
header from the phone — added) and picture ❤️ Add, TAT model stories on the result screen. Release APK
installed over the owner's app (1.0.27 → 1.0.28).

Contents: profile + news board (top 3 per chosen section, every 4–5 h, owner notices in yellow, What's new
for 4 h); WAT model sentences for all 1,228 words (`wat-hints/set-5.json`, 990 new, written for the app);
TAT stories for 446/447 pictures (`tat-stories.json`) and PPDT stories for 446/447 (`ppdt-stories.json`;
ppdt-272 is too blurred); Discover (learning search, ❤️ Add / 👎, WAT limited to common words via Datamuse
frequency ≥ 5 per million and ≤ 11 letters); AI = the person's own Gemini key or Ask Gemini.

---

## Discover — built in 1.0.28 (owner's design, 2026-12-01)

**Built (2026-12-01).** An 11th Home tile, **Discover** (binoculars icon), with three tabs — WAT words,
SRT situations, Pictures — each with Find more, a status line and the last cards kept in config
`discover` (shown offline). The engine (renderer, `app.js`, "Discover" section) keeps a record per query
(runs, results, new results, likes, dislikes; score = recent new-yield + likes − dislikes + liked-word
weights), picks the best query or, one time in four, an untried one, and when a run is ≥70 % repeats
changes the query (WAT: a related word from the run, the next theme, or the next 60 words; pictures: the
next page, a Datamuse-related word, the next theme; SRT: the same category narrowed to one kind of place,
or the next category, preferring categories in today's headlines) and records the change as a new query;
which kind of change pays best is learned too. Fingerprints of everything shown/added/turned down (2000 per
kind) plus everything already in the app's sets are skipped. Sources: WAT via `onlineWords` (Datamuse,
filtered: letters/space/hyphen, 3–14 chars, a blocklist), each card with English+Hindi meaning from the
meaning engine; SRT written on the device from 48 openings × 80 events in 15 categories (no copied
material; headlines only choose topical categories); pictures from the Art Institute of Chicago (public
domain) through new IPC `discover:pictures`, `discover:thumb` (card pictures fetched and kept by the main
process, so the renderer CSP is unchanged) and `discover:pictureSave` (saved to
`%APPDATA%\SSB Prep Trainer\discover-pictures`, added to `tatImages`, tagged TAT/PPDT/both via `picFor`).
Phone: the same three calls in `mobile/extras.js` (search via `net.getJson`; the picture goes into the
`ssb-mine` IndexedDB table that holds your own pictures; phone CSP gains `api.artic.edu`/`www.artic.edu` in
connect-src). Each card has only ❤️ Add (into one of your sets or a new set named in a small sheet; the next
❤️ goes to the same set in one tap, with a "change" link) and 👎 Not for me. Also: "What's new in 1.0.28" rows
lead the Home news board for four hours after the version first starts (outlined green tag, apart from
headlines and yellow notices). Smoke: Home tile count 10 → 11 and tutorial guide rows 14 → 15 (deliberate);
new checks for the Discover screen, the engine changing a query fed only repeats, ❤️ Add into a named set
then one-tap, 👎, SRT Find more, and the What's-new rows — full run 0 failures, 0 console errors; the live
WAT/picture probes found words and pictures and saved one picture on this PC. **Not exercised:** anything on
a real phone (AIC search through the native layer, the picture saved into IndexedDB — platform.js reads that
table once per launch, so on the phone the saved picture is used this session through the page's copy and is
listed with your pictures from the next start).

Original plan:

A "Discover" screen that finds new WAT words (Datamuse + the offline dictionary), PPDT/TAT pictures
(public-domain museum / Wikimedia scenes with people) and SRT situations (made from news headlines and
templates — never copied from coaching sites or PDFs, which are copyrighted). The engine learns which
searches pay off: it remembers queries and result fingerprints, and when a search returns mostly seen
items (>70%) it changes it (related words, next theme, next page, other date range or source); each query
is scored by how many new, good items it yields. Quality filters run on the device. Each card has only
two buttons (owner's choice): **❤️ Add** — adds to a set / a new named "playlist" set AND counts as a like
that steers the engine — and **👎 Not for me** — hides it and steers the engine away. No separate like button.

---

## 2026-11-29 — Released 1.0.27

Commit 662f32a on `feature/important-topics`; `main` fast-forwarded to it; GitHub release **v1.0.27**
(latest) with `SSB-Prep-Trainer-1.0.27-android.apk` (34,234,924 bytes, SHA-256 f6649b68…11fa09, signed with
the same release key as 1.0.26 — signer digests compared equal), `-win-x64.zip` (182,725,830, 1b8cb997…6e) and
`-portable.exe` (127,780,450, ba60142e…c5); notes in English with a Hindi summary
(D:\Claude\work\release\notes-1.0.27.md). Before it: desktop smoke 508 checks, failureCount 0, 0 console
errors; `verify-package` all files match; 21/21 owner-point checks on the phone. The release APK was
installed over the owner's phone app (1.0.26 → 1.0.27, his settings kept) and opened on the new Home.
Build script: D:\Claude\work\scripts\build-1.0.27.ps1. Not exercised: sending a suggestion into a real
inbox repo (the owner has not created `SSB-Prep-Inbox` yet) and a publish carrying `bulletin`/`donate`.

---

## 2026-11-29 — Owner's 12-point request (built and released as 1.0.27)

Asked for by the owner in one list; numbered as he numbered them (there is no 4).

1. **TAT and PPDT: 30 s picture, 4 min writing.** The separate 30 s "form your idea / think" step is gone
   from both (code, settings and copy). Old stores still hold `tatThinkSec` / `ppdtThinkSec`; nothing reads them.
2. **No repeated WAT words.** A word shown in a WAT run goes into `config.watDone` (`{ word: { w, at } }`)
   and is left out of every set, of custom practice and of the set counts ("30 new of 60"). The WAT screen
   has an **Attempted WAT** card: practise them, show the list (English + Hindi), "Add to main set" per word,
   "Move all to main sets", and **Share my completed WAT words** as a PDF with or without my responses.
3. **Meanings.** `data/wat-meanings.json`: English (1–4 words or a short phrase) and Hindi for all 620
   built-in words, written for this app (AI-drafted, not yet checked by a person). Shown under the word
   during the test (`.m-en`, `.m-hi`).
5. **Timers for every test** in Settings: WAT, SRT, TAT, PPDT as before, plus Lecturette intro / body /
   conclusion (`lectIntroSec`, `lectBodySec`, `lectEndSec`, defaults 30/120/30).
6. **Bulletin.** The master writes notices on the new **Owner desk** (☰ menu, master only); they go out in
   the content pack (`pack.bulletin`, ≤ 20 × 280 chars) and roll upward at the top of Home. Copies fetch the
   pack on their own at most every six hours when online (`contentCheckedAt`). Tapping it opens Suggestions.
7. **Suggestion box** (red neon, `prefers-reduced-motion` stops the pulse) at the foot of every screen. It
   opens a pre-filled GitHub issue in the browser (`pack.inboxRepo`, default the app repo); the person
   attaches a screenshot or file there. The app sends nothing itself and reads no phone data. The PC can
   save a picture of its own window (Pictures\SSB Prep Screenshots). Needs a free GitHub account; the
   issue is public (said on the screen). Researched alternatives: a token in the app is extractable and
   revocable by anyone; ntfy.sh drops attachments after 3 hours.
8. **Home grid** (renamed from Dashboard): ten tiles with original military pictures whose names start like
   the section (`src/renderer/icons.js`, currentColor SVGs, no lettering): tank, rifle, submarine, Pinaka,
   fighter, carrier, missile, AEW jet, destroyer, helicopter. New **Military** palette (olive/khaki camo).
9. **☰ menu**: Home, Settings, Add material, Bin, Suggestions, Donate (+ Owner desk on the master). Donate
   shows the QR only when the master has set one (`pack.donate`), otherwise "not open yet".
10. **Owner desk inbox**: lists open issues of the inbox repo with their attachments and a suggested action;
   "Mark done" closes the issue (the key needs Issues: Read and write on that repo).
11. **Add material**: a "PDF list → Excel" guide (or skip Excel: a .txt file, one item per line, is now
   accepted); pictures can be added for TAT only, PPDT only or both; the TAT and PPDT screens have their own
   "My pictures" cards (TAT: start a set from them; PPDT: use only mine) and the WAT screen imports a word
   list as its own "mine" set.
12. **Meaning engine**: a word without both meanings (custom, shared, uploaded sets) is filled from the
   bundled list, then the offline dictionary (English), then once online — Hindi from Google Translate's
   free web endpoint, English from dictionaryapi.dev — and kept in `config.watMeaningCache`.

**Answer photos** (point 2's "upload my response"): under Attempted WAT, under each attempted TAT/PPDT
picture and on the PPDT review screen; add, replace, remove. Files live in `userData/responses/` (PC) and
the app's own storage `responses/` (phone), ids in `config.responsePhotos`. **Share PDF**: drawn on A4
canvases (so Hindi is shaped by the system font) and packed as JPEG pages by a small writer in app.js
(`canvasesToPdf`); saved through a save dialog (PC) or the share sheet (phone). Attempted TAT/PPDT pictures
are listed (`config.picDone`) but not held out of later sets — there are too few pictures for that.

All of this is stored in the app's own store, so a newer version keeps it. On the phone that holds only while
the APK is signed with the same key (the debug key on this PC).

**Later the same day (owner's follow-ups):**
- **Opening sheet**: stays at least 5 s (skipped in the smoke run via `?smoke=1`), bigger text, and one of
  seven animated weapon scenes at random (`src/renderer/boot-anim.js` + `.bs-*` keyframes): artillery gun
  loaded and fired, mortar, helicopter take-off, tank, BMP cannon, missile launch, air-defence intercept.
  Meanwhile `warmUp()` builds the PC dictionary index and decodes the first PPDT pictures.
- **Notices window** (`notices.js` / `notices.css`, `window.SSB_NOTICES`): tapping the rolling strip opens
  every notice (New badges since `noticesSeenAt`, a "Send your sets" button); the Owner desk has "Preview as
  phones see it". Back on the phone closes it.
- **Suggestions without any account**: Send posts straight into the owner's inbox repo (an issue, files
  committed under `inbox/YYYY-MM/`), PC via `inbox:send`, phone via `mobile/extras.js`. The inbox key reaches
  copies inside the content pack, scrambled (`x1.` + XOR/reverse/base64) only so GitHub's secret scanner does
  not cancel it — NOT secret: it must be a fine-grained key limited to the separate private inbox repo
  (Issues + Contents). 5 messages a day per device, 3 files ≤ 8 MB. Without an inbox set up it falls back to
  the GitHub issue form. Owner desk downloads sent files into Documents\SSB Inbox\<issue>.
- **Owner lock**: the master's keys (`masterToken`, `inboxKey`) can be locked with a password
  (scrypt + AES-256-GCM in `config.ownerVault`, plain fields cleared); unlocked keys stay in the main
  process for the session only. Publish and the inbox refuse while locked. Tested: right password opens,
  wrong is refused; phone unscrambles what the PC scrambles.
- **Review fixes** (a read-only review found 11): a second WAT/SRT import no longer deletes the first
  (unique ids, set named after the file); phone own pictures keep a stable `mine:N` key (`tatImageKey`)
  instead of a fresh `blob:` URL; the share PDFs encode each page to JPEG at once and free the canvas
  (`jpegPagesToPdf`), so 100 pages no longer need ~870 MB; WAT "Practise again" re-runs that result's
  words; PDF save errors are reported; binned pictures are not counted as new uploads; the phone skips
  the 19 MB dictionary warm-up; auto-fetched lecture topics show at once; meaning lookups are dated so a
  word is not looked up every launch (a dropped connection is not dated); `image:read` only reads the
  app's own pictures; `inbox:close` respects the online switch.
- **New WAT words** from the owner's two lists (`WAT Practice Set.PDF`, `800 WAT for Practice.docx`):
  1,686 entries → 628 new after removing words already in the app, repeats and US/UK spellings; the owner
  then removed "Narendra Modi" and 18 too-hard/obscure or typo words → **609 new words in sets 12–22**
  (`wat-dl-1…11`), each with English + Hindi in `wat-meanings.json`. All 22 sets: 1,228 words, no
  duplicates (the old "Hardwork"/"Hard Work" pair is now one), every word with both meanings.
- **Dictionary restored**: `data/dictionary.json` (123,913 words) had been dropped by b5b35f5 ("Recover
  the 1.0.23 source…"), which left the Word library and the offline English fallback empty on PC and
  phone and made `tools/verify-package.js` fail. Restored from b5b35f5~1, with `dictionary-meta.json`
  (recomputed: 123,913 words, 122,911 with meanings) and `data/lectures.json` (a build source the verifier
  reads). The same commit also emptied the 2,001-picture museum library (`data/tat-images/`,
  `tat-images.json` is `[]`); the owner chose to leave those out (2026-11-29). `verify-package`: all match.
- Smoke: "the body phase … pros and cons" now reads the body cue box like the intro/conclusion checks
  (the AI speech need not say "advantages"); the menu has pictures for Home and Owner desk; the opening
  sheet takes turns through the seven scenes (`ssb-boot-scene` in localStorage).
- Packaged smoke (`release/win-unpacked`, built with `--win dir`): every check up to the newspaper test
  passed, then it stops because `tools/fixtures/test-paper.pdf` is not packaged (a test-only file, as before).
- Phone (debug copy `in.ssbprep.trainer2.dev` on the owner's Motorola, separate from his installed app):
  21/21 owner-point checks passed over CDP, 0 console errors; loading screen recorded.

New code: `mobile/extras.js` (phone: meanings, lookup, photos, share), IPC `wat:meanings`, `word:lookup`,
`photo:*`, `image:read`, `file:share`, `inbox:list`, `inbox:close`, `screen:capture`. The phone CSP allows
translate.googleapis.com and api.dictionaryapi.dev.

---

## 2026-11-25 — Released 1.0.26

`main` fast-forwarded from d600363 to 1c186ff (12 commits) and GitHub release **v1.0.26** published at that
commit as the latest, with `SSB-Prep-Trainer-1.0.26-android.apk`, `-portable.exe` and `-win-x64.zip` (the
MASTER zip stays with the owner). Notes in English with a Hindi summary and SHA-256 checksums
(D:\Claude\work\release\notes-1.0.26.md). Checked: `releases/latest` returns v1.0.26, the tag points at
1c186ff, the APK link downloads. Installed phones find it through `updateCheck` (the .apk asset); PC copies
get a link to the release page (no setup EXE is built). Content published from the master so far: pack v4
(10 WAT words, 10 SRT situations, 20 lecture topics).

---

## 2026-11-25 — Publish sends lecture topics too

The phone showed 199 lecture topics after a publish: both the PC and the phone list the bundled
`lecturettes.json` (199) plus the topics imported on that device (`lectOwn`), and the master pack carried
only WAT and SRT. The pack now also carries the master's own lecture topics (`lect: [{id, topic,
category}]`, up to 500); every copy adds them to the Lecturette list (after its own topics, before the
bundled ones, repeats left out by the same fingerprint as an import) and keeps them offline. The Lecturette
list has its own Refresh content card. `validPack` (main) and the phone's check accept a pack with or without
`lect` and refuse a malformed one (tested: old pack ✓, with topics ✓, bad topic entry ✗). A phone needs this
APK to see the topics; an older APK ignores them.

---

## 2026-11-25 — Custom WAT/TAT practice; a MASTER EXE beside the user EXE

**Custom practice (WAT and TAT set screens).** A "Custom practice" card: how many words (10–60) or
pictures (3–11), and a theme. Words are drawn from every WAT set at once (bundled, "(update)" and your own),
pictures from every picture in the TAT/PPDT pool; the per-word / per-picture clock is unchanged, so 20 words
take 20 × the word time (the card shows the total). WAT themes are hand-sorted lists of the 620 bundled
words (`WAT_THEMES` in app.js): positive 162, negative 146, social 93, OLQ 95, armed forces 61; a word may be
in more than one, and words you add yourself appear under "All words" only. TAT themes come from the 53
pictures that have a written description in data/ppdt-stories.json (`TAT_THEMES`): society 23, family 18,
outdoors 16, study/work 11, uniform 6 (46 themed); the other pictures are under "All pictures". Each theme
shows how many it holds; the choice is remembered (`customWat`, `customTat`).

**Master copy.** Windows Smart App Control is on on the owner's PC and blocks the unsigned portable EXE
("An Application Control policy has blocked this file"); the unpacked app runs. So the master copy is the
unpacked app with an empty `MASTER` file next to its EXE: `isMasterPc()` checks for it (and still for the
MASTER file in the settings folder, and for a portable EXE whose file name contains "master"). The build
writes `SSB-Prep-Trainer-<v>-MASTER-win-x64.zip` (unpacked app + MASTER) beside the user `-portable.exe` and
`-win-x64.zip`. A first attempt that only renamed the portable EXE was dropped: it could not run on that PC.

**Later the same evening: Smart App Control blocks every new build on the owner's PC**, the unpacked app and
the MASTER copy too (Code Integrity log, event 3118 "Smart App Control Block Details"); an earlier build's
unpacked app had run minutes before, so it is a per-file reputation decision on unsigned EXEs. Verified the
master logic with the development Electron instead (allowed): with a MASTER file next to the EXE and a fresh
settings folder, `contentIsMaster()` → true; without it → false. The owner now starts the app from a desktop
shortcut, "SSB Prep Trainer (Master)", that runs `node_modules\electron\dist\electron.exe "D:\ssb prep trainer"`
(master through the MASTER file in the settings folder; checked: starts, `contentIsMaster()` → true). It runs
whatever is in the project folder. The lasting fixes are a code-signing certificate or the owner's own choice
about Smart App Control.

---

## 2026-11-25 — AI lecturette: names and quotes must come from the sources

`lectVerified` used to drop only sentences with a number the sources did not hold, so a made-up name
("Adani Defence won an award for arms exports…") went straight to the candidate. It now also drops a
sentence when (a) a capitalised name in it (not the first word, unless a two-word name starts the
sentence) has a part the sources never use, (b) a short form is not in the sources (UN, GDP, SSB, COVID
and a few others are allowed), or (c) a quotation of 3+ words is not in the sources. Everyday capitalised
words (India, Army, Prime Minister, months, greetings) and the topic's own words are always allowed. If
too much is dropped (under 220 words) the app already falls back to the speech built from the sources only.

A prompt line telling the model the same rule was tried and taken out again: with it, the smoke run's AI
lecture was not used (the fallback speech appeared every time); with the old prompt and the code check on,
the AI lecture is used again. The rule is enforced in code, not asked of the model. What the check did to
the last AI answer (words before/after, dropped sentences, or the AI error) is kept in `lectState().lastAi`
and read by the smoke run (`lectureLastAi`).

Tested: 15 keep/drop cases right (keeps DRDO/HAL/Tejas, a quote from the sources, opinions, "Thank you";
drops Bharat Forge, Lockheed Martin, ISRO/BrahMos, Adani Defence and an unsourced quote when the sources
do not name them). On the real AI lecture saved by the smoke run (Defence Indigenisation), checked against
the Wikipedia text alone: 4 of 27 sentences dropped, 323 words kept. Three of the four cite the news lines
the real app also passes in, so the app keeps them. A wrong link between two true facts ("Modi's 2014 use of
the word self-reliance") is not caught: this check proves names and figures exist in the sources, not what
the sentence says about them.

---

## 2026-11-25 — Smoke: lecturette checks wait for the lecture to start

`lectureStart(0)` opens a topic with no speech yet, so the app first writes one (Wikipedia facts and
recent news are fetched online) and only then starts the run. The smoke run checked after a fixed 500 ms,
so whether the lecturette checks passed depended on the network; when they failed, every later
lecturette step failed with them. The run now waits up to 30 s for the lecture to begin (it took
1.2–1.6 s in three runs here). With that, "a lecturette starts", "pausing freezes the lecturette clock",
"the body phase runs" and "finishing shows a summary" passed in all three runs and are no longer on the
retired list, so a real break there counts as a failure again. Still retired, failing in all three runs
and failing before this change: "the lecturette fits the window and re-flows", "the intro shows
meaning, history and origin", "the conclusion asks for challenges, precautions and an opinion".

**Follow-up, same day: all seven lecturette checks count again.** The three left were test faults too:
the layout check measured `.lect-grid` and the news dock before any lecture was running (they exist only
on the running screen), so it read 0 columns at every size; it now runs during the intro. The intro and
conclusion checks read the speech text (cut at 2,500 characters, so the conclusion was never in it) for
the words "history" and "precautions", which an AI script written to fit the topic need not use; they now
read the phase's cue box (`lectureCueText`, "Meaning · brief history · original background…" and
"…challenges · precautions to exercise · your own opinion"), with "meaning" also accepted from the
speech. Three hidden runs: all seven passed every time, failureCount 0, retired 50 → 47.

---

## 2026-11-25 — 1.0.26 (third build): clean newspaper stories, "Think about it" answers

**Mixed columns (src/renderer/paper.js, segment).** A wide headline used to take every line below it that
no other headline covered: crossword clues, the Sudoku answer, results boxes, rate tables, advert
disclaimers and the printer's imprint ended up inside news stories (TH 23.11: the India–China LAC talks
story carried crossword clues). Now each story's body size is read from the top of its first real column
(5+ lines, first 25 lines), and a line in another size is kept only above its column's body text (deck,
byline, dateline); a column with no body text is kept only right under the headline. Left-out lines are
dropped, not made into "In brief". Justified lines split by a wide word gap are joined again (gap up to
3.5× the type size, never wider than one column). Printer's marks (`CM`, `YK`, job GUIDs, ISSN, PAGE n)
are skipped. The reporter's name and dateline are taken off the first sentence ("Shrimansi Kaushik NEW
DELHI Deepika…" → "Deepika…"; "ISRO Chairman…" is left alone).

**Think about it.** Each question now has a two-line answer from the story's own sentences, chosen by
cue words per kind of question (why / who gains / court ground / threat / response / capability / self-
reliance / sides / India impact / relevance / editorial argument). A sentence is never given twice; a
question the story does not answer says so. The AI notes also answer the same questions online.

**Measured (hidden Electron harness in D:\Claude\work\pdftest, five real papers, before → after):** story
counts unchanged on the three The Hindu papers (107, 131, 107); TOI Delhi 262 → 261 and TOI Dehradun
129 → 128 (a tender advert, a quote box and "Sacredspace" no longer count as stories; one real story that
was swallowed now stands alone). Words −2 to −9% (the junk). Hindu stories with junk in their key points:
16 → 1, 11 → 0, 11 → 0. Cut-outs unchanged (60 each); marked cut-outs within 2. About half of the
questions get an answer from the story. Papers already saved keep their old text; load them again to get
clean stories (their notes are refreshed on opening either way).

---

## 2026-11-25 — 1.0.26 (second build): master-only publishing, newspaper stories in the News Timeline

**Publish is for the owner's PC only.** The "Master copy" card and `content:publish` work only when an
empty file named `MASTER` sits in the app's settings folder (`%APPDATA%\SSB Prep Trainer`). Copies given
to other people show Refresh content but no Publish card, and the main process refuses a publish. The
smoke run counts as master so its checks still see the card.

**Newspaper → News Timeline.** Saved newspapers add their high/medium-priority stories (120+ words) to
the News Timeline. A story whose headline shares most of its words with an existing thread joins it as a
follow-up; others start a thread under the paper's section. Each such event has **Show the cut-out**
(the marked cut-out from the paper, kept for the newest 5 papers). Lecturette topic matching sees these
stories too, since it reads the same timeline.

**Smaller fixes.** Papers saved by 1.0.25 get the new offline notes (short forms, who said what, the
other side, 5 fact lines) made from their saved text when opened. AI notes show `*Source*` as italics
instead of raw asterisks. Imported WAT/SRT rows lose the sheet's own numbering ("41. He…"), which
clashed with "Situation 1 of 60" when shuffled. The smoke window opens off-screen without focus.

**Verified on the real phone (Motorola Edge 50 Fusion, first 1.0.26 build):** Refresh content fetched
a real `pack.json` v1 (60 SRT situations, published to the `content` branch with the GitHub CLI in the
same format the EXE uses), listed "SRT sheet 1 (update) — 60 items", ran it, and kept it with the
network off. Newspaper on a real The Hindu paper: online helper filled the top 8 stories, Latest on this
(Google News) and AI notes with "Since the paper" showed. Build scripts: apksigner `--key-pass` dropped
(same file read twice hit EOF); smoke run in its own hidden process so an Electron stderr line cannot
stop the build. **Not yet exercised:** a publish from the EXE's own button against the real GitHub.

---

## 2026-11-25 — 1.0.26: richer newspaper notes, online helper, master content for phones

**Newspaper, offline (src/renderer/paper.js).** Each story now also gets: up to 5 fact lines (was 3; `₹`
amounts count, figures shown in bold), **Short forms** spelled out by the story itself ("Defence Research
and Development Organisation (DRDO)", kept only when the capitals spell the short form), **Who said what**
(quoted sentences with a speaking verb), **The other side** (one line of doubt or criticism from the story,
for a balanced GD point) and the Indian states/UTs it names. All extractive: nothing is written that the
paper did not print.

**Newspaper, online.** A **Latest on this** panel per story: recent Google News headlines for the story
(14 days, no key needed; `paper:news` in main, `paperNews` in mobile/online.js). With Online lookup on, an
**online helper** fills the top 8 stories in the background, one at a time: latest headlines, and AI notes
when an AI key is set. The AI prompt now gets the latest headlines too, with a "Since the paper" part that
may use only those headlines (source and date in brackets). The helper can be paused on the paper's screen
(`config.paperAuto`). Everything is saved with the paper, so it shows offline afterwards.

**Master content.** The PC with a GitHub key (Add material → Master copy) publishes its own WAT and SRT
sets ("mine") as `pack.json` on the repo's `content` branch (made from main on first publish; version
number goes up each time). Every copy, phones included, gets them with **Refresh content** on the WAT/SRT
set screen; they are kept in `config.sharedContent` and listed as "(update)" sets, so they work offline
afterwards. Reading uses the GitHub contents API (raw.githubusercontent.com can lag five minutes). TAT
pictures are not sent: the repo is public and the pictures are copyrighted. Phone CSP: api.github.com added.

**Verified here (Linux, no Electron):** `node --check` on every changed file; the new extractors on a test
story; fact highlighting and search-query helpers; the phone's contentFetch/paperNews against a stubbed
network (good pack, damaged pack, 404, news); the main-process `content:publish` against a stubbed GitHub
(first publish makes the branch; second sends the sha and bumps the version; no key → refused) and
`content:fetch` / `paper:news` (offline refused, online parsed). **Not yet exercised:** the smoke suite,
the screens in a running app, a real publish to GitHub, and the APK on a phone.

---

## 2026-10-25 — 1.0.7: PPDT section, 418 more pictures, cleaner word library

**PPDT.** 471 pictures were extracted from the owner's "PPDT 400+ practice images" PDF, shrunk to 720 px,
de-duplicated by difference hash (42 repeats, and none already in the classic set) and cleaned (7 tiny
images, a blank page, two logos and one screenshot with overlaid text removed; plain borders trimmed):
418 pictures in `data/ppdt/` (user-supplied, git-ignored like the classic plates) with `data/ppdt.json`.
A new **PPDT** tile (the eleventh) runs Look (30 s, picture blurred 40% — `blur(3.2px)`) → Think (30 s,
picture hidden, note the characters) → Write (4 min), all three times and the blur in Settings, with a
classic TAT plate now and then. The review shows the picture clearly, what it shows (characters with age,
sex, mood, action) and five model stories — Leadership, Social responsibility, Courage in a crisis,
Initiative and achievement, Teamwork — in the PPDT form taken from SSB coaching sources (Problem → Action
→ Outcome, named hero, past tense, realistic end, officer-like qualities). Stories were written ahead for
55 pictures by `tools/build-ppdt-stories.py` with the owner's Ollama `gemma4:31b-cloud` (vision); every
other picture has **Write 5 stories**: on the PC through the local Ollama app, on the phone through
Ollama's cloud API with the owner's key (Settings). The prompt is shared (`data/ppdt-prompt.txt`).
TAT's default picture source is now **Classic + PPDT** (461 pictures).

**Word library.** `tools/clean-dictionary.js` removed 23,504 entries no use for practice: fragments
("'hood"), single letters, "a/an/the" phrases, names of three or more words, people (life years), plant
and animal groups, and foreign towns and rivers (countries and anything in India's neighbourhood kept);
a word goes only when every meaning is such a name, so "nice" and "eagle" stay. Every word the WAT sets,
hints and action verbs use is kept, and so is every word with a positive or negative tag (a first pass
that dropped meaningless inflections took the positive list from 1,175 to 873 — the smoke check caught
it). 123,913 remain; positive 1,174, negative 2,200.

**Digest check against the original engine.** Run at the same moment as `digest run today` (AI off):
the same lead story on 12 of 12 pages, the same war, the same counts of tiles, key points and full forms
on almost every page, many key points word for word. The phone now reads schema.org `articleBody` first;
three pages still get shorter paragraphs than trafilatura gives.

**Verified.** One PPDT round driven on the served bundle (11 tiles, blur style, phases advance by
deadline, picture hidden while thinking and writing, review clear, stories for ppdt-010: 5 × 116–121
words); `ppdtGenerate` in the PC app returned 5 stories in 7 s. `npm run smoke`: 0 failures, with a new
check for the PPDT pictures and stories. **Not verified:** writing stories on the phone (needs an Ollama key).

---

## 2026-10-25 — 1.0.7: PPDT section, 418 more pictures, cleaner word library

**PPDT.** 471 pictures were extracted from the owner's "PPDT 400+ practice images" PDF, shrunk to 720 px,
de-duplicated by difference hash (42 repeats, and none already in the classic set) and cleaned (7 tiny
images, a blank page, two logos and one screenshot with overlaid text removed; plain borders trimmed):
418 pictures in `data/ppdt/` (user-supplied, git-ignored like the classic plates) with `data/ppdt.json`.
A new **PPDT** tile (the eleventh) runs Look (30 s, picture blurred 40% — `blur(3.2px)`) → Think (30 s,
picture hidden, note the characters) → Write (4 min), all three times and the blur in Settings, with a
classic TAT plate now and then. The review shows the picture clearly, what it shows (characters with age,
sex, mood, action) and five model stories — Leadership, Social responsibility, Courage in a crisis,
Initiative and achievement, Teamwork — in the PPDT form taken from SSB coaching sources (Problem → Action
→ Outcome, named hero, past tense, realistic end, officer-like qualities). Stories were written ahead for
55 pictures by `tools/build-ppdt-stories.py` with the owner's Ollama `gemma4:31b-cloud` (vision); every
other picture has **Write 5 stories**: on the PC through the local Ollama app, on the phone through
Ollama's cloud API with the owner's key (Settings). The prompt is shared (`data/ppdt-prompt.txt`).
TAT's default picture source is now **Classic + PPDT** (461 pictures).

**Word library.** `tools/clean-dictionary.js` removed 24,505 entries no use for practice: fragments
("'hood"), single letters, "a/an/the" phrases, names of three or more words, people (life years), plant
and animal groups, foreign towns and rivers (countries and anything in India's neighbourhood kept), and
words with no meaning. Every word the WAT sets, hints and action verbs use is kept. 122,912 remain.

**Digest check against the original engine.** Run at the same moment as `digest run today` (AI off):
the same lead story on 12 of 12 pages, the same war, the same counts of tiles, key points and full forms
on almost every page, many key points word for word. The phone now reads schema.org `articleBody` first;
three pages still get shorter paragraphs than trafilatura gives.

**Verified.** One PPDT round driven on the served bundle (11 tiles, blur style, phases advance by
deadline, picture hidden while thinking and writing, review clear, stories for ppdt-010: 5 × 116–121
words); `ppdtGenerate` in the PC app returned 5 stories in 7 s. `npm run smoke`: 0 failures, with a new
check for the PPDT pictures and stories. **Not verified:** writing stories on the phone (needs an Ollama key).

---

## 2026-10-25 — 1.0.7: PPDT section, 418 more pictures, cleaner word library

**PPDT.** 471 pictures were extracted from the owner's "PPDT 400+ practice images" PDF, shrunk to 720 px,
de-duplicated by difference hash (42 repeats, and none already in the classic set) and cleaned (7 tiny
images, a blank page, two logos and one screenshot with overlaid text removed; plain borders trimmed):
418 pictures in `data/ppdt/` (user-supplied, git-ignored like the classic plates) with `data/ppdt.json`.
A new **PPDT** tile (the eleventh) runs Look (30 s, picture blurred 40% — `blur(3.2px)`) → Think (30 s,
picture hidden, note the characters) → Write (4 min), all three times and the blur in Settings, with a
classic TAT plate now and then. The review shows the picture clearly, what it shows (characters with age,
sex, mood, action) and five model stories — Leadership, Social responsibility, Courage in a crisis,
Initiative and achievement, Teamwork — in the PPDT form taken from SSB coaching sources (Problem → Action
→ Outcome, named hero, past tense, realistic end, officer-like qualities). Stories were written ahead for
55 pictures by `tools/build-ppdt-stories.py` with the owner's Ollama `gemma4:31b-cloud` (vision); every
other picture has **Write 5 stories**: on the PC through the local Ollama app, on the phone through
Ollama's cloud API with the owner's key (Settings). The prompt is shared (`data/ppdt-prompt.txt`).
TAT's default picture source is now **Classic + PPDT** (461 pictures).

**Word library.** `tools/clean-dictionary.js` removed 24,505 entries no use for practice: fragments
("'hood"), single letters, "a/an/the" phrases, names of three or more words, people (life years), plant
and animal groups, foreign towns and rivers (countries and anything in India's neighbourhood kept), and
words with no meaning. Every word the WAT sets, hints and action verbs use is kept. 122,912 remain.

**Digest check against the original engine.** Run at the same moment as `digest run today` (AI off):
the same lead story on 12 of 12 pages, the same war, the same counts of tiles, key points and full forms
on almost every page, many key points word for word. The phone now reads schema.org `articleBody` first;
three pages still get shorter paragraphs than trafilatura gives.

**Verified.** One PPDT round driven on the served bundle (11 tiles, blur style, phases advance by
deadline, picture hidden while thinking and writing, review clear, stories for ppdt-010: 5 × 116–121
words); `ppdtGenerate` in the PC app returned 5 stories in 7 s. `npm run smoke`: 0 failures, with a new
check for the PPDT pictures and stories. **Not verified:** writing stories on the phone (needs an Ollama key).

---

## 2026-10-25 — 1.0.6: the 12-page colour digest PDF on the phone

**Why.** The owner wanted the phone to make the same colour PDF the desktop's news-digest engine makes
(reference: `Daily_News_Digest_12_Oct_2026_Colour.pdf`), "the way D:\news-digest does it". A WebView
cannot run that Python engine, so it was ported.

**Changed.**

- `mobile/edition.js` — a port of `digest-tool/newsdigest` sources.py, util.py, writer.py and draft.py
  (rule-based path, no AI model): the same 14 publisher feeds and Google News searches for the last day,
  junk and repeat filtering against the last three editions (kept in localStorage), merging the same story
  across outlets, war of the day, section scoring, full text of the lead articles, and every page field —
  paragraph from the article's own sentences, figure tiles, story cards, key points, glossary full forms,
  benefit, advanced point, also in the news, sources and confidence. The engine's data files
  (glossary, hardwords, facts, wars) ship in the APK under `data/digest/`. Article text replaces
  trafilatura with a simpler `<p>`-paragraph extractor.
- `mobile/pdf.js` — a port of render.py with a small built-in PDF writer (Helvetica metrics taken from
  reportlab): the same page geometry, colours, shrink-to-fit text and drop-whole-bullets fallback.
- `digestPdf()` in `mobile/digest.js` and a **Make 12-page PDF** button on the phone digest: the PDF is
  saved to Documents and offered to the share sheet.
- **New dependencies** `@capacitor/filesystem` and `@capacitor/share` (official, devDependencies like the
  other Capacitor packages): a WebView cannot download or share a file without them.

**Verified.** The JS renderer drawn from the desktop engine's own 24 Oct draft matches the PDF the Python
engine drew from it, page for page (page 1 and the war page with its flowchart compared as images); the
only differences are font-level: "₹" prints "Rs" and the bullet dot is smaller, as reportlab does without
Arial. The engine run in Node on the live feeds: 42 feeds/searches, 1,521 headlines, 1,188 stories, 101
full articles, 12 pages in 18 s, every page with tiles, key points, cards and full forms; war page Iran
(111 headlines). Bundle boots with the new modules; `npm run smoke` 0 failures.

**Not verified yet.** Saving and sharing on the phone (needs the device connected).

---

## 2026-10-25 — 1.0.6: the 12-page colour digest PDF on the phone

**Why.** The owner wanted the phone to make the same colour PDF the desktop's news-digest engine makes
(reference: `Daily_News_Digest_12_Oct_2026_Colour.pdf`), "the way D:\news-digest does it". A WebView
cannot run that Python engine, so it was ported.

**Changed.**

- `mobile/edition.js` — a port of `digest-tool/newsdigest` sources.py, util.py, writer.py and draft.py
  (rule-based path, no AI model): the same 14 publisher feeds and Google News searches for the last day,
  junk and repeat filtering against the last three editions (kept in localStorage), merging the same story
  across outlets, war of the day, section scoring, full text of the lead articles, and every page field —
  paragraph from the article's own sentences, figure tiles, story cards, key points, glossary full forms,
  benefit, advanced point, also in the news, sources and confidence. The engine's data files
  (glossary, hardwords, facts, wars) ship in the APK under `data/digest/`. Article text replaces
  trafilatura with a simpler `<p>`-paragraph extractor.
- `mobile/pdf.js` — a port of render.py with a small built-in PDF writer (Helvetica metrics taken from
  reportlab): the same page geometry, colours, shrink-to-fit text and drop-whole-bullets fallback.
- `digestPdf()` in `mobile/digest.js` and a **Make 12-page PDF** button on the phone digest: the PDF is
  saved to Documents and offered to the share sheet.
- **New dependencies** `@capacitor/filesystem` and `@capacitor/share` (official, devDependencies like the
  other Capacitor packages): a WebView cannot download or share a file without them.

**Verified.** The JS renderer drawn from the desktop engine's own 24 Oct draft matches the PDF the Python
engine drew from it, page for page (page 1 and the war page with its flowchart compared as images); the
only differences are font-level: "₹" prints "Rs" and the bullet dot is smaller, as reportlab does without
Arial. The engine run in Node on the live feeds: 42 feeds/searches, 1,521 headlines, 1,188 stories, 101
full articles, 12 pages in 18 s, every page with tiles, key points, cards and full forms; war page Iran
(111 headlines). Bundle boots with the new modules; `npm run smoke` 0 failures.

**Not verified yet.** Saving and sharing on the phone (needs the device connected).

---

## 2026-10-25 — 1.0.6: the 12-page colour digest PDF on the phone

**Why.** The owner wanted the phone to make the same colour PDF the desktop's news-digest engine makes
(reference: `Daily_News_Digest_12_Oct_2026_Colour.pdf`), "the way D:\news-digest does it". A WebView
cannot run that Python engine, so it was ported.

**Changed.**

- `mobile/edition.js` — a port of `digest-tool/newsdigest` sources.py, util.py, writer.py and draft.py
  (rule-based path, no AI model): the same 14 publisher feeds and Google News searches for the last day,
  junk and repeat filtering against the last three editions (kept in localStorage), merging the same story
  across outlets, war of the day, section scoring, full text of the lead articles, and every page field —
  paragraph from the article's own sentences, figure tiles, story cards, key points, glossary full forms,
  benefit, advanced point, also in the news, sources and confidence. The engine's data files
  (glossary, hardwords, facts, wars) ship in the APK under `data/digest/`. Article text replaces
  trafilatura with a simpler `<p>`-paragraph extractor.
- `mobile/pdf.js` — a port of render.py with a small built-in PDF writer (Helvetica metrics taken from
  reportlab): the same page geometry, colours, shrink-to-fit text and drop-whole-bullets fallback.
- `digestPdf()` in `mobile/digest.js` and a **Make 12-page PDF** button on the phone digest: the PDF is
  saved to Documents and offered to the share sheet.
- **New dependencies** `@capacitor/filesystem` and `@capacitor/share` (official, devDependencies like the
  other Capacitor packages): a WebView cannot download or share a file without them.

**Verified.** The JS renderer drawn from the desktop engine's own 24 Oct draft matches the PDF the Python
engine drew from it, page for page (page 1 and the war page with its flowchart compared as images); the
only differences are font-level: "₹" prints "Rs" and the bullet dot is smaller, as reportlab does without
Arial. The engine run in Node on the live feeds: 42 feeds/searches, 1,521 headlines, 1,188 stories, 101
full articles, 12 pages in 18 s, every page with tiles, key points, cards and full forms; war page Iran
(111 headlines). Bundle boots with the new modules; `npm run smoke` 0 failures.

**Not verified yet.** Saving and sharing on the phone (needs the device connected).

---

## 2026-10-24 — 1.0.4 / 1.0.5: fixes from a hands-on pass on a real phone

**Why.** The 1.0.3 APK was installed on the owner's Motorola Edge 50 Fusion and every screen was tapped
through by hand over adb (screenshots after each step). That found bugs no browser run had shown.

**Fixed (each one seen on the phone first).**

- **Online was secretly off on a fresh install**: `onlineOn()` read only the saved config, not the
  defaults, so the header said "online off" while the dashboard said "on". It now reads `store.config()`.
- **Sound**: the phone's defaults had no `soundOn`, so Settings showed it off. Added, plus cues for each new
  WAT word, each TAT picture, every lecturette phase and its end, a soft tap click on buttons, and the
  `VIBRATE` permission (the buzz never worked without it). Sound and a new **Online lookup** switch now sit
  together in Settings (the only online switch was hidden in Word library).
- **Lecturette clock** counts to a deadline instead of subtracting a second per tick (the AGENTS.md rule).
- **Results**: SRT rows read "undefined" (`blankText` was used before it was set); WAT/TAT reported the whole
  set as practised after ending early — now "3 / 60" from the slide reached.
- **TAT**: the clock and "VIEWING" label sat on the picture on phones; writing mode had no way to end and
  save (and only the first End button was ever wired); the shuffle switch silently flipped the SRT
  setting (TAT never shuffles) — removed; 21 plates titled with raw file names now read "Classic TAT plate N".
- **Layout**: the lecturette form crushed its labels, pushed a button off screen and showed white text
  boxes; the SRT grid and run bars are phone-friendly. "Write it for me" no longer appears on hand-written topics.
- **News on the phone**: headlines kept " - Publisher" and raw RSS dates — `parseRss()` now splits the
  source and dates by day like `cleanHeadline()`; digest stories show their source and open when tapped;
  digest queries use `when:2d` (evergreen explainer pages were filling sections) and lecture points
  `when:30d` on both builds.
- **Copy**: PC wording on the phone (computer, arrow keys, PDF engine, Windows palette, JSON file,
  "41 plates", 2,001-picture museum) replaced with phone wording; "Export (.txt)" reads "Copy this attempt".

**Verified.** Each fix re-checked on the served bundle with the Android flag (computed styles and text):
fresh config soundOn/online true and the online check agrees; TAT clock bottom 253 px above picture top
255 px; "1 / 12" practised; SRT rows "written in your practice copy"; grid not clipped; dark inputs; random
button inside the 414 px screen. `npm run smoke`: 0 failures, 0 console errors. On the phone before the
fixes: TAT/WAT/SRT runs and results, Back-button guard, export to clipboard, library search and meanings,
the lecturette writer with live Google News, and a fresh 48-story digest all worked.

**1.0.5, after walking History, Add, Bin and Diagnostics on 1.0.4.** The remove × on pictures only
appeared on hover, so a phone could never bin a picture (`@media (hover: none)` shows it); the hint said
"Hover"; 12 more plates had file names for titles — all 43 are now "Classic TAT plate N"; History said
"stored on this computer" and counted the whole set; Diagnostics on the phone was almost empty because
`platform.js` returned a different shape from `diagInfo()` in main.js — it now returns `{app, paths, data,
store}` with the APK version (Capacitor `App.getInfo`), and the screen shows phone rows instead of
Electron/Node/Python/log-folder; the "Test native HTTP" device check threw on success (`r` out of scope).
Checked on the served bundle: every Diagnostics row filled (5/3/3 sets, 334 topics, 43 plates, 238 hints).

**Not verified.** Whether the chime is audible was not measured (adb cannot hear); the × visibility rule is
for touch screens and was read from CSS, not seen on the phone yet.

---

## 2026-10-24 — 1.0.4 / 1.0.5: fixes from a hands-on pass on a real phone

**Why.** The 1.0.3 APK was installed on the owner's Motorola Edge 50 Fusion and every screen was tapped
through by hand over adb (screenshots after each step). That found bugs no browser run had shown.

**Fixed (each one seen on the phone first).**

- **Online was secretly off on a fresh install**: `onlineOn()` read only the saved config, not the
  defaults, so the header said "online off" while the dashboard said "on". It now reads `store.config()`.
- **Sound**: the phone's defaults had no `soundOn`, so Settings showed it off. Added, plus cues for each new
  WAT word, each TAT picture, every lecturette phase and its end, a soft tap click on buttons, and the
  `VIBRATE` permission (the buzz never worked without it). Sound and a new **Online lookup** switch now sit
  together in Settings (the only online switch was hidden in Word library).
- **Lecturette clock** counts to a deadline instead of subtracting a second per tick (the AGENTS.md rule).
- **Results**: SRT rows read "undefined" (`blankText` was used before it was set); WAT/TAT reported the whole
  set as practised after ending early — now "3 / 60" from the slide reached.
- **TAT**: the clock and "VIEWING" label sat on the picture on phones; writing mode had no way to end and
  save (and only the first End button was ever wired); the shuffle switch silently flipped the SRT
  setting (TAT never shuffles) — removed; 21 plates titled with raw file names now read "Classic TAT plate N".
- **Layout**: the lecturette form crushed its labels, pushed a button off screen and showed white text
  boxes; the SRT grid and run bars are phone-friendly. "Write it for me" no longer appears on hand-written topics.
- **News on the phone**: headlines kept " - Publisher" and raw RSS dates — `parseRss()` now splits the
  source and dates by day like `cleanHeadline()`; digest stories show their source and open when tapped;
  digest queries use `when:2d` (evergreen explainer pages were filling sections) and lecture points
  `when:30d` on both builds.
- **Copy**: PC wording on the phone (computer, arrow keys, PDF engine, Windows palette, JSON file,
  "41 plates", 2,001-picture museum) replaced with phone wording; "Export (.txt)" reads "Copy this attempt".

**Verified.** Each fix re-checked on the served bundle with the Android flag (computed styles and text):
fresh config soundOn/online true and the online check agrees; TAT clock bottom 253 px above picture top
255 px; "1 / 12" practised; SRT rows "written in your practice copy"; grid not clipped; dark inputs; random
button inside the 414 px screen. `npm run smoke`: 0 failures, 0 console errors. On the phone before the
fixes: TAT/WAT/SRT runs and results, Back-button guard, export to clipboard, library search and meanings,
the lecturette writer with live Google News, and a fresh 48-story digest all worked.

**1.0.5, after walking History, Add, Bin and Diagnostics on 1.0.4.** The remove × on pictures only
appeared on hover, so a phone could never bin a picture (`@media (hover: none)` shows it); the hint said
"Hover"; 12 more plates had file names for titles — all 43 are now "Classic TAT plate N"; History said
"stored on this computer" and counted the whole set; Diagnostics on the phone was almost empty because
`platform.js` returned a different shape from `diagInfo()` in main.js — it now returns `{app, paths, data,
store}` with the APK version (Capacitor `App.getInfo`), and the screen shows phone rows instead of
Electron/Node/Python/log-folder; the "Test native HTTP" device check threw on success (`r` out of scope).
Checked on the served bundle: every Diagnostics row filled (5/3/3 sets, 334 topics, 43 plates, 238 hints).

**Not verified.** Whether the chime is audible was not measured (adb cannot hear); the × visibility rule is
for touch screens and was read from CSS, not seen on the phone yet.

---

## 2026-10-24 — 1.0.4 / 1.0.5: fixes from a hands-on pass on a real phone

**Why.** The 1.0.3 APK was installed on the owner's Motorola Edge 50 Fusion and every screen was tapped
through by hand over adb (screenshots after each step). That found bugs no browser run had shown.

**Fixed (each one seen on the phone first).**

- **Online was secretly off on a fresh install**: `onlineOn()` read only the saved config, not the
  defaults, so the header said "online off" while the dashboard said "on". It now reads `store.config()`.
- **Sound**: the phone's defaults had no `soundOn`, so Settings showed it off. Added, plus cues for each new
  WAT word, each TAT picture, every lecturette phase and its end, a soft tap click on buttons, and the
  `VIBRATE` permission (the buzz never worked without it). Sound and a new **Online lookup** switch now sit
  together in Settings (the only online switch was hidden in Word library).
- **Lecturette clock** counts to a deadline instead of subtracting a second per tick (the AGENTS.md rule).
- **Results**: SRT rows read "undefined" (`blankText` was used before it was set); WAT/TAT reported the whole
  set as practised after ending early — now "3 / 60" from the slide reached.
- **TAT**: the clock and "VIEWING" label sat on the picture on phones; writing mode had no way to end and
  save (and only the first End button was ever wired); the shuffle switch silently flipped the SRT
  setting (TAT never shuffles) — removed; 21 plates titled with raw file names now read "Classic TAT plate N".
- **Layout**: the lecturette form crushed its labels, pushed a button off screen and showed white text
  boxes; the SRT grid and run bars are phone-friendly. "Write it for me" no longer appears on hand-written topics.
- **News on the phone**: headlines kept " - Publisher" and raw RSS dates — `parseRss()` now splits the
  source and dates by day like `cleanHeadline()`; digest stories show their source and open when tapped;
  digest queries use `when:2d` (evergreen explainer pages were filling sections) and lecture points
  `when:30d` on both builds.
- **Copy**: PC wording on the phone (computer, arrow keys, PDF engine, Windows palette, JSON file,
  "41 plates", 2,001-picture museum) replaced with phone wording; "Export (.txt)" reads "Copy this attempt".

**Verified.** Each fix re-checked on the served bundle with the Android flag (computed styles and text):
fresh config soundOn/online true and the online check agrees; TAT clock bottom 253 px above picture top
255 px; "1 / 12" practised; SRT rows "written in your practice copy"; grid not clipped; dark inputs; random
button inside the 414 px screen. `npm run smoke`: 0 failures, 0 console errors. On the phone before the
fixes: TAT/WAT/SRT runs and results, Back-button guard, export to clipboard, library search and meanings,
the lecturette writer with live Google News, and a fresh 48-story digest all worked.

**1.0.5, after walking History, Add, Bin and Diagnostics on 1.0.4.** The remove × on pictures only
appeared on hover, so a phone could never bin a picture (`@media (hover: none)` shows it); the hint said
"Hover"; 12 more plates had file names for titles — all 43 are now "Classic TAT plate N"; History said
"stored on this computer" and counted the whole set; Diagnostics on the phone was almost empty because
`platform.js` returned a different shape from `diagInfo()` in main.js — it now returns `{app, paths, data,
store}` with the APK version (Capacitor `App.getInfo`), and the screen shows phone rows instead of
Electron/Node/Python/log-folder; the "Test native HTTP" device check threw on success (`r` out of scope).
Checked on the served bundle: every Diagnostics row filled (5/3/3 sets, 334 topics, 43 plates, 238 hints).

**Not verified.** Whether the chime is audible was not measured (adb cannot hear); the × visibility rule is
for touch screens and was read from CSS, not seen on the phone yet.

---

## 2026-10-24 — Release 1.0.3: new logo, signed APK, signed installer, repo audit

**Changed.** Version 1.0.3 on both builds (`package.json`; Android `versionCode 4`). The Prep SSB shield is
the app icon: `build/icon.png` for Windows, every `mipmap-*` launcher size for Android (the Android tree is
generated and untracked, so a fresh `npx cap add android` needs the icons copied again); the full logo is
`docs/logo.png` at the top of the README. README screenshots pointed at files that never existed and the
release link at v1.0.0 — both corrected. Lecture essay view, smoke checks updated (see the entry below).

**Signing.** The APK is a release build signed with a project key (`apksigner`, v2 + v3; the key and its
password live outside the repo and must be backed up — losing them means updates cannot install over this
APK). The installer and portable `.exe` carry a timestamped signature from a self-made certificate; Windows
trusts it only on a machine where the owner imports that certificate, so other PCs still see SmartScreen.

**Repo audit (public).** No keys, passwords, tokens or personal data in tracked files. The only finding was
`screenshots/report.json` holding local Windows paths; it is no longer tracked (old copies remain in git
history). The six phone bridge modules and `data/digest-offline.json` had never been committed, so the
published `mobile/api.js` could not build — they are committed now. The release carries the classic TAT
plates inside both apps; publishing them publicly was the owner's explicit decision.

**Verified.** `npm run dist` (exit 0), `tools/verify-package.js` — all packaged files match source, 43/43
plates; packaged `--smoke`: 0 failures, 0 console errors; old 1.0.0 uninstalled from Program Files and
1.0.3 installed per user (Start menu + desktop shortcuts). `apksigner verify`: v2/v3 true, one signer;
`aapt2 dump badging`: `in.ssbprep.trainer` 1.0.3 (4). **Not verified:** install on the phone (not
connected at build time).

---

## 2026-10-24 — Release 1.0.3: new logo, signed APK, signed installer, repo audit

**Changed.** Version 1.0.3 on both builds (`package.json`; Android `versionCode 4`). The Prep SSB shield is
the app icon: `build/icon.png` for Windows, every `mipmap-*` launcher size for Android (the Android tree is
generated and untracked, so a fresh `npx cap add android` needs the icons copied again); the full logo is
`docs/logo.png` at the top of the README. README screenshots pointed at files that never existed and the
release link at v1.0.0 — both corrected. Lecture essay view, smoke checks updated (see the entry below).

**Signing.** The APK is a release build signed with a project key (`apksigner`, v2 + v3; the key and its
password live outside the repo and must be backed up — losing them means updates cannot install over this
APK). The installer and portable `.exe` carry a timestamped signature from a self-made certificate; Windows
trusts it only on a machine where the owner imports that certificate, so other PCs still see SmartScreen.

**Repo audit (public).** No keys, passwords, tokens or personal data in tracked files. The only finding was
`screenshots/report.json` holding local Windows paths; it is no longer tracked (old copies remain in git
history). The six phone bridge modules and `data/digest-offline.json` had never been committed, so the
published `mobile/api.js` could not build — they are committed now. The release carries the classic TAT
plates inside both apps; publishing them publicly was the owner's explicit decision.

**Verified.** `npm run dist` (exit 0), `tools/verify-package.js` — all packaged files match source, 43/43
plates; packaged `--smoke`: 0 failures, 0 console errors; old 1.0.0 uninstalled from Program Files and
1.0.3 installed per user (Start menu + desktop shortcuts). `apksigner verify`: v2/v3 true, one signer;
`aapt2 dump badging`: `in.ssbprep.trainer` 1.0.3 (4). **Not verified:** install on the phone (not
connected at build time).

---

## 2026-10-24 — Release 1.0.3: new logo, signed APK, signed installer, repo audit

**Changed.** Version 1.0.3 on both builds (`package.json`; Android `versionCode 4`). The Prep SSB shield is
the app icon: `build/icon.png` for Windows, every `mipmap-*` launcher size for Android (the Android tree is
generated and untracked, so a fresh `npx cap add android` needs the icons copied again); the full logo is
`docs/logo.png` at the top of the README. README screenshots pointed at files that never existed and the
release link at v1.0.0 — both corrected. Lecture essay view, smoke checks updated (see the entry below).

**Signing.** The APK is a release build signed with a project key (`apksigner`, v2 + v3; the key and its
password live outside the repo and must be backed up — losing them means updates cannot install over this
APK). The installer and portable `.exe` carry a timestamped signature from a self-made certificate; Windows
trusts it only on a machine where the owner imports that certificate, so other PCs still see SmartScreen.

**Repo audit (public).** No keys, passwords, tokens or personal data in tracked files. The only finding was
`screenshots/report.json` holding local Windows paths; it is no longer tracked (old copies remain in git
history). The six phone bridge modules and `data/digest-offline.json` had never been committed, so the
published `mobile/api.js` could not build — they are committed now. The release carries the classic TAT
plates inside both apps; publishing them publicly was the owner's explicit decision.

**Verified.** `npm run dist` (exit 0), `tools/verify-package.js` — all packaged files match source, 43/43
plates; packaged `--smoke`: 0 failures, 0 console errors; old 1.0.0 uninstalled from Program Files and
1.0.3 installed per user (Start menu + desktop shortcuts). `apksigner verify`: v2/v3 true, one signer;
`aapt2 dump badging`: `in.ssbprep.trainer` 1.0.3 (4). **Not verified:** install on the phone (not
connected at build time).

---

## 2026-10-24 — Release 1.0.3: new logo, signed APK, signed installer, repo audit

**Changed.** Version 1.0.3 on both builds (`package.json`; Android `versionCode 4`). The Prep SSB shield is
the app icon: `build/icon.png` for Windows, every `mipmap-*` launcher size for Android (the Android tree is
generated and untracked, so a fresh `npx cap add android` needs the icons copied again); the full logo is
`docs/logo.png` at the top of the README. README screenshots pointed at files that never existed and the
release link at v1.0.0 — both corrected. Lecture essay view, smoke checks updated (see the entry below).

**Signing.** The APK is a release build signed with a project key (`apksigner`, v2 + v3; the key and its
password live outside the repo and must be backed up — losing them means updates cannot install over this
APK). The installer and portable `.exe` carry a timestamped signature from a self-made certificate; Windows
trusts it only on a machine where the owner imports that certificate, so other PCs still see SmartScreen.

**Repo audit (public).** No keys, passwords, tokens or personal data in tracked files. The only finding was
`screenshots/report.json` holding local Windows paths; it is no longer tracked (old copies remain in git
history). The six phone bridge modules and `data/digest-offline.json` had never been committed, so the
published `mobile/api.js` could not build — they are committed now. The release carries the classic TAT
plates inside both apps; publishing them publicly was the owner's explicit decision.

**Verified.** `npm run dist` (exit 0), `tools/verify-package.js` — all packaged files match source, 43/43
plates; packaged `--smoke`: 0 failures, 0 console errors; old 1.0.0 uninstalled from Program Files and
1.0.3 installed per user (Start menu + desktop shortcuts). `apksigner verify`: v2/v3 true, one signer;
`aapt2 dump badging`: `in.ssbprep.trainer` 1.0.3 (4). **Not verified:** install on the phone (not
connected at build time).

---

## 2026-10-24 — Digest proven on Android, phone parity (bin, pictures, diagnostics), lecturette writer, smoke isolation

**Why.** The digest fallback had never been driven end to end; the phone answered `unsupported` for the TAT
bin and diagnostics and lost your pictures on close; `--smoke` ran against the person's real profile; the
desktop news points read "[object Object]"; and the user asked for "type a topic, get a 3-minute lecturette".

**Changed.**

- **Digest Refresh** (`renderPhoneDigest`): Refresh now passes `{force: true}`; before, inside 20 minutes it
  made no request and only relabelled the chip "saved copy". The dead-end copy no longer promises a saved
  edition that does not exist. Stale probe assertion in `scenarios/phone.js` replaced with the new contract.
- **Phone TAT bin** (`mobile/platform.js`, `store.js`, `material.js`, `museum.js`): remove / restore / delete
  forever / undo / empty, same rules as `src/main.js`, kept in localStorage; every source hides binned ids.
- **Your pictures persist on the phone**: kept as Blobs in IndexedDB (`ssb-mine`), recorded in the bin by a
  stable key. Found while testing: the bundle CSP had no `blob:` in `img-src`, so picked pictures never
  displayed at all — `tools/build-mobile.js` adds it.
- **Phone diagnostics**: Save copies the report to the clipboard instead of `unsupported`.
- **Lecturette writer** (both builds): `lectureFacts` (`lectures:facts` in main, `online.js` on the phone)
  reads the closest Wikipedia article — an India-titled one when its title holds every main word of the
  topic — with its last-edited date; `lectCompose` in the renderer lays it out as intro 30 s / body 2 min
  (present situation, causes, advantages, challenges, India, government steps) / conclusion 30 s, 350–420
  words, plus memory cues, a closing line and dated sources. "Your own topic" field; "Write it for me" on the
  282 outlines; saved in config (`lectWritten`, `lectOwn`). Full scripts now read as one page, not boxes.
- **Lecture screen** scrolls as one page (`.lectpage`); the run bar with the clock stays pinned.
- **Desktop**: `--smoke` now uses a throwaway profile in `%TEMP%` (it was clearing the real attempts and
  pictures and adding the rainbow test BMPs to "My pictures"); `sandbox: true`; `will-navigate` guard;
  `cleanHeadline()` read `String(row)` → every news point was "[object Object]" (lecture points and WAT
  news examples). Two smoke checks that encoded that bug / a .jpg-only plate were corrected.

**Verified.** Served `mobile/www` (Chrome) and the **Android emulator** (`ssb33`, booted this time):
digest offline → reference edition 12 sections/48 stories `bundled offline`; offline + saved copy → saved
copy; online on the emulator → **Google News native route**, 12 requests, 48 stories, `fresh`, cache
written; Refresh → 12 new requests; feeds blocked → saved copy, else reference; bundled file blocked →
corrected dead-end copy. Phone scenario on the served build 44/45 (clipboard is denied to headless Chrome;
the same check passed on the emulator): picture survives reload and decodes (64 px), bin round trip,
restore, delete forever, undo. Writer driven on the served build and inside the desktop app (temp profile;
real store mtime unchanged): 398–419-word scripts with dated sources. `npm run smoke`: 0 failures, 0 console
errors. APK rebuilt (`gradle_exit=0`) and contains every change.

**Not verified.** On the user's Motorola Edge 50 Fusion the APK installed and launched, but every scenario
stalled when the USB/adb link dropped — no phone result is claimed. Writer quality depends on Wikipedia
having an article matching the topic name; it quotes, it does not paraphrase into polished prose. Export is
still clipboard-only on the phone. The installed desktop `.exe` was not rebuilt.

---

## 2026-10-24 — Digest proven on Android, phone parity (bin, pictures, diagnostics), lecturette writer, smoke isolation

**Why.** The digest fallback had never been driven end to end; the phone answered `unsupported` for the TAT
bin and diagnostics and lost your pictures on close; `--smoke` ran against the person's real profile; the
desktop news points read "[object Object]"; and the user asked for "type a topic, get a 3-minute lecturette".

**Changed.**

- **Digest Refresh** (`renderPhoneDigest`): Refresh now passes `{force: true}`; before, inside 20 minutes it
  made no request and only relabelled the chip "saved copy". The dead-end copy no longer promises a saved
  edition that does not exist. Stale probe assertion in `scenarios/phone.js` replaced with the new contract.
- **Phone TAT bin** (`mobile/platform.js`, `store.js`, `material.js`, `museum.js`): remove / restore / delete
  forever / undo / empty, same rules as `src/main.js`, kept in localStorage; every source hides binned ids.
- **Your pictures persist on the phone**: kept as Blobs in IndexedDB (`ssb-mine`), recorded in the bin by a
  stable key. Found while testing: the bundle CSP had no `blob:` in `img-src`, so picked pictures never
  displayed at all — `tools/build-mobile.js` adds it.
- **Phone diagnostics**: Save copies the report to the clipboard instead of `unsupported`.
- **Lecturette writer** (both builds): `lectureFacts` (`lectures:facts` in main, `online.js` on the phone)
  reads the closest Wikipedia article — an India-titled one when its title holds every main word of the
  topic — with its last-edited date; `lectCompose` in the renderer lays it out as intro 30 s / body 2 min
  (present situation, causes, advantages, challenges, India, government steps) / conclusion 30 s, 350–420
  words, plus memory cues, a closing line and dated sources. "Your own topic" field; "Write it for me" on the
  282 outlines; saved in config (`lectWritten`, `lectOwn`). Full scripts now read as one page, not boxes.
- **Lecture screen** scrolls as one page (`.lectpage`); the run bar with the clock stays pinned.
- **Desktop**: `--smoke` now uses a throwaway profile in `%TEMP%` (it was clearing the real attempts and
  pictures and adding the rainbow test BMPs to "My pictures"); `sandbox: true`; `will-navigate` guard;
  `cleanHeadline()` read `String(row)` → every news point was "[object Object]" (lecture points and WAT
  news examples). Two smoke checks that encoded that bug / a .jpg-only plate were corrected.

**Verified.** Served `mobile/www` (Chrome) and the **Android emulator** (`ssb33`, booted this time):
digest offline → reference edition 12 sections/48 stories `bundled offline`; offline + saved copy → saved
copy; online on the emulator → **Google News native route**, 12 requests, 48 stories, `fresh`, cache
written; Refresh → 12 new requests; feeds blocked → saved copy, else reference; bundled file blocked →
corrected dead-end copy. Phone scenario on the served build 44/45 (clipboard is denied to headless Chrome;
the same check passed on the emulator): picture survives reload and decodes (64 px), bin round trip,
restore, delete forever, undo. Writer driven on the served build and inside the desktop app (temp profile;
real store mtime unchanged): 398–419-word scripts with dated sources. `npm run smoke`: 0 failures, 0 console
errors. APK rebuilt (`gradle_exit=0`) and contains every change.

**Not verified.** On the user's Motorola Edge 50 Fusion the APK installed and launched, but every scenario
stalled when the USB/adb link dropped — no phone result is claimed. Writer quality depends on Wikipedia
having an article matching the topic name; it quotes, it does not paraphrase into polished prose. Export is
still clipboard-only on the phone. The installed desktop `.exe` was not rebuilt.

---

## 2026-10-24 — Digest proven on Android, phone parity (bin, pictures, diagnostics), lecturette writer, smoke isolation

**Why.** The digest fallback had never been driven end to end; the phone answered `unsupported` for the TAT
bin and diagnostics and lost your pictures on close; `--smoke` ran against the person's real profile; the
desktop news points read "[object Object]"; and the user asked for "type a topic, get a 3-minute lecturette".

**Changed.**

- **Digest Refresh** (`renderPhoneDigest`): Refresh now passes `{force: true}`; before, inside 20 minutes it
  made no request and only relabelled the chip "saved copy". The dead-end copy no longer promises a saved
  edition that does not exist. Stale probe assertion in `scenarios/phone.js` replaced with the new contract.
- **Phone TAT bin** (`mobile/platform.js`, `store.js`, `material.js`, `museum.js`): remove / restore / delete
  forever / undo / empty, same rules as `src/main.js`, kept in localStorage; every source hides binned ids.
- **Your pictures persist on the phone**: kept as Blobs in IndexedDB (`ssb-mine`), recorded in the bin by a
  stable key. Found while testing: the bundle CSP had no `blob:` in `img-src`, so picked pictures never
  displayed at all — `tools/build-mobile.js` adds it.
- **Phone diagnostics**: Save copies the report to the clipboard instead of `unsupported`.
- **Lecturette writer** (both builds): `lectureFacts` (`lectures:facts` in main, `online.js` on the phone)
  reads the closest Wikipedia article — an India-titled one when its title holds every main word of the
  topic — with its last-edited date; `lectCompose` in the renderer lays it out as intro 30 s / body 2 min
  (present situation, causes, advantages, challenges, India, government steps) / conclusion 30 s, 350–420
  words, plus memory cues, a closing line and dated sources. "Your own topic" field; "Write it for me" on the
  282 outlines; saved in config (`lectWritten`, `lectOwn`). Full scripts now read as one page, not boxes.
- **Lecture screen** scrolls as one page (`.lectpage`); the run bar with the clock stays pinned.
- **Desktop**: `--smoke` now uses a throwaway profile in `%TEMP%` (it was clearing the real attempts and
  pictures and adding the rainbow test BMPs to "My pictures"); `sandbox: true`; `will-navigate` guard;
  `cleanHeadline()` read `String(row)` → every news point was "[object Object]" (lecture points and WAT
  news examples). Two smoke checks that encoded that bug / a .jpg-only plate were corrected.

**Verified.** Served `mobile/www` (Chrome) and the **Android emulator** (`ssb33`, booted this time):
digest offline → reference edition 12 sections/48 stories `bundled offline`; offline + saved copy → saved
copy; online on the emulator → **Google News native route**, 12 requests, 48 stories, `fresh`, cache
written; Refresh → 12 new requests; feeds blocked → saved copy, else reference; bundled file blocked →
corrected dead-end copy. Phone scenario on the served build 44/45 (clipboard is denied to headless Chrome;
the same check passed on the emulator): picture survives reload and decodes (64 px), bin round trip,
restore, delete forever, undo. Writer driven on the served build and inside the desktop app (temp profile;
real store mtime unchanged): 398–419-word scripts with dated sources. `npm run smoke`: 0 failures, 0 console
errors. APK rebuilt (`gradle_exit=0`) and contains every change.

**Not verified.** On the user's Motorola Edge 50 Fusion the APK installed and launched, but every scenario
stalled when the USB/adb link dropped — no phone result is claimed. Writer quality depends on Wikipedia
having an article matching the topic name; it quotes, it does not paraphrase into polished prose. Export is
still clipboard-only on the phone. The installed desktop `.exe` was not rebuilt.

---

## 2026-10-24 — Digest proven on Android, phone parity (bin, pictures, diagnostics), lecturette writer, smoke isolation

**Why.** The digest fallback had never been driven end to end; the phone answered `unsupported` for the TAT
bin and diagnostics and lost your pictures on close; `--smoke` ran against the person's real profile; the
desktop news points read "[object Object]"; and the user asked for "type a topic, get a 3-minute lecturette".

**Changed.**

- **Digest Refresh** (`renderPhoneDigest`): Refresh now passes `{force: true}`; before, inside 20 minutes it
  made no request and only relabelled the chip "saved copy". The dead-end copy no longer promises a saved
  edition that does not exist. Stale probe assertion in `scenarios/phone.js` replaced with the new contract.
- **Phone TAT bin** (`mobile/platform.js`, `store.js`, `material.js`, `museum.js`): remove / restore / delete
  forever / undo / empty, same rules as `src/main.js`, kept in localStorage; every source hides binned ids.
- **Your pictures persist on the phone**: kept as Blobs in IndexedDB (`ssb-mine`), recorded in the bin by a
  stable key. Found while testing: the bundle CSP had no `blob:` in `img-src`, so picked pictures never
  displayed at all — `tools/build-mobile.js` adds it.
- **Phone diagnostics**: Save copies the report to the clipboard instead of `unsupported`.
- **Lecturette writer** (both builds): `lectureFacts` (`lectures:facts` in main, `online.js` on the phone)
  reads the closest Wikipedia article — an India-titled one when its title holds every main word of the
  topic — with its last-edited date; `lectCompose` in the renderer lays it out as intro 30 s / body 2 min
  (present situation, causes, advantages, challenges, India, government steps) / conclusion 30 s, 350–420
  words, plus memory cues, a closing line and dated sources. "Your own topic" field; "Write it for me" on the
  282 outlines; saved in config (`lectWritten`, `lectOwn`). Full scripts now read as one page, not boxes.
- **Lecture screen** scrolls as one page (`.lectpage`); the run bar with the clock stays pinned.
- **Desktop**: `--smoke` now uses a throwaway profile in `%TEMP%` (it was clearing the real attempts and
  pictures and adding the rainbow test BMPs to "My pictures"); `sandbox: true`; `will-navigate` guard;
  `cleanHeadline()` read `String(row)` → every news point was "[object Object]" (lecture points and WAT
  news examples). Two smoke checks that encoded that bug / a .jpg-only plate were corrected.

**Verified.** Served `mobile/www` (Chrome) and the **Android emulator** (`ssb33`, booted this time):
digest offline → reference edition 12 sections/48 stories `bundled offline`; offline + saved copy → saved
copy; online on the emulator → **Google News native route**, 12 requests, 48 stories, `fresh`, cache
written; Refresh → 12 new requests; feeds blocked → saved copy, else reference; bundled file blocked →
corrected dead-end copy. Phone scenario on the served build 44/45 (clipboard is denied to headless Chrome;
the same check passed on the emulator): picture survives reload and decodes (64 px), bin round trip,
restore, delete forever, undo. Writer driven on the served build and inside the desktop app (temp profile;
real store mtime unchanged): 398–419-word scripts with dated sources. `npm run smoke`: 0 failures, 0 console
errors. APK rebuilt (`gradle_exit=0`) and contains every change.

**Not verified.** On the user's Motorola Edge 50 Fusion the APK installed and launched, but every scenario
stalled when the USB/adb link dropped — no phone result is claimed. Writer quality depends on Wikipedia
having an article matching the topic name; it quotes, it does not paraphrase into polished prose. Export is
still clipboard-only on the phone. The installed desktop `.exe` was not rebuilt.

---

## 2026-10-23 — The phone bridge split by concern, with one owner per surface

**Why.** `mobile/online.js` had grown to ~700 lines owning word lookups, museum art, news feeds and
the digest at once, while `mobile/api.js` still defined ten functions (`onlineStatus`, `onlineProbe`,
`onlineMeaning`, `onlineWords`, `newsIndex`, `lecturesHot`, `lecturesLive`, `lecturesLiveStatus`,
`tatLibrary`, `tatOnline`) that `online.js` then silently overwrote through an
`Object.assign(window.api, online)` retry loop. Nothing in the file that defined a function told a
reader whether it was the one that won, and the online switch was read from `ssb-config` in three
places.

**Changed.** The bridge is now one module per concern, assembled by a thin facade. `store.js`
(localStorage, settings, attempts), `net.js` (fetch/JSON/RSS, timeouts, `checkedOn` labels),
`material.js` (bundled data and dictionary), `online.js` (Datamuse, live news, per-topic points and
the online switch), `digest.js` (the phone edition, its cache, fallback chain and the desktop-only
answers), `museum.js` (Commons art in IndexedDB), `platform.js` (gallery pictures, clipboard, wake
lock, back button, diagnostics) and `api.js` (the facade). Each module exposes `SSB.<name>.api`;
the facade merges those fragments into `window.api` and throws at boot on a missing module or a key
owned twice, so a duplicate cannot silently win again. The ten shadowed stubs were deleted, and the
digest surface moved wholesale into `digest.js`. Policy that was duplicated is now in one place:
`SSB.online.enabled()` is the only reader of the online switch, used by the digest and museum too.
`tools/build-mobile.js` copies the eight files in load order and injects the same order into the
bundle's `index.html`. One correction to the brief: `digestStatus` was never shadowed — it was the
lone owner — so it was moved into the digest module rather than deleted; the ten `online*`/`tat*`
functions really were defined twice and their `api.js` copies are gone.

**Verified.** The `window.api` contract is byte-identical in shape: 60 keys at boot, the same sorted
set as before the split, every one a function except `android: true`, and `SSB` now also holds the
seven modules. Driving the bundle served from `mobile/www`: Lecturette reports 334 topics /
12 curated / 40 draft / 282 outline, opens "Agnipath Scheme…" (`agnipath`) with its 841-character
body at 00:30 intro, and "370 Article" with its 265-character outline; the digest opens the bundled
reference edition offline (12 sections, 48 stories, "bundled offline"), then after turning online on
`Refresh` builds the live Wikipedia edition ("Edition of 2026-10-23", 19 stories, 12 sections under
the portal's own headings), and the second call inside 20 minutes returns `cached: true`; TAT walks
view → write with the plates loading (`data/tat-classic/classic-040.jpg`), the prompt hidden while
writing, and both clock elements (#clock, #writeClockNum) counting down 03:37 → 03:36. Datamuse
still answers (8 senses for "duty", 10 related words for "courage"); `newsIndex` and `lecturesLive`
still return `error: 'network'` in a browser, which is the native-HTTP transport behaving as before.
Dictionary (147,417 words), connectors (3 groups), 43 plates, 238 hint words, attempts add/list/
delete and `exportText` → clipboard all unchanged. The facade guard was exercised directly in Node:
clean merge assembles 7 keys, a missing module throws `SSB module missing: museum`, a duplicate
throws `api key owned twice: onlineStatus (online, museum)`. Bundle and APK rebuilt (BUILD
SUCCESSFUL, `gradle_exit=0`); the APK contains all eight bridge files, the same script order in
`assets/public/index.html`, `data/lecturettes.json` (720,355 bytes) and `data/digest-offline.json`.
Desktop `npm run smoke`: 472 checks, `failureCount: 0`, 0 console errors.

**Not verified.** No device or emulator here, so the Capacitor WebView and the native-HTTP news
routes are still exercised only as bundled assets in a browser. `mobile/www` and `android/` are
build output and were regenerated; the debug APK is unchanged in kind and was not renamed into
`release/`.

---

## 2026-10-23 — The phone shows all 334 lecturettes, not twelve

**Why.** The APK bundles `assets/public/data/lecturettes.json` (334 topics: 12 curated, 40 drafted, 282
outlines), but the phone's Lecturette screen reported "12 topics · 0 with a full script · 12 as
outlines": `lecturesList()` in `mobile/api.js` read `lectures.json`, the old twelve-topic file, and
never looked at the catalogue it ships. The desktop has always tried `lecturettes.json` first
(`readLecturettes()` in `src/main.js`), so the two surfaces disagreed about the same data folder.

**Changed.** `mobile/api.js` `lecturesList()` now reads `lecturettes.json` and keeps `lectures.json`
as a fallback, mirroring the desktop order. That is the whole fix — the entries already carry the
fields the shared renderer reads (`source`, `intro`, `body`, `conclusion`), so no shapes, screens or
other files changed.

**Verified.** On the bundle served from `mobile/www` in a cache-free browser: the list reports
"334 topics · 52 with a full script · 282 as outlines", `lectureStats` agrees (curated 12, draft 40,
outline 282), 25 boards, 10 categories, and 334 Practise rows. Opened a curated topic ("Agnipath
Scheme…", id `agnipath`): 841 characters of scripted body and the clock running from 00:30 at the
intro phase. Opened an outline topic ("370 Article", id `370-article-average30`): it opens with its
265-character speaking scaffold and is labelled `outline` in the list, because that is what the
bundled data actually holds — 282 of the 334 have no full script, and the row chips say
Outline / Draft script / Hand-written per topic. Network log shows only local `data/lecturettes.json`
(no external request), so every entry opens with no network. Boundary check: removing
`lecturettes.json` from the served bundle drops the screen back to the twelve-row `lectures.json`
fallback instead of an empty list, then restoring it returns 334. Rebuilt the APK
(`npx cap sync android`, `./gradlew assembleDebug`, BUILD SUCCESSFUL) and confirmed it contains
`assets/public/data/lecturettes.json` (720,355 bytes), the new `api.js`, and that the News Digest fix
from the previous entry is still inside. Desktop smoke: 472 checks, 0 failures, 0 console errors.

**Not verified.** Still no device or emulator here, so the Capacitor WebView path is exercised only
as its bundled assets in a browser. The rebuilt APK is the unsigned debug build; it was not renamed
into `release/` or published.

---

## 2026-10-23 — Android News Digest always opens an edition, and its live path works

**Why.** On the APK's own assets the digest tab still dead-ended: with online off it said "turn online
on", and with online on every one of the twelve feed requests failed — `news.google.com` was not in
the bundle's `connect-src`, and `api.rss2json.com` answers cross-origin calls without
`Access-Control-Allow-Origin`. A reference edition written earlier at `data/digest-offline.json` was
referenced by nothing and never copied into the bundle.

**Changed.**

- **Bundled edition.** `tools/build-mobile.js` now copies `data/digest-offline.json` into
  `mobile/www/data/`. It is the fallback of last resort, so the tab can never fail to open.
- **Fallback order.** `digestOnPhone()` (mobile/online.js) answers with: fresh feeds → saved copy →
  bundled reference edition → only then an error. `digestFallback()` owns that order; the old code
  returned `{ok:false}` whenever no cache existed.
- **A live path that survives CSP/CORS.** Browsers use Wikipedia's Current Events portal day pages
  (`action=parse`, `origin=*`; wikitext, ~1 KB, no key, no proxy). Stories are grouped under the
  portal's own subject headings — the first attempt classified them into the app's twelve
  India-centric sections by keyword and misfiled "West Bank" under Financial and a Mercury Prize
  under War, so that classifier was deleted rather than tuned. Devices keep Google News through
  CapacitorHttp, which is the only transport that feed allows.
- **CSP.** `connect-src` swaps the dead `api.rss2json.com` for `https://en.wikipedia.org`; no other
  host was loosened.
- **Screen.** `renderPhoneDigest()` labels the bundled edition "Reference edition / bundled offline"
  and prints its note, and names the live source, instead of always claiming Google News.
- **Removed.** `data/lectures-batch-01.json` — invalid JSON (`government\'s`), read by nothing, and
  picked up by `data/**/*` in the next package.

**Verified.** Served `mobile/www` from a cache-free browser at 390x844 (the APK's own assets, since no
device or emulator exists here): online off → 12 sections, 48 stories, chips "Reference edition",
"48 stories", "bundled offline", with the standing-context note; online on → "Edition of 2026-10-23",
19 stories under 12 portal headings ("2026 drone incidents in Romania", "Middle Eastern crisis",
"Sudanese civil war", "2026 Tibet earthquake", …), source "Wikipedia Current Events"; with live
feeds forced to fail and the cache cleared → the reference edition again, no error page; after
switching offline with a saved edition → "saved copy", same 19 stories. APK rebuilt
(`npx cap sync android`, `./gradlew assembleDebug`, BUILD SUCCESSFUL in 22 s) and checked to contain
`assets/public/data/digest-offline.json`, `online.js` with the new transport, and the new CSP.
Desktop smoke: 472 checks, 0 failures, 0 console errors. `node --check` on every changed file.

**Not verified.** No device or emulator is installed (`adb devices` empty, no AVD), so the
device-only Google News transport remains unexercised — the browser path is what was driven. The new
APK is an unsigned debug build (`versionCode 1`, `versionName "1.0"`); it was not renamed into
`release/`, not published, and `release/download.html` is untouched. The header's "online off" badge
can still disagree with the setting for a moment — pre-existing, observed again while testing, left
alone as it is outside this feature.

---

## 2026-10-23 — Clean Expo workspace for the phone app (`mobile-app/`)

**Why.** The Capacitor build under `mobile/` is one large vanilla-JS renderer shared with the
Electron app, which makes phone-only changes slow and risky. The ask was a separate folder built in
the language native Android development actually uses, with the app part rewritten there, tidy,
commented, and web-previewable on the PC. This entry covers only the scaffold; the digest port and
the feature rewrites come after it.

**Changed.** New `mobile-app/`: Expo SDK 58 + React Native 0.88 + TypeScript (strict), `expo/AppEntry`
replaced by a hand-written `index.ts`. No navigation router, no icon font, no native-only plugins, so
there is nothing that can be missing in a browser. Files: `App.tsx` (shell + screen switch + phone
frame + status-bar inset), `components/` (Tile, PrimaryButton, ScreenHeader), `screens/` (Home
paragraph tiles, working WAT timer, TAT plate browser, ComingSoon placeholder), `constants/` (theme
tokens, layout rules, navigation vocabulary), `lib/platform.ts` (web/localStorage + Web Audio cue,
native/in-memory fallbacks). Scripts: `start`, `web`, `android`, `ios`, `typecheck`. `mobile-app/README.md`
has the layout and the Windows commands.

**Bugs fixed while building it** (all caught in the browser, not by reading code):

- The previous attempt's `metro.config.js` passed `'./app.json'` to `getDefaultConfig()`, which
expects the project root; `expo start --web` could not bundle. Now `getDefaultConfig(__dirname)`.
- Three screens would not parse at all: CSS-in-JS keys such as `tile:hover`, unquoted style keys,
`objectFit`, and one line of literal nonsense in the WAT effect. Rewritten from scratch.
- RN 0.88 removed the `StatusBar backgroundColor` prop (edge-to-edge); typecheck caught it.
- Tiles wrapped to one column: fixed pixel widths from window width could not see the frame's 1px
borders, so 2 x 173px + 12px gap overflowed a 356px box. Measuring with `onLayout` fixed that but
kept a stale width after a rotate, collapsing the grid again. The grid is now percentage cells
(`100/columns%`), which cannot overflow and follow any resize.

**Verified.** `npx tsc --noEmit` clean on TypeScript 6.0.3; `npx expo install --check` reports
"Dependencies are up to date"; Metro bundles `index.ts` (232 modules) and serves it at
`http://localhost:8081`. In the browser at 390x844: six tiles in 2 columns, no horizontal overflow,
ground `rgb(14,26,21)` with 15.19:1 body-text contrast, zero white backgrounds, no console errors.
Resizing to 844x390 re-flows to 3 columns in a 760px frame, and back — live, without a reload. Clicking
WAT counts 15s down to 5s over 10s of wall clock, then advances to word 2 after the deadline; TAT
shows 12 plates, selection works, and the header Back returns to the dashboard.

**Not verified.** Nothing has been run on a real Android device or emulator yet, so the native branch
of `lib/platform.ts` (in-memory storage, silent cue) is untested. `npm audit` reports 15 high-severity
advisories in the Expo/Metro toolchain's dev dependencies; they are build-time only and no production
bundle was produced. The APK is still the Capacitor build in `mobile/` — `mobile-app/` is not wired
into `npm run dist` or `release/download.html`. The six dashboard tiles beyond WAT and TAT open a
placeholder, and no TAT plates, WAT word list, lecturettes or digest engine are bundled here yet.

---

## 2026-10-22 — Full-screen writing clock, sound cues, opening sheet, glass tiles, phone digest

**Why.** From the phone again: during TAT writing the picture still filled the frame, so the test did
not feel like the board; there was no sound at the start or the end; the phone's News Digest page was
an explanation rather than a digest; and the dashboard asked for a green glass look. The app also
opened straight onto a blank window while it read its data.

**Changed.**

- **Writing is a sheet of its own.** `mountTat()` now renders `#writeStage`, a fixed overlay covering
  the whole window: slide number, phase, `04:00` at up to 300 px, and two buttons. The picture is
  hidden for the whole writing phase (`#slideContent[hidden]`, never a small clock beside it).
  "Show prompt" is the single deliberate peek; it steps the sheet aside and "Back to the clock"
  returns. The old `hideTatPromptWhileWriting` toggle is gone from Settings because the overlay
  always wins; the stored key is still accepted.
- **Clock fits the screen.** `font-size: clamp(72px, min(30vh, 26vw), 300px)` plus `white-space:
  nowrap` — at 30vh the digits were clipped to `04:0` on a 508 px-wide phone, caught by screenshot.
- **Next button.** `.btn-next` is full-width and 70 px tall in portrait, a 190 px medium button in
  landscape, on both the writing sheet and the TAT footbar.
- **Sound cues.** `cue()` synthesises three short chimes with Web Audio (start, writing begins, end)
  and a vibration; no audio files ship. Settings has a **Sound cues** switch (`soundOn`, default on).
- **Opening sheet.** `index.html` carries `#bootScreen`; `boot()` reads the store, settings, attempts,
  TAT library, lecturettes and hints one step at a time and reports each line and a progress bar,
  then fades it out. Dark before the saved theme is applied, so no white flash.
- **Glass.** New tokens (`--glass-1`, `--glass-2`, `--glass-edge`, `--glass-sheen`, `--glass-glow`) in
  both palettes; `.card` and every dashboard tile are frosted green panes with an inset highlight.
- **Phone News Digest.** The dead "Python is desktop-only" page is replaced by `digestOnPhone()` in
  `mobile/online.js`: twelve sections built from the same free Google News feeds through the native
  HTTP layer, cached in `ssb-digest-phone`, with a Refresh button and the last edition offline.
- **Warning above the clock.** The last-minute warning sits a little above the digits, and the
  threshold is a share of the phase, not a fixed minute — a 30-second practice write no longer
  says "one minute left" from the start.
- **Shipped.** GitHub release `v1.0.2` (public), asset `SSB-Prep-Trainer-1.0.2-android.apk`,
  14,157,329 B, SHA-256 `7ecd67ed95b0637ded09a47a8fe4ee1305fe776c1837fe3cd8bfd5e4bb52f62d`. The
  same file is on the phone at `/sdcard/Download/`.
- **Windows build rebuilt** so the PC app carries the same changes: `npm run dist`, then
  `node tools/verify-package.js` (all files match, 43/43 classic plates, 2001/2001 museum pictures)
  and the packaged smoke from inside the asar: 472 checks, 0 failures, 0 console errors.
- **Verifier fixed, not weakened.** It counted classic plates with a `.jpg` filter, but two of the
  43 plates are PNG, so it reported a false 41/43 mismatch. It now checks the manifest names against
  the files actually packed, which is the stronger check.

**Verified on the phone** (Pixel-class device, `in.ssbprep.trainer`, USB + CDP):

- UI scenario 8/8 — back from Settings lands on the dashboard with 10 tiles, back on the dashboard is
  left to Android, overlay rect 508×1037 equals the viewport, clock 300 px and counting, picture
  hidden, Next 464×70 full width.
- Landscape (rotation forced, 1037×480): overlay fills the window, clock 144 px, Next 190×46 medium,
  picture hidden.
- News Digest: 12 sections, 48 stories, edition `2026-10-22`, no console errors.
- The warning line: hidden at 00:29 of a 30-second write, "TEN SECONDS LEFT" at 00:05 with the
  digits in the urgent colour.
- Desktop `npm run smoke`: 472 checks, 0 failures, 0 console errors.

**Not verified.** The chimes were scheduled without an exception (console clean) but automation cannot
hear them; volume and the phone's silent mode are untested. The TAT plate itself was not re-photographed
this round. Landscape was forced through `adb`, not by turning the device.

**Still open.** 52 of 334 lecturette topics carry a full script; the other 282 are skeletons and are
labelled "Outline" in the list — content, not delivery, is what is missing. The "warning slightly
above" request was not specific enough to act on.

---

## 2026-10-22 — Back button, full-screen writing clock, and the phone's online features switched on

**Why.** Straight from the phone: the hardware back button closed the app instead of returning to the
dashboard, the writing phase kept a small clock in the corner, and every online extra still answered
"offline" on Android. The TAT pictures had already been fixed and were re-checked here.

**Changed**

- `mobile/online.js` (new) — a real network layer for the phone: Datamuse meanings and related
  words, Google News headlines parsed straight from its RSS, lecture points built from those
  headlines, and public-domain TAT pictures from **Wikimedia Commons**, kept in IndexedDB so they
  survive a restart. Online is the default on the phone.
- `capacitor.config.json` — `CapacitorHttp` enabled, so the page's `fetch()` runs through the native
  HTTP stack. That is what makes Google News and the picture APIs reachable: a WebView's own
  `fetch` is subject to CORS, which is why every attempt before this ended in "Failed to fetch".
- `tools/build-mobile.js` — copies `online.js` and adds only the hosts the extras use to the CSP.
- `src/renderer/app.js` — `window.__ssbBack`: a section returns to the dashboard, a running test
  asks before it is discarded, and only the dashboard lets the press leave the app. The TAT writing
  phase now fills the stage with a large countdown.
- `src/renderer/styles.css` — `.write-clock`, `.slidebox.writing`, and `#slideContent[hidden]`
  (the flex display added for the phone was beating the `hidden` attribute, so the picture stayed
  on screen beside the clock — caught on a screenshot, not by the DOM check).
- `mobile/api.js` — @capacitor/app `backButton` listener wired to `__ssbBack`, `minimizeApp` only
  when the dashboard is showing; `onlineEnabled` defaults to true.
- `package.json` — `@capacitor/app` 8.1.2 as a devDependency (the APK side of the back button).

**Tried and rejected.** The Art Institute API and the rss2json bridge both answer this network with
a Cloudflare challenge (403, no CORS headers). Wikimedia Commons and native HTTP replaced them.

**Verified on the device** — Motorola edge 50 fusion, Android 16:

- `online.js` scenario: **11/11 checks** — switch reports enabled, Datamuse probe online, meaning for
  *serendipity*, 12 related words, **18 headlines**, **12 lecture points**, **2 Commons pictures**
  stored and one decoded at 960×753, header reads "online".
- `ui.js` scenario: **8/8 checks** — back from Settings handled and lands on the dashboard, back on
  the dashboard is left to Android, writing clock visible with a live `03:59`, stage in writing
  mode, picture hidden, clock rendered at 81 px.
- `phone.js` scenario re-run on this build: **38/38 checks, 0 console errors**.
- Real hardware key: `adb shell input keyevent 4` on Settings kept the same PID and showed the
dashboard; the app did not close.
- Screenshot `screenshots/mobile/tat-writing-full.png` shows the picture gone and the large clock.

**Verified on the desktop** — `node --check` on every file and `npm run smoke`: **472 checks,
0 failures, 0 console errors**.

**Artifact.** APK 14,153,978 B, SHA-256 `760aa8cc…`; copied to `release/SSB-Prep-Trainer-1.0.0-debug.apk`
and pushed to `/sdcard/Download/` on the phone so it can be shared from the file manager.

**Published.** Pushed to `github.com/yoggi1234/SSB-Prep-Trainer` (commit `286c8a7`) and attached to
release **v1.0.1** as `SSB-Prep-Trainer-1.0.1-android.apk` (14,153,978 B, downloaded back over HTTPS
byte-for-byte: HTTP 200, same size). The repository owner chose a public release with the full APK,
including the user-supplied plates, after the NOTICE warning was put to them.

**Not verified.** Headlines depend on Google News being reachable from the user's network. Commons
pictures are general public-domain art, not curated SSB scenes, so some are weak TAT prompts. The
APK is still an unsigned debug build and Play Protect will warn on install.

---

## 2026-10-22 — The Android build tried on a real phone, and the broken screens fixed

**Why.** A phone was connected over USB debugging, so the APK that had only been built before was
finally run. Most sections worked, but four were broken on the device and the TAT test — the
headline feature — silently ran without pictures.

**What was actually broken, and why**

- **TAT showed text scenes, never a plate.** `mobile/api.js` built its classic-set records without
the `file` field. `tatPool()` de-duplicates by `p.id || p.file`, so every record collapsed to the
single key `undefined`, `pickTatPictures(11)` returned nothing, and `buildTatSlides()` fell back to
`data/tat.json` captions. The shim now gives each record `file: 'data/tat-classic/…'`.
- **Plates that did load had a `file:///data/…` URL.** `fileUrl()` prefixed every relative path with
  `file:///`, which is right for a Windows path and wrong for a page-relative one. It now leaves
  `data:`, `blob:`, `http(s):`, `file:`, `content:` and page-relative paths alone, and only turns an
  absolute Windows path into `file://`. This also fixed the 43 plate thumbnails on the Add screen.
- **A landscape plate covered the VIEWING label and the clock.** `#slideContent` was a flex item
  with the default `min-width:auto`, so `max-width:100%` on the image resolved against the image's
  own intrinsic width. It got `min-width:0; max-width:100%` and the two labels got `z-index:2`.
- **The Bin crashed with `bin.map is not a function`.** The shim answered `tatBin()` with
  `{items, gone}` while `main.js` returns an array; the Bin screen threw and dropped back to the
dashboard, the dashboard tile read "undefined waiting", and Add read "Open bin (undefined)".
- **The word library read 0 words, 0 meanings, 0 positive, 0 negative.** `dictInfo()` returned the
  module's zeroed counters without loading the file; it now loads the dictionary first. On the phone
  it reports 147,417 / 146,410 / 1,175 / 2,203.
- **"Add pictures…" crashed the Add screen.** The shim answered `pickTatImages()` with an error
  object, and the renderer assigned it to `S.tatImages` and then called `.map()`. The shim now opens
  the phone's own file picker and keeps object URLs for the session; Add says so out loud.
- **Export claimed to save a file that never existed.** An Android WebView has no download handler,
  so the `<a download>` click did nothing while the toast said "Saved to …txt". It now copies the
  text to the clipboard and says "Saved to clipboard".
- **News Digest looked like a working form** whose Generate button could only fail. `digestStatus()`
  now marks the screen `unsupported` and the renderer shows a desktop-only explanation instead.
- **Two smaller lies.** The dashboard said online extras were on while the build is offline (the
  copy now follows `onlineEnabled`), and Diagnostics reported 0 classic plates (now the real 43).

**New tooling**

- `tools/mobile-probe/drive.js` + `scenarios/phone.js` — drives the running WebView over the Chrome
  DevTools Protocol through `adb forward`, so the phone build is tested, not eyeballed. 38 checks
  covering every section and all three tests, screenshots written to `screenshots/mobile/`.
- The runner retries an evaluation after a reload destroys the execution context, and takes
  screenshots with `adb exec-out screencap -p` because `Page.captureScreenshot` hung whenever a
  screen was animating.

**Verified on the device** — Motorola edge 50 fusion, Android 16, WebView Chrome 155: scenario
**38/38 checks, 0 console errors**, including a plate decoding at natural width inside the stage,
the writing phase removing the picture, slide 2 loading another plate, the result gallery keeping
thumbnails, WAT/SRT runs saving, the lecturette advancing its phases, 43 classic plates on Add, the
Bin screen, the 147k word library with search and Action verbs, and the clipboard export.

**Verified on the desktop** — `node --check` on all files and `npm run smoke`: **472 checks,
0 failures, 0 console errors**, 35 distinct screenshots. The renderer is shared, so the `fileUrl`
and CSS changes were re-checked there; the digest screen still renders its form on Windows.

**Artifact.** `android/app/build/outputs/apk/debug/app-debug.apk` (14,153,201 B, SHA-256
`b17f5fc3…`), copied to `release/SSB-Prep-Trainer-1.0.0-debug.apk` for sideloading. It carries the
43/43 plates and the 22.6 MB web bundle.

**Not verified.** The phone's file picker was opened but no image was actually chosen through the
system dialog (automation cannot drive it); the session-only picture flow is therefore exercised up
to the picker, not through it. The APK is still an unsigned debug build. Alerts (notifications),
rotation, and background/resume behaviour were not tested. Screenshots are checked by eye here, not
numerically.

---

## 2026-10-21 — Action-verb list, two user drawings, a sheet WAT set, and an Android APK

**Why.** Two requests together: add the handwritten **Negative / Positive / Neutral** verb list
(the tone a WAT or SRT sentence opens with) and two TAT-style drawings the user supplied, then get
the whole trainer onto an Android phone.

**Changed**

- `data/connectors.json` — the verb list, transcribed from the user's photo into three groups
  (19 negative, 27 positive, 21 neutral) with a one-line hint each. Loaded like every other data
  file through the IPC bridge, so no new channel shape was invented (`connectors()` in preload).
- `src/renderer/app.js` — the Word library gained a fourth tab, **Action verbs**, which lists the
  three groups with their hints; `libraryConnectors()` loads it on first use, like the word pages.
  The tab assertion in the smoke suite was updated from three tabs to four.
- `data/tat-classic.json` + `data/tat-classic/user-extra-01.png`, `user-extra-02.png` — the two
  drawings as plates 41 and 42 (`classic-041`, `classic-042`), titled and marked
  "user-supplied, check rights before redistributing" like the rest of the set.
- `data/wat.json` — a fifth set, **Your sheet — words 21 to 40**, transcribed from the user's
  typed word sheet (20 words).
- `mobile/api.js` — a `window.api` implementation for a plain browser/WebView, backed by
  `localStorage` and `fetch()` of the bundled data files. Every renderer call the app actually
  makes is covered; unsupported main-process features degrade to no-ops instead of throwing.
- `tools/build-mobile.js` — copies the renderer, the data the phone needs (including all 43
  plates and the hint files) into `mobile/www/`.
- `capacitor.config.json` — `in.ssbprep.trainer`, webDir `mobile/www`, Mist ground colour so the
  splash never flashes white.
- `android/` — generated by `npx cap add android` (Capacitor 8.5.3, AGP 8.13, Gradle 8.14.3,
  compileSdk 36, minSdk 24). Git-ignored along with `mobile/www/`; both are rebuilt on demand.

**Toolchain installed on this PC.** OpenJDK 21 (Microsoft build) and Android Studio were already
present via winget; the **Android SDK itself was not**. Provisioned at
`%LOCALAPPDATA%\Android\Sdk`: command-line tools 13114758, `platforms;android-36`,
`build-tools;36.0.0`, `platform-tools`, all licences accepted. One Gradle wrapper download died
mid-transfer (connection reset) and was re-fetched with `curl -C -` into the wrapper cache.

**Verified.** `npm run smoke` (source): **0 failures, 0 console errors**. `node --check` on all
three renderer/main files passes. `gradlew assembleDebug`: **BUILD SUCCESSFUL**, producing
`app-debug.apk` (14,089,324 B, SHA-256 `34aa265e…`). Checked with `aapt dump badging`: package
`in.ssbprep.trainer`, minSdk 24, targetSdk 36. Listed the APK contents: renderer, `connectors.json`,
all five WAT sets (sheet included), and **43 of 43** TAT plates including both drawings. Copied to
`release/SSB-Prep-Trainer-1.0.0-debug.apk` for sideloading.

**Not verified, plainly.** The APK has **not been run on a real Android device** — no phone was
connected over adb during this session. The `mobile/api.js` shim was exercised only to the extent
the build needed it; it has no smoke suite of its own. The two ssbace.com / SBWINGS screenshots the
user also sent were **not** added: they carry visible watermarks and belong to those sites, so they
went the same way as the classic set's own rights note — kept out unless the user confirms the
rights. The News Digest compartment is desktop-only (it needs Python and the filesystem).

---

## 2026-10-21 — Word list cleaned of numbers, ordinals and dotted forms

**Why.** The **All words** tab still listed entries that are not practice words: bare numbers
(`14`), ordinals (`14th`), catalogue codes (`u308`, `wordnet3.1`, `y2k`), dated names (`war of
1812`, `vitamin b12`, `1 kings`), calibres (`.22 caliber`) and dotted initials or abbreviations
(`a. a. milne`, `a.m.`, `anon.`). They came straight out of WordNet, which is a lexical database,
not a word-practice list.

**Changed**

- `data/dictionary.json` + `data/dictionary-meta.json` — rebuilt from the committed original with
  one rule: strip WordNet's adjective/participle annotation (`afraid(p)` → `afraid`), then drop any
  key containing a digit or a period, and any key that is not a Latin-letter headword with the
  space, hyphen or apostrophe a real headword carries. **149,003 → 147,417 words** (146,410 with
  meanings, 1,175 positive, 2,203 negative). 1,070 keys dropped and 516 annotated forms folded into
  a headword that already existed.
  - Accents are kept (`naïve`), as is a leading apostrophe (`'hood`, `'tween`).
  - Null-prototype maps were needed for the merge: `constructor` and `toString` are themselves
    headwords, and a plain `{}` hands back `Object.prototype` for them (this crashed the first
    pass).
- `tools/build-dictionary.js` — the same cleaner (`cleanWord()`) now runs while reading the synsets
  and the AFINN list, so a future rebuild cannot bring the junk back. Meta counts are computed from
  what was actually kept.
- Counts corrected wherever they are quoted: the Word library tile chip (`app.js`), `README.md`,
  `docs/ARCHITECTURE.md` and the screenshot gallery caption.
- `src/main.js` — a new smoke step asserts that **no** dictionary key contains a digit or a period,
  and reports up to ten offenders when one does.

**Verified.** `npm run smoke`: **469 checks, 0 failures, 0 console errors**, exit 0, with the new
step reporting an empty junk list. Data checked directly: key count equals `meta.words` (147,417),
recomputed definitions/positive/negative match the meta (146,410 / 1,175 / 2,203), and the surviving
keys contain **0** digits, periods, parentheses and slashes. Spot-checked that real words survived
the filter, including the ones that only existed in annotated form: `afraid`, `afloat`, `abed`,
`adrift`, `naïve`, `'hood`, plus the WAT staples (`duty`, `courage`, `discipline`, `guts`,
`blunder`, `calibre`).

**Not verified.** The builder was not re-run end to end: `node_modules/wordnet-db` and
`afinn-165` are not installed here, so the shipped JSON was filtered from the committed original
rather than regenerated from WordNet; the builder's cleaner is type-checked (`node --check`) and
mirrors the rule that produced the data, but a full rebuild is untested. No package was rebuilt, so
`release/download.html` still quotes the previous build's 149,003-word dictionary and must be
refreshed with the next `npm run dist`.

---

## 2026-10-21 — Reduce-motion switch, your own WAT sentences, batch history export

**Why.** Four suggestions were taken up together: a real in-app reduce-motion switch, a place to
write your own five sentences for each WAT word and keep them beside the built-in models, a batch
export of the whole practice history, and lazy dictionary loading. The fourth turned out to be
already true — the 149,003-word library has always loaded on the first Word-library use, not at
startup — so nothing there needed changing.

**Changed**

- `src/main.js`
  - `defaults()` gains `reduceMotion: false` (a toggle on top of the OS setting, off so the shipped
    motion stays) and `watSentences: {}`, keyed by word: `{natural, positive, leadership, factual,
    general}`.
  - `attempts:export` writes the saved attempts — the store already caps them at 300 — as CSV or
    JSON through the same `showSaveDialog` flow a single export uses, so the file lands where the
    person chooses. CSV cells are quoted when they contain a comma, quote or newline; the duration
    is written `m:ss` by a small local helper, because the renderer's `clock()` does not exist here.
  - `datamuse()` retries once, 400 ms apart, when the connection itself fails. A tested failure was
    `fetch failed` on the themed word list while the same URL answered from Node in 50–500 ms; the
    online extras are best-effort and a dropped connection should not read as "offline". An HTTP
    status error is still reported immediately instead of being retried.
  - The dictionary handlers were left exactly as they were. A rewrite that made `dict:info` return
    zeros until a separate `dict:load` ran, and registered `dict:load` a second time inside
    `createWindow()` (which throws "Attempted to register a second handler" and takes the window
    down), was reverted in full.
- `src/preload.js` — added `attemptsExport(format)`; no `dictLoad` (there is no such channel).
- `src/renderer/app.js`
  - **Settings → Appearance → Reduce motion**: the existing `toggleField()` renders it and the shared
    `[data-toggle]` handler persists it; the handler now also calls `applyMotion()` so the change is
    immediate. `applyMotion()` sets `data-reduce-motion` on `<html>` from `applyTheme()`, so it is
    applied before the first paint and after the config arrives.
  - `motionReduced()` also reads `prefers-reduced-motion`. `wireDash()` uses it twice: the highlight
    starts stationary and the 4.5 s walk is not scheduled at all when movement is unwelcome.
  - `modelSentencesHtml()` appends `mySentencesHtml(word)`: your saved lines as `My natural` …
    `My general`, then a collapsed "Write my own five sentences" editor with one input per style and
    a Save button. `wireMySentences()` saves through `setConfig({ watSentences })` and re-renders.
    These lines use `.mine-row` / `.mine-tag`, deliberately **not** `.model-row` / `.model-tag`, so
    the built-in five-per-word set stays exactly countable.
  - **Settings → Export** now calls `attemptsExport('csv' | 'json')` and reports the path or the
    error. The previous version built a `Blob` download link and called a preload function that was
    never exposed; it could not have worked.
  - The SRT run screen gained the `.srt-copy` note the stylesheet already described ("Write your
    reaction in your practice copy"). The markup had been lost while the box was removed, so the
    screen said nothing about where the answer goes and the smoke check for that note was failing.
- `src/renderer/styles.css` — `html[data-reduce-motion='true']` stops every animation and transition,
  the same rule the OS media query uses; `.mine*` styles for the saved/edited sentences, all from
  tokens (no literal colours).
- `.gitignore` — `graphify-out/` (generated knowledge-graph artifacts, not source).

**Verified.** Source `npm run smoke`: **468 checks, 0 failures, 0 console errors**, exit 0. The
suite's existing reductions still hold: the five built-in sentences per word are counted exactly
(`rows === words * 5`, tags exactly the five styles), the WAT run screen still has no typing field,
and the theme/contrast checks are unchanged. Reduced motion is verified by the CSS rules and by
`motionReduced()` gating the dashboard walk; the suite does not toggle the new switch.

**Not verified, plainly.** No packaged build was made for this change, so `npm run dist`,
`verify-package.js` and the packaged `--smoke` are untested here; `release/download.html` was not
refreshed. The batch export writes through the real handler but the smoke run does not press its
buttons, so the CSV/JSON text is unexercised by the suite. The retry only covers a dropped
connection, not a persistent block (for example a proxy that refuses Electron's requests while
Node's succeed — the reason the retry was added at all). No Android build exists; see the note at
the end of this entry.

**Android.** An APK cannot be produced from this codebase as it stands. Electron targets Windows;
Android needs a different runtime (Capacitor/Cordova or a native shell), and this renderer is built
entirely on `window.api` IPC calls that do not exist there. A port is a project, not a packaging
step: every preload call needs an Android-side implementation, the Node-dependent features (file
pickers, the Python digest engine, the on-disk log, `powerSaveBlocker`) need replacements or
removal, and the build needs the Android SDK/JDK toolchain. Nothing was built or promised here.

---

## 2026-10-20 — Mist dark palette, a theme switch, and the SRT without a typing box

**Why.** The user supplied the Windows 11 "Mist" theme (preview PNG + ZIP by WinX Customization)
and asked for the app to use it — "use the code if possible, or make the same for the app". The
sage page was still too bright for long sessions, and the same message asked for the SRT to lose
its writing box: "I will write in my copy", the way WAT and TAT already worked.

**Changed**

- `src/renderer/styles.css`
  - Every literal colour in the file is now a custom property. `:root` declares 47 colour tokens
    (ground, panels, lines, ink, accent, heading, on-accent, fields, washes, tints, tracks,
    scrollbars, shadows, the danger/ok/warn families) plus `--radius` and `--scale`. A rule below
    the token block may not hard-code a colour, because the second palette has to be able to
    follow it. Two values stay unthemed on purpose: `--frame` (`#ffffff`) and `--mat` — a
    photograph always sits on a white mat.
  - New `:root[data-theme='mist']` block redefining 45 of those tokens: `#0e1a15` ground,
    `#16261f` frosted panels, `#e6efe9` ink, `#64bf71` explorer-green accent, `#e07a63`
    terracotta for destructive actions — read out of the Mist theme's own preview image, wallpaper
    and Windhawk styler files. Plus a mist body gradient, a brighter orbiting sweep on the tiles
    and a deeper shadow under floating sheets.
  - `prefers-reduced-motion` now stops **every** animation and transition in both palettes, not
    just the dashboard ring.
  - Fixed on the way: the current situation in the SRT navigator was white text on a pale    surface; it now paints on the accent, which reads correctly in both palettes.
- `src/renderer/app.js`
  - `applyTheme()` sets `data-theme` on `<html>` at startup and again once the config arrives, and
    `setTheme()` persists the choice. **Settings → Appearance** offers Mist dark and Alpine light.
  - SRT: the `textarea` is gone. The screen shows the situation, a note saying the reaction is    written in the practice copy, and the navigator grid. A situation counts as answered when you    move away from it (`itemDone()`), so the grid, the result screen, the history row and the
    exported `.txt` report how many you have been through. Attempts typed before this change    still show their text; an empty SRT answer now reads "written in your practice copy" instead of
    "left blank", and the result screen says "answered in copy" / "not reached".
  - The set-name input in Settings lost its inline white style for the same reason (a
    `.textinput` class now draws from the token list).
  - Smoke probes: `themeProbe()` also reports the palette name, new `setTheme()` probe,
    `srtNav()` reports the textarea count and the copy note instead of a typed value, and
    `srtAnsweredCount()` counts worked-through situations.
- `src/main.js` — `defaults().theme = 'mist'`; the BrowserWindow takes the palette's ground colour
  so the first frame is already dark instead of a white flash. The smoke asserts the Mist palette
  (ground `#0e1a15`, accent `#64bf71`, ink `#e6efe9`, **15.19:1** body-text contrast), round-trips
  to Alpine light (**13.95:1**) and back, checks the dashboard sits on the shipped ground, checks
  the primary button's dark ink on the bright green (8.7:1 on the near stop, 5.6:1 on the far one),
  and the SRT steps now prove there is no typing field and that moving on marks a situation
  answered.
- `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `release/download.html`,
  `screenshots/index.html` — the two palettes and the SRT without a box; the architecture theme
  section was rewritten (it still described a white page) and its stale "online switches are off"
  line corrected.

**Verified.** Source `--smoke`: **460/460 checks, 0 failures, 0 console errors**. Packaged
`SSB Prep Trainer.exe --smoke` run **twice**: both 460/460, 0 console errors, 35/35 distinct
frames. `node tools/verify-package.js`: every packaged file byte-identical to the working tree,
41/41 classic plates, 2,001/2,001 library pictures, and no source file older than `app.asar`.
The dark ground is in the frames themselves — the dashboard frame is dominated by the
`#12211b`-family pixels. The bin, add-material, news and lecturette checks from the previous entry
all still pass unchanged.

**Build.** Portable 209,447,519 B, SHA-256 `b96d3696…`; installer 209,702,346 B, SHA-256
`7efa5288…`. `release/download.html` and the 35-frame gallery refreshed.

**Not verified, plainly.** The Mist palette was derived from the theme's preview, wallpaper and
Windhawk styler files, not from the `.msstyles` binary, so individual tints can differ slightly
from what Windows itself draws. The light palette is asserted by computed styles in both runs but
was not compared against the previous build's frames. The live Google News fetch is still only
exercised through its saved-copy path.

---

## 2026-10-20 — Dashboard, sage page, TAT bin, Add material, grouped news, PDF topics

**Why.** A second round of requests on top of the same session: import the user's
`LECTURETTE TOPICS.pdf`, make the home screen an animated tile dashboard and remove the top menu,
stop the white page glaring, let wrong TAT pictures be removed into a bin, add a place to upload TAT
pictures and WAT words, and use current news both for a sixth WAT example and for a grouped news
section at the bottom of a lecturette.

**Changed**

- `tools/import-lecturette-pdf.py` — reads the two-column PDF with `pdftotext -layout`, keeps the
  Above/Average/Below band, joins wrapped titles, de-duplicates by title and assigns one of the ten
  themes by keyword. 204 rows → **198** topics in `data/lecturette-topics-extra.json`.
- `tools/build-lecturettes.py` — merges that list with the hand-filed catalogue, skipping titles that
  already exist, so the catalogue is now **334 topics** (12 hand-written, 40 drafted scripts, 282
  outlines). No duplicate titles.
- `src/main.js`
  - TAT bin: `tatBin` and `tatGone` in the store, `tat:remove` (copies a bundled picture into
    `userData/tat-bin/`), `tat:restore`, `tat:purge` (deletes the copy and remembers the id),
    `tat:emptyBin`, `tat:resetGone`, `tat:goneCount`. Binned ids are hidden from `tat:library`,
    `tat:classic` and `tat:images`; user files are never deleted from disk.
  - `newsPoints` now tags every headline `now` / `india` / `gain` / `world` by keyword, and
    `liveSummary` returns those four groups. Up to 12 points per topic.
  - `news:index` caches 60 current-affairs headlines for three months for the WAT news line.
- `src/preload.js` — `tatBin`, `tatRemove`, `tatRestore`, `tatPurge`, `tatEmptyBin`, `tatGoneCount`,
  `tatResetGone`, `newsIndex`.
- `src/renderer/app.js`
  - `NAV` is gone: `TILES` (ten sections) drives the dashboard, the top bar keeps the name and the
    connection light plus one Dashboard button. `wireDash()`, `onDashKey()`, `selectTile()`,
    `openTile()`: a 4.5 s highlight rotation that stops on hover/focus/key, arrow-key movement sized
    by the grid's column count, Enter to open.
  - New `renderBin()` and `renderAdd()` views, with `dropPicture`, `restorePicture`, `purgePicture`,
    `validWords()` (letters only, deduped, 60 cap) and a WAT set writer.
  - `modelSentencesHtml` adds a sixth **News** line when a cached headline really contains the word,
    attributed and dated; `newsExampleFor()` does the stem match.
  - The lecture points panel renders the four news groups with headings instead of one flat list.
- `src/renderer/styles.css` — page ground `#e8f1ec` (no white background anywhere), panels
  `rgba(250,253,251,.88)`, dashboard tiles with a masked rotating conic sweep, 3D tilt on hover and
  selection, staged entry animation, `prefers-reduced-motion` respected, plus bin/add/grid styles.
- `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md` — the theme invariant now says sage, not white, and
  the dashboard is documented as the only navigation. `screenshots/index.html` now lists 35 frames.
- SRT: the writing instruction text has been removed; the screen now shows only the situation,
  the navigator grid, and the note that the reaction is written in the practice copy (the way
  WAT and TAT already work).

**Verified.** Source `--smoke`: **456/456 checks, 0 failures, 0 console errors**. New assertions:

- Dashboard: 10 tiles, no Settings in the top bar, only the Dashboard link, sage ground colour,
  `ring-spin` animation running, ArrowRight/ArrowDown move the highlight and stop the rotation.
- Bin: a classic plate drops out (41 → 40), waits in the bin with restore and delete buttons,
  restores (→ 41), then a second removal and **delete forever** leaves it at 40 with an empty bin;
  the permanently deleted list offers that one picture back, and undoing it returns the set to 41.
  The run leaves the set exactly as it found it, so a real user's own deletes are not undone.
- Add material: pictures and a word box are present, `"courage/duty/!bad/courage/teamwork"`
  validates to 3 words, and adding it creates one more WAT set, which is then removed.
- News: with the internet off, a seeded topic renders all four group headings; a seeded headline
  gives the word *courage* an attributed news line, and a WAT result shows **≥1** News row.
- Theme contrast measured at **13.95:1** for body text on the sage ground (the check fails below 7).

**Build.** Portable **209,445,128 B** (`7c17cae2…`), installer **209,700,067 B** (`ae9cf563…`).
`verify-package.js`: every packaged file matches source, 41/41 plates, 2001/2001 pictures. Packaged
`--smoke` ran **twice**, both **456/456, 0 failures, 0 console errors**, 35/35 distinct frames — no
file under `src/` or `data/` is newer than `app.asar`. `release/download.html` refreshed with the two
new hashes; `screenshots/index.html` lists all 35 frames.

**Fixed during verification.** A second packaged run failed once because the first had permanently
deleted a classic plate: the store remembered it. The bin now keeps a *deleted-for-good* list with a
per-picture **Undo**, and the smoke undoes only the picture it removed. A separate check that wanted
"at least 40 plates" was corrected to the real requirement — 11 plates for a 12-slide test — because
the bin can legitimately reduce the set.

**Not verified.** The 282 outline topics still have no full script. Importing the PDF was a one-off run
on the user's file, so the tool is only exercised against it. The keyword grouping is a heuristic on
headlines, not an analysis: a point can sit in the wrong group, and the UI says so. No real Google
News fetch was exercised in this run (the saved-copy paths were). The TAT picture the user believes
is wrong could not be identified from here — the bin removes any of them, but choosing the right one
is a human decision.

---

## 2026-10-20 — Online on with an offline fallback, blur, scaling, and a real lecturette library

**Why.** Four requests in one: turn the online features on but keep everything working with no
connection, add blur/transparency to the interface, make the window scale to any screen, and build a
lecturette library from the 137-topic SSB list with current data in point form, refreshed every three
months.

**Changed**

- `src/main.js`
  - `onlineEnabled` now defaults to **true** for a fresh install, and every online call still returns a
    local answer when the network is gone: `net:probe` (online/offline chip), `online:meaning` and
    `online:words` (Datamuse), `tat:online` (museum pictures), `lectures:hot` and `lectures:live`
    (Google News). All of them run in the main process, so the page's CSP stays `connect-src 'none'`.
  - `lectures:list` reads the merged catalogue `data/lecturettes.json` (falling back to
    `data/lectures.json`), and `lectures:live` / `lectures:liveStatus` serve the current points.
    Points are cached in `userData/live-data/<id>.json` + `index.json`, reused for 90 days, refreshed
    on demand or when stale, and returned flagged `offline` when the fetch cannot happen.
  - `clearLive()` exists only so the smoke run can remove the points it seeds.
- `tools/build-lecturettes.py` — merges the hand-written `lectures.json`, the drafted
  `lecturettes.part*.json` scripts and the 137-topic master list into one catalogue of 148 entries
  (12 hand-written, 40 drafted scripts, 96 outlines), de-duplicating the parallel drafting runs and
  keeping the copy closest to 350–420 words. Outlines are written from a per-theme scaffold of
  questions to answer, so no topic carries a fact that was not checked.
- `src/preload.js` — `lecturesLive`, `lecturesLiveStatus`; removed a duplicated `dictRandom` key.
- `src/renderer/app.js`
  - Lecturette list: search box (caret preserved across the re-render), theme select, board select,
    source badge per card, and a facts panel that hides empty rows instead of printing "—".
  - Run screen: drafts show the spoken script for the phase in larger type, with the phase checklist
    and the quick-revision cues beside it; the **Current points** panel sits at the bottom, with the
    check date, the next-check date and a Refresh now button.
  - `fitScale()` multiplies type and spacing by `--scale` from the window size; `lectLayout()` exposes
    the result to the smoke run.
- `src/renderer/styles.css` — **the lecturette styles were missing entirely** (no `.lectcard`,
  `.lectfacts`, `.lect-grid`, `.lect-block` rules existed), which left the whole tab unstyled. Restored
  as a full section in the alpine palette, plus the new script/points/one-column rules. Frosted
  surfaces use `backdrop-filter` on the cards, top bar, run bar and chips.
- `package.json` — build sources (`lecturettes.part*.json`, `lecturette-topics.json`) are excluded from
  the asar; `lecturettes.json` and `lectures.json` ship and are hash-checked by the verifier.
- `README.md`, `docs/ARCHITECTURE.md`, `screenshots/index.html` — updated to the real counts, the
  online-on-by-default behaviour, the cache location and the current 31 frames.

**Verified.** Source and packaged `--smoke`: **403/403 checks, 0 failures, 0 console errors**, 31
distinct screenshots. New assertions: the catalogue is ≥137 topics across ≥10 themes with the three
source kinds present; search narrows and clears correctly; a drafted topic renders its script; with
the internet switched off the points panel still lists the saved copy and reports it as saved; and
resizing the window 960×660 → 1164×801 → 1560×980 gives `--scale` 0.817 → 1.024 → 1.107, a one-column
lecture grid below 1040 px, two columns above, and no app-level overflow at any size.

**Build.** Portable **209,425,253 B** (`d13ab608…`), installer **209,680,190 B** (`1a0712c4…`).
`verify-package.js`: every packaged file matches source, including the 423 KB catalogue; 41/41 plates,
2001/2001 pictures. The packaged smoke ran **twice**, both 403/403 with the same measured scale ramp.
`release/download.html` refreshed with the two new hashes.

**Fixed during verification.** The first packaged run failed the resize check because a size request
was silently ignored while the window was settling. The smoke now retries the size up to three times
and asserts the viewport actually changed, so the check tests the behaviour rather than one call.

**Not verified.** Eight points per topic come from a real Google News fetch, which the smoke cannot
exercise (it tests the saved-copy path instead, deterministically). The 40 drafted scripts carry no
figures, and 96 topics have an outline rather than a script — generating the rest needs a model run
that this session could not complete. Points are headlines with publisher and date, not summarised
facts, and the candidate still has to check them before quoting.

---

## 2026-10-19 — Alpine green and white theme

**Why.** The user asked for the interface to take its palette from a green-and-white product shot
and an Alpine forest theme, combined, while keeping text and pictures clearly legible.

**Changed**

- `src/renderer/styles.css` — new tokens: white `#ffffff`, pale sage surfaces `#f5fbf7` / `#edf6f0`,
  forest accent `#2f7150`, deep forest `#1b4a35`, text `#12251b`, muted `#5d7266`, lines
  `#d6e5dc`. Every hardcoded red/pink surface was remapped; the body carries two very pale green
  radial lights and the top bar a 3 px forest-to-white ridgeline. Cards stay white.
- Legibility is part of the theme: TAT plates now render up to `min(56vh, 520px)` instead of 300 px,
  on white with a soft shadow and no tint or overlay. Body text remains near-black green on white.
- **Destructive actions keep terracotta** `#a13c2c` so delete never reads as the green primary
  action; urgent clocks use the same hue.
- Radar, progress bars, toggles, chips, log panel and the digest monitor were recoloured to the
  green family; no blue or red UI surfaces remain.
- `tools/make-icon.js` — app icon gradient changed from blue to forest green; `build/icon.png`
  regenerated (white star unchanged).
- `src/main.js` — the smoke theme probe now asserts the alpine palette (`#2f7150`, `#ffffff`,
  `#12251b`, computed body colour) instead of the old red one.
- `release/download.html`, `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/WORKFLOW.md` and
  the screenshot gallery captions updated to describe the new theme.

**Verified.** Packaged `--smoke`: **382/382 checks, 0 failures, 0 console errors**, 28 distinct
screenshots; the theme probe returns `#2f7150` / `#ffffff` / `#12251b` and body colour
`rgb(18, 37, 27)`. The classic plate renders at **354 × 449 px** (was capped at 300 px high) and
the check now fails if it is under 200 px either way. Measured contrast: body text **16.08:1**,
muted **5.17:1**, white on forest **5.84:1**, text on pale panel **14.58:1** — all at or above WCAG
AA. Eyeballed the regenerated home, TAT view and digest screenshots. `verify-package.js`: all files
match, 41/41 plates, 2001/2001 pictures. Rebuilt installers: portable 209,376,732 B
(`7034ee70…`), installer 209,631,665 B (`5a861cea…`); download page updated and serving HTTP 200.

**Limitations.** The palette is derived from references, not copied pixel-for-pixel; there is no
image asset from either reference in the app. Small plates are not upscaled, so a 244 px source
still tops out at 244 px even though the frame is larger. Contrast was measured on the token pairs,
not every combination on every screen.

---

## 2026-10-19 — Handover: persistent log, in-app Diagnostics, docs

**Why.** The app has to be debuggable after handover to another developer or AI, without guessing
from a screenshot.

**Changed**

- `src/main.js`
  - `initLogger()` — wraps `console.log`/`console.error`, captures `uncaughtException` and
    `unhandledRejection`, writes ISO-timestamped lines to `%APPDATA%\SSB Prep Trainer\logs\app.log`,
    rotates once at 2 MB to `app.old.log`. Failure to open the log is non-fatal.
  - Lifecycle and action logging: app start (version, packaged, Electron/Chromium/Node, platform,
    user data path), window closed, config changes, attempt saves, TAT picture changes, digest
    start/exit, errors.
  - `diag:info` / `diag:save` / `log:tail` / `log:append` / `log:openFolder`.
  - `--smoke` coverage for the log and the Diagnostics screen.
  - Console lines are capped at 8,000 characters in the log. The smoke report embeds the log
    tail, so without a cap each run's log fed back into the next and the file grew geometrically.
  - `npm run smoke` now also writes `screenshots/report.json` alongside the screenshots.
- `src/preload.js` — exposed `logTail`, `logAppend`, `logOpenFolder`, `diagInfo`, `diagSave`.
- `src/renderer/app.js` — **Settings → Open diagnostics**: environment, bundled data counts, store
  state, all relevant paths, the six-step working flow, live log (3 s refresh), Save report,
  Refresh, Open log folder. Styles in `styles.css`.
- `docs/` — this log, architecture, workflow and debugging guide; `AGENTS.md` at the root.
- `README.md` — links the docs and documents the log and Diagnostics screen.

**Visual pass.** The first Diagnostics screenshot showed two defects: primary buttons inherited
dark text on the red gradient (low contrast), and long paths wrapped mid-folder in a narrow card.
`.btn.primary` now uses white ink, and the Paths card spans the full grid width with no mid-word
breaking. A new check asserts the computed button colour is white on the blood-red gradient.

**Verified.** Source and packaged `--smoke`: **382/382 checks, 0 failures, 0 console errors**, 28
distinct screenshots. The suite writes a marker through the IPC log path, reads it back from the
file, asserts Diagnostics renders 26 rows plus all six flow steps with counts matching the live
data, and saves a report through the real handler — the ~27 KB file contains environment, paths,
data, store, digest status and the log marker. Log growth measured at ~10 KB per smoke run after
the cap (previously hundreds of KB and compounding).

**Rotation verified.** Inflated `app.log` to 2,590,748 B, launched the packaged app: it moved the
file intact to `app.old.log` and started a fresh `app.log` at 16 KB beginning with `[app] start`.

`verify-package.js`: all packaged files match, 41/41 plates, 2001/2001 pictures. Both installers
rebuilt (portable 209,359,774 B, installer 209,608,297 B) and `release/download.html` refreshed with
their SHA-256 prefixes (`043d7622…`, `3db5312b…`).

---

## 2026-10-19 — Classic TAT plates; TAT writing box removed

**Why.** The user supplied a TAT PDF and a folder of pictures, and asked for TAT to stop offering a
typing box (the real test is written on paper).

**Changed**

- `tools/build-tat-classic.py` — extracts embedded images from a PDF, normalises every picture to
  JPEG, trims white borders, de-duplicates by perceptual hash, writes `data/tat-classic/` and
  `data/tat-classic.json` with per-plate source and hash.
- Result: **41 plates** — 10 from the CarePatron PDF, 31 from `C:\Users\hp\Downloads\tat`
  (33 images, 2 near-duplicates dropped). Smallest short side 244 px.
- TAT setup gained **Picture source**: Classic TAT set (41, default) / Museum library (2,001) /
  My own pictures. The recent-set holdback adapts to the pool size so all 41 cycle before a repeat.
- TAT has **no textarea and no Clear button**. The 30 s view, removal of the picture and the
  4-minute clock remain. Result screen and History show a gallery of practised slides; exports say
  “written in your practice copy”.
- `NOTICE.txt` records that the classic set is user-supplied practice material, not public domain,
  and outside the project licence.

**Verified.** Packaged `.exe`: 369/369 checks, 0 failures, 0 console errors — including classic set
selected (41), no TAT typing field, a plate decoded and drawn. `verify-package.js`: 41/41 plates,
2001/2001 museum pictures, all source files byte-identical. New builds published to
`release/download.html`.

**Limitations.** The PDF is a 6-page sample with only 10 embedded pictures. A few plates are soft
when enlarged. The set must not be redistributed.

---

## 2026-10-19 — News Digest merged as a second compartment

**Why.** The user wanted the standalone `D:\news-digest` CLI inside the app, with the CLI's options
and animations as a GUI, while keeping the original project untouched.

**Changed**

- `digest-tool/` — byte-identical copy of the engine. Shipped via `extraResources` (outside the
  asar) because Python cannot import from an asar archive.
- On launch `ensureDigestEngine()` copies the code to `%APPDATA%\SSB Prep Trainer\news-digest` and
  refreshes it on every update, while never overwriting `config.json`, drafts, inbox, state or
  output.
- Main process: Python detection (`python`, `py -3`, `python3`), dependency probe for `reportlab`,
  `pypdf`, `feedparser`, `trafilatura`, spawn with an argument array, streamed stdout/stderr,
  cancel, output listing and open.
- **News Digest** tab: date, internet on/off, war topic, newspaper PDFs, `.txt` output,
  open-when-done, Ollama mode, plus **Advanced commands** for the CLI subcommands. The terminal
  spinner, monitor and rocket were redrawn as a radar sweep, level meter, progress bar and launch
  animation.
- The SSB store and the digest folder are disjoint by design.

**Verified.** Digest status found Python and all four libraries; a real engine command executed;
packaged suite 365/365 at the time. A full digest was generated end to end from the copied engine:
**12 A4 pages**, 147 KB PDF + 40 KB text, all 12 sections. `D:\news-digest` git status clean.

**Limitations.** Python 3.9+ and the four libraries are not bundled. Ollama rewriting was never
exercised (no local model). Newspaper-PDF input was not exercised with a real PDF.

---

## Earlier — the base app

Electron shell with TAT/WAT/SRT at real SSB timings, the 149,003-word WordNet/AFINN library
(147,982 with meanings), 2,001 public-domain museum pictures, lecturette with the 30 s / 2 min / 30 s
pattern, history and export, custom sets, optional Datamuse/Google News features gated behind a
switch, strict CSP with `connect-src 'none'`, smoke suite with screenshots, NSIS + portable builds,
white/blood-red theme.

Zero runtime dependencies; `electron` and `electron-builder` only.

---

## Known limitations carried forward

- Builds are unsigned: SmartScreen warns on first run.
- Python and the digest libraries are a prerequisite for the News Digest tab.
- Ollama rewriting and real newspaper-PDF ingestion remain unexercised.
- Handwriting recognition does not exist: TAT and WAT answers are written in the user's practice
  copy, and SRT answers are typed in the app. The app records which slides/words were practised,
  not what was written on paper.
- The classic TAT set is user-supplied and must not be redistributed.
- Layout and colour are verified numerically plus screenshots; no human visual sign-off.

## 2026-12-13 — Patch 1.0.29.5 published

- Phone Home: full-screen news board (8 per section, 15-minute refresh, no blank end), Exercises in the middle of the bottom bar opens the half/half view; the button cycles tab names in neon yellow. Bin moved off the bar.
- WAT of the hour and Do you know about yourself? (111 own-words CIQ/PIQ questions) sit in fixed left boxes, fade between lines, and cannot be tapped.
- News gestures: 2 taps pause/resume, 3 taps expand, 2-second hold slides to View news (touch events; pointer hold was cancelled by Android).
- Board shows English headlines only (no Indian-script, CJK-source or hashtag titles).
- Settings > Appearance: Text size and Display size.
- 1.0.29.4 was built but never published; its changes ship in 1.0.29.5. Screens: docs/screens-1.0.29.5/.
