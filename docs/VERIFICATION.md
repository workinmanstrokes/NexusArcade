# Verification log

Evidence for the tester-fix update. Anything not actually run is marked
**pending** with the exact steps to prove it — never faked.

## Proven locally (2026-12-31, Node test runner, throwaway workspace)

`node --test tests/nexus-arcade.test.mjs` — **5/5 pass**:

1. **Sync lock** — a second trigger (`startup`) is refused while
   `scheduler` holds the lock and is told who holds it; a non-owner cannot
   release it; a lock aged past the stale threshold is taken over by the
   next trigger (`watcher`); owner release frees it.
2. **First-run config** — missing `config.local.json` reports
   `configured: false` with defaults; save/load round-trips workspace,
   GitHub username, collection dir, and sync time; pin/hide/exclude
   overrides apply (pinned first, hidden flagged, excluded dropped); a
   nonexistent workspace root is reported as a config problem.
3. **Catalog dedupe** — the same repo cloned twice (https + ssh origins)
   collapses to one entry, and the playable copy wins over the broken one.
4. **Scanner hygiene** — a static web game is `playable: true` with a
   last-updated stamp; a Unity source project is `sourceOnly: true`,
   `playable: false`.
5. **One full sync cycle** — against a throwaway workspace containing a
   clean git repo, `runDailyUpdate` persisted a timestamped history entry
   with trigger `manual-test`; because the test machine's `gh` CLI is not
   signed in, the GitHub leg recorded status `error` with the exact `gh`
   failure instead of pretending success. A second run with a nonexistent
   workspace path recorded status `error`, the reason, and left
   `lastDailyDateKey` unadvanced so the next trigger retries.

Baseline before editing: repo inventory confirmed the existing entry
points (`index.html` → `src/ui/App.jsx`, `src/server/server.js`,
`src/server/dailyUpdater.js`, `src/server/arcadeScanner.js`,
`scripts/daily-update.js`, `scripts/package-and-install.js`,
`data/daily-updates.json`); this update edits those in place and adds
`src/server/config.js`, `src/server/syncLock.js`, `scripts/install.ps1`,
`config.example.json`, and `tests/`. No files deleted. The committed
`data/daily-updates.json` (which contained personal local paths) was reset
to an empty never-run state and is now gitignored along with
`config.local.json` and `data/sync.lock.json`.

## Pending — needs the maker's Windows machine

### 1. Installer + clean-machine proof
1. On a second Windows user account (or VM), clone the repo into a renamed
   folder, e.g. `C:\Users\<other>\ArcadeTest\NexusArcade`.
2. Run `powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Install`;
   enter that account's workspace root and GitHub username.
3. Confirm `config.local.json` exists, then `-Mode Health` shows the task
   registered, startup entry present, last sync "never run", lock free.
4. Launch the app; confirm the catalog loads from the renamed workspace
   and no first-run panel appears.
5. `-Mode Disable`, confirm task + startup entry are gone via Health;
   re-install; `-Mode Uninstall -RemoveConfig`, confirm both are gone and
   config is removed.
6. Record results + date here. Any hardcoded path that breaks gets fixed
   and noted.

### 2. Full sync cycle on the real workspace
1. Note the sync feed's last-sync timestamp.
2. Push a test commit to a synced repo (and, if willing, create a
   throwaway repo under the GitHub account).
3. Force each trigger once: Run Daily Update Now (manual), log off/on
   (startup), and `schtasks /Run /TN NexusArcade-DailyUpdate` (scheduler).
   Start two at once once to see the lock refusal in the feed.
4. Confirm each run appears in the feed with timestamp, trigger, status,
   and the test commit/repo reflected; delete the throwaway repo after.
5. Record before/after timestamps here.

### 3. Stage test matrix
Record pass/fail per title — load, keyboard focus, resize, fullscreen,
open-externally fallback:

| Title | Load | Keyboard | Resize | Fullscreen | Open externally | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Hockey Arcade 2026 (`hockey-arcade-repo`) | pending | pending | pending | pending | pending | |
| Catalog entry 2 (web) | pending | pending | pending | pending | pending | |
| Catalog entry 3 (web) | pending | pending | pending | pending | pending | |
| Catalog entry 4 (native/Godot) | pending | pending | pending | pending | pending | |
| Catalog entry 5 (source-only) | pending | — | — | — | pending | expect SOURCE ONLY badge |
| Catalog entry 6 (broken, e.g. renamed folder) | pending | — | — | — | pending | expect BROKEN badge + reason |

### 4. Screenshots
Capture the split-pane arcade with a game in the stage, the sync feed, and
the first-run panel; save under `docs/screenshots/` and link them from the
README. Until then the README states screenshots are pending.

## Open questions carried forward

- Unauthenticated vs `gh`-CLI GitHub access: sync currently uses the
  signed-in `gh` CLI (no token committed). If `gh` is absent, the sync
  records a visible error rather than falling back silently.
- Which hosted titles block iframing is answered by the stage matrix
  above; blocked titles use Open externally.
