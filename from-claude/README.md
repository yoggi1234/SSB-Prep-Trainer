# From the Claude folder (marked: from Claude)

> **2027-01-02:** a wrong installer run wiped `D:\ssb prep trainer`, including the folders listed
> below. `from-claude/keys`, `work`, `ssb-notes` and the live profile in `app-data` are gone and
> were not backed up. `from-claude/app-data/SSB Prep Trainer` was recreated empty. The source
> was recovered from GitHub. See `docs/PROJECT_LOG.md`.

Freebuff moved these app items out of `D:\Claude` into `D:\ssb prep trainer\from-claude\` on
2027-01-01. They were made or kept by Claude — not by Freebuff. The rest of `from-claude/` is
gitignored (keys, build scratch, notes, app profile); only this README is committed.

| Item | What it is | Where it is now |
|------|------------|-----------------|
| `keys/` | `ssb-patch-private.pem` (phone patch signing key), `ssb-prep-trainer-release.jks` (Android release key) and its password file — never commit these | `from-claude/keys/` |
| `work/` | Build logs, APK builds, commit notes, patches, audit and helper scripts, old shortcuts, plus the `topics-db` git worktree | `from-claude/work/` |
| `ssb-notes/` | Notes and helper scripts (geodata, `work/`) | `from-claude/ssb-notes/` |
| `app-data/` | The installed app's live profile (`SSB Prep Trainer\ssb-prep-store.json`, logs, news digest, share). A junction at `D:\Claude\app-data` still points here, so the existing desktop shortcut (`--user-data-dir="D:\Claude\app-data\SSB Prep Trainer"`) keeps working without any change. | `from-claude/app-data/` |

Old path to new path (active references were updated):

- `D:\Claude\keys\ssb-patch-private.pem` → `from-claude\keys\ssb-patch-private.pem`
- `D:\Claude\work\patches` → `from-claude\work\patches`
- `D:\Claude\work\topics-db` → `from-claude\work\topics-db` (git worktree repaired with `git worktree repair`)

Not moved (not app files): `D:\Claude\tools` (Node, Java, Android SDK), `D:\Claude\cache`
(build caches), `D:\Claude\env.ps1` (toolchain environment script) and
`D:\Claude\claude-chats-notes-code-2026-11-26.zip` (Claude chat archive, 1.6 GB).
