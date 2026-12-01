# SSB Prep Trainer — full audit before 1.0.29 and before selling

Date: 2026-12-01. Version audited: 1.0.29 (unreleased working tree) and the released 1.0.28 files.

How it was done: five independent reviewers each took one area and tried to break it:
- the desktop app's security, with an attacker's mindset;
- the Android app's security;
- the screen code;
- secrets, licensing, privacy and store policy;
- stress tests: 18,000 random schedules, 78 forged patch files, 85 hostile inputs, every data file.

Every important claim below was then checked by hand against the code. Each line says whether it was
**proved** (shown by running code), **read** (seen in the exact code), or **likely** (depends on
something that could not be checked here). Nothing was attacked on the internet. No secret was used
or copied.

## 1. The short answer

- **The core is solid.** The screens are well protected. No injection hole was found, every outside
  text is escaped, and links open only http(s). The phone update signature design is good. The
  timers are correct in normal use. The data files are clean: all 447 PPDT pictures match their
  checksums and there are no duplicate WAT words. The git history scan found **no leaked keys**.
- **It is not ready to sell yet.** The blockers are not code quality. They are **rights to the
  pictures**, **one inbox design that would expose users' messages**, **no privacy policy**, and an
  **unsigned Windows app**. All can be fixed; section 3 says how.
- **1.0.29 must not be built as it is.** The Android build number would go *down* (26 after 29), so
  it would not install over 1.0.28.

## 2. Fixed today (in 1.0.29, all checked)

| What was wrong | Now |
| --- | --- |
| News lines like "MATCH 93, 24 Jan 2027", "ACCUSES Israel of …" (who did it missing), "UNITED Nations" | A line always keeps the start of the headline. Scores, dates, fixtures, name fragments, shouted headlines and crime/gore headlines are skipped. Proved on 721 live headlines and on your phone. |
| What's new said 1.0.28 | 1.0.29 rows |
| **75% of WAT words never notified** (hourly slots reached only 301 of 1,204 words) | Every word comes up in turn, for every frequency (proved: 1,204 of 1,204) |
| **The same headline every hour** for anyone who opens the app often | Headlines rotate by slot, even when the plan is rebuilt (proved) |
| A phone could be **rolled back to an old patch** if its version file could not be read | Refused ("unknown-version") |
| A signed patch file still passed after its fields were retyped (e.g. `"1234567"` for 1234567) | Exact types required. Only `https://github.com/…zip` URLs allowed. |

**Also fixed later the same day (release blockers):**
- B8 version numbers (now 1.0.29 / code 30, with a build guard).
- B2: the inbox key is never published.
- The any-file read: `tat:remove` copies only the app's own pictures.
- Keys are no longer sent to the page, and settings writes are allow-listed.
- Settings are saved safely, with a `.bak`.
- Only one copy of the app runs at a time.
- Electron updated to 44.11.6; the full test passes on it.

## 3. Must fix before selling (blockers)

| # | Problem | Why it matters | What to do |
| --- | --- | --- | --- |
| B1 | **447 PPDT pictures** (including the 43 old classic TAT plates, some of them the copyrighted Murray TAT cards) ship inside every app, APK and patch. Each picture is labelled "Check rights before redistributing". *Proved.* | Selling copyrighted pictures is commercial infringement (Copyright Act 1957 s.51/s.63). Play removes apps on a complaint. | Ship only pictures you own or that are public domain: the pencil-sketch museum pictures, commissioned drawings, your own photos. Keep a list of where each picture came from. Let users import their own. |
| B2 | **Suggestion inbox key.** The design puts a GitHub token with read **and** write access into the public `pack.json`, hidden only by an XOR with a phrase that ships inside the app. *Read; recovery proved with a dummy key.* Not live yet: no key has been published. | Anyone could read and delete every user's suggestions, photos and files. That is a data breach under the DPDP Act. The in-app text says "the worst is spam", which is wrong. | Never ship a token. Use a tiny free relay (a Cloudflare Worker or Google Apps Script) that holds the key and can only *create* issues, with a size and rate limit. Do not publish an inbox key in 1.0.29. |
| B3 | **No privacy policy, consent or delete option.** Data leaves the phone (suggestions to GitHub, PPDT pictures and prompts to Gemini, your state in news searches). Aspirants can be 16–17. | DPDP Act 2023 (notice, consent, children, erasure), IT Act SPDI Rule 4, and Play's User Data policy. Gemini's terms say users must be 18+. | Publish a privacy policy page. Add a first-run notice and an age question. Allow AI only for 18+. Add "delete my data" and a contact. |
| B4 | **Unsigned Windows app** with default Electron fuses (RunAsNode, `--inspect` on, no asar integrity). *Proved from the 1.0.28 exe.* | Smart App Control blocks it even on your own PC. Paying users will not click "Run anyway". | Code-sign the exe (Azure Trusted Signing or an OV certificate). Turn the fuses off in the electron-builder config. |
| B5 | **Donate QR / UPI inside the Play app.** | Play's Payments policy allows only tax-exempt donations outside Play billing. | Remove it from the Play build, or use Play Billing "supporter" items. |
| B6 | **Content pack is not signed** (the patch file is). Whoever can write the `content` branch can change the donate QR/UPI, notices and links on every copy. *Read.* | Diverted donations, phishing notices. | Sign `pack.json` with the same key method as patches. Check every field and its size. |
| B7 | **Keys and backups.** The signing key was lost once (that is why the app id is now `…trainer2`). The patch key is one unencrypted file next to a plain-text password file. The 1.0.29 work is not committed. | Losing the key means no more updates; leaking it hands over every phone. | Make two encrypted offline backups, and keep the password apart from them. Put a passphrase on the patch key. Enrol in Play App Signing. Commit and push 1.0.29. |
| B8 | **Build number goes down.** `mobile/android.json` says versionCode 26, the shipped 1.0.28 is 29, and `prepare-android.js` writes 26. `package.json` still says 1.0.28. *Proved.* | 1.0.29 would not install over 1.0.28. If the version is not bumped, the phone refuses every patch ("needs-apk"). | Set versionCode 30 and version 1.0.29 before building. Make the script refuse a lower number. |

## 4. Security findings (pen-test view)

Most of these need a first foothold, such as a script injected into the page, which was **not** found.
They matter because they turn a small slip into a big one.

| Sev | Finding | Status |
| --- | --- | --- |
| High | **Any-file read** from the page: `tat:remove` copies any path the page names into the app folder, then `image:read` returns it (e.g. `.git-credentials`, SSH keys). | Proved with a dummy file. Fix: accept only an id and look the file up in main. |
| High | The publish token (`masterToken`) is plain text in the settings file unless the owner lock is on, and `config:get` hands all settings, including keys, to the page. | Read. Fix: strip secrets before they reach the page; encrypt with Windows DPAPI (`safeStorage`). |
| Medium | `config:set` accepts any key, so the page can wipe the owner vault or point the inbox at another repo. | Proved. Fix: allow-list keys with type and size limits. |
| Medium | Settings file is rewritten in place with no backup, so a crash or power cut mid-save wipes all attempts and the vault. No single-instance lock. | Proved. Fix: write to a temp file, then rename; keep a `.bak`; `requestSingleInstanceLock()`. |
| Medium | Owner-lock password: 6-character minimum, fast scrypt, no limit on tries. | Proved (about 80 ms per guess). Fix: 10+ characters, stronger scrypt, a delay after failures. |
| Medium | "Offline by default" is false: online is **on** by default on both PC and phone, and the News Digest goes online even with the switch off. | Read. Fix the default or the text (it matters for the privacy policy). |
| Medium | Phone backups (`allowBackup=true`, no rules) copy the Gemini key and profile to Google Drive. After the first patch (~50 MB) backups silently stop. | Read / likely. Fix: backup rules. |
| Medium | Phone patch signature is checked only in the web layer, which a patch itself can replace. | Read. Fix later: native check with the key built into the APK. |
| Medium | Saved inbox files can be `.exe` etc., written without the "downloaded from internet" mark, on the owner's PC. | Read. Fix: allow-list extensions and add Mark-of-the-Web. |
| Low | DevTools (Ctrl+Shift+I) open in the release app; renaming the exe to `*master*` opens the Owner desk. | Read. Fine while free; **never use these as a paid-feature lock**. |
| Low | No camera/microphone permission handler (Electron allows by default); loose `file:` in CSP. | Read. |
| Low | GitHub API without login: 60 requests/hour per IP. Indian mobile users share IPs, so updates and notices can silently fail. | Likely. Serve `patch.json`/`pack.json` from GitHub Pages or raw files. |
| Info | Phone notifications never open links; `javascript:`, `intent:`, `file:` and `content:` links are dropped. Capgo cloud traffic is off. Exact-alarm permission is removed. | Proved / read — **solid** |

## 5. Bugs (not security)

| Sev | Bug | Status |
| --- | --- | --- |
| Medium | **TAT: Pause → Next → Resume** gives the writing phase only the leftover viewing time (12 s instead of 4 min). | Proved. Small fix. |
| Medium | **Attempt saved twice** on a double tap at the end, and a failed save freezes the run screen. | Proved. Small fix. |
| Medium | **History and Word library cannot be opened** from any menu (only the test hooks reach them); "Open Word library" does nothing. | Read. |
| Medium | **Startup is all-or-nothing:** one optional file failing shows "Startup problem". | Read. |
| Medium | Phone storage can fill up silently: the hourly sweep stores news for ~199 topics in one localStorage key, and write errors are ignored. | Likely. |
| Medium | A lecture that finishes writing in the background replaces the one you are speaking. | Read. |
| Medium | Lecturette catalogue has 199 topics but 0 written scripts; the 12 hand-written lectures are never loaded. | Proved. |
| Medium | "Online pictures" on PC try to save inside the read-only app archive, so nothing is ever saved in the installed app. | Read. |
| Low | A strange AI reply shape crashes the PPDT review screen. | Proved. |
| Low | "Remove all sets" and "Remove uploaded pictures" have no confirm. | Read. |
| Low | A clock that was once ahead stops news/update refreshes until time catches up. | Proved. |
| Low | Phone screen can sleep during WAT/SRT (wake lock not re-requested after the app is hidden). | Read. |
| Low | Old museum code: `/s+/` deletes every letter "s" from artist names; `.` not escaped blanks titles. | Proved. One-character fixes. |
| Low | `tools/lecture-topics.js:777` missing a quote, so the lecture builder cannot run. | Proved. |
| Low | Data: ppdt-272 has no stories; 2 orphan story sets; 19 model sentences miss their WAT word; 118 SRTs end in "..". | Proved. |
| Low | The news-edition cleaner is slow (quadratic) on hostile pages; a word like "constructor" as a headline crashes de-dup. | Proved. |

## 6. Beginner mistakes vs expert mistakes

**Common beginner mistakes found here.** Easy to see once pointed out; they cause most real-world damage:
- Shipping a secret in the app and "hiding" it (B2).
- Shipping content without checking the rights (B1).
- Build numbers by hand, so they drift (B8).
- Settings saved by overwriting the only copy, with no backup (crash = data lost).
- No privacy policy; docs that say "offline by default" when it is not.
- Unsigned installer; DevTools left on; default security switches (fuses) left on.
- Missing `.catch` on promises (278 `.then` vs 40 `.catch`), so screens freeze on errors.
- Destructive buttons without a confirm; screens nobody can reach.
- One 13,000-line file; test hooks shipped to users.

**Rarer expert mistakes found here.** Subtle and found only by stress or attack testing:
- Clock-based rotation whose step shares a factor with the pool size (75% of words never shown). Fixed.
- A stateless plan rebuilt often, which resends the first item. Fixed.
- Fail-open version checks (unknown version ⇒ "anything is newer"). Fixed.
- Signing a *converted* value (`String(x)`), so retyped fields keep a valid signature. Fixed.
- Two-step file read through two "safe" handlers (copy anywhere + read inside app folder).
- Unsigned config pack next to a signed patch, so the weaker link decides.
- Native HTTP silently bypassing the page CSP on Android.
- Quadratic regexes and loops that only show up on hostile input.
- DST edge cases in schedules; `{}` used as a map, so the word "constructor" breaks it.

## 7. What is solid (held under every test)

- Screen code: **no injection** in 339 reviewed spots; `esc()` covers all five characters; notices
  use `textContent`; AI text is escaped before formatting.
- Electron window: sandbox, contextIsolation, no Node in the page, navigation blocked,
  `openExternal` http(s) only, CSP `connect-src 'none'`.
- Patch signing: P-256 over a fixed canonical form; the plugin enforces the SHA-256; a broken patch
  rolls back in 30 s; no Capgo cloud.
- Schedule: 18,000 random cases in 6 time zones, 252,165 slots: no crash, no duplicate, nothing
  outside active hours (DST days only differ by an hour).
- Data: 25 JSON files parse; 1,228 unique WAT words, each with meaning, Hindi and model sentences;
  447 pictures all match their checksums; 2,230 + 2,240 model stories, none empty or duplicated.
- **No secrets** in any commit on any branch.

## 8. What could break later (time bombs)

- **Electron 44** support ends around mid-2027. 44.8.0 also has a high advisory (fix: ≥ 44.9.1).
- **Unofficial Google endpoints** (Translate `client=gtx`, News batchexecute) can stop any day and
  are not allowed in a paid app.
- **GitHub as a server:** rate limits, 30 MB patches per user, and fine-grained tokens expire yearly
  (inbox and publish stop silently).
- **Play:** the target SDK rises every year; developer verification goes global in 2027; a
  self-update link to an APK is not allowed on Play.
- **Phones:** Xiaomi/Oppo/Vivo battery savers kill notifications of apps not opened recently; the
  plan covers 48 h only.
- **Growth:** the settings file is rewritten whole on every change; it will slow down and the
  crash-wipe risk grows.

## 9. Suggestions for the next version

**Features worth adding** (gaps in SSB coverage, in order of value):
1. **OIR test practice.** Verbal and non-verbal reasoning, timed: stage-1 screening has no practice in the app today.
2. **Full mock SSB day.** OIR → PPDT → TAT → WAT → SRT → SD in the real order and timings, with one report at the end.
3. **Self Description (SD) writer.** The five opinions (parents, teachers, friends, self, ideal) with a timer.
4. **Interview / PIQ prep.** A PIQ form that generates likely IO questions from the user's own answers.
5. **GTO guide.** PGT/HGT/command-task planners on a picture, plus GD topic cards.
6. **Progress page.** Streaks, words attempted, OLQ tags on your own responses, weak areas.
7. **Spaced repetition** for WAT words and meanings (the notification engine is ready for it).
8. **Hindi interface** (needs the string-building cleanup first).

**Code work that pays off:**
1. Split `app.js` into screen modules with a mount/unmount contract (stops timer leaks).
2. One settings schema: allow-listed keys, atomic save with backup, big data (news, Discover) moved out of settings.
3. Unit tests for the pure cores (`notify-core`, `patch-core`, edition) plus GitHub Actions running them and the smoke on each push.
4. One version number source (package.json → gradle → android.json), checked by the build.
5. Commit `android/`; keep the release script in the repo.
6. Sign `pack.json`; relay for the inbox; `safeStorage` for keys; Electron fuses on; code signing.
7. Opt-in crash reports, so you hear about bugs before users leave.

**Path to commercialising:**
1. Fix B1–B8 first; B1–B3 are legal, not technical.
2. Freemium: core practice free. Paid: a licensed picture library, mock SSB days, AI evaluation through your own server key (paid Gemini tier, 18+), progress reports.
3. Play Billing for the Play build (India's alternative-billing programme lowers fees). The PC version can use a licence key checked by a server, never by the exe name.
4. A non-affiliation line ("not linked to the SSB or the Ministry of Defence") in the listing and the app.
5. Get human review of the AI-written model answers, or label them clearly as AI-written.

Raw notes and proof scripts: `D:\Claude\work\audit-1.0.29\` (desktop, mobile, renderer, supply, stress).
