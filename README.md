# NexusArcade — your own Windows workspace arcade, auto-synced from your GitHub

> A personal, local game launcher and catalog for one maker's Windows
> workspace. This is **not** any of the unrelated commercial products also
> called "Nexus Arcade" / "Arcade Nexus" — this one only catalogs games and
> apps that already exist on your PC and in your own GitHub account.

NexusArcade discovers playable games and interactive apps in a configured
workspace folder, plays web titles directly inside the right-pane stage
(native/Godot/Unity titles dock in the desktop app), and syncs daily with
new repositories and commits from your configured GitHub account.

## Requirements

- Windows 10/11 (the scheduled-task/startup sync and native docking are
  Windows features; the catalog server itself is plain Node).
- Node.js 18+ on PATH.
- Git, and the GitHub CLI (`gh`) signed in (`gh auth login`) for the daily
  GitHub sync. No token is stored in this repo or in the config file.
- Optional: Unity/Godot installs for building or docking those projects.

## Install (one script)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Install
```

The installer prompts for your workspace root and GitHub username, writes
`config.local.json` (machine-local, gitignored — see
`config.example.json` for the shape), registers the
`NexusArcade-DailyUpdate` scheduled task, and adds a Startup sync entry.
Other modes:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Health     # report config, task, last sync, lock
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Disable    # remove task + startup entry, keep config/data
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Uninstall -RemoveConfig
```

If you skip the installer, first launch shows a first-run setup panel for
the same two settings. Nothing machine-specific is hardcoded: workspace
root, GitHub username, collection folder, and sync time all come from
`config.local.json`.

## Controls

- Click a catalog entry on the left to play it in the right-pane stage.
- Stage header: aspect (Fill / 16:9 / Mobile), fullscreen expand, restart,
  auto-reload toggle, **Open externally** (always available fallback when a
  title will not embed), **Pin** / **Hide** (persisted in
  `config.local.json`, survive every sync).
- Catalog entries are badged **PINNED**, **HIDDEN**, **BROKEN** (launch
  target missing, with the reason), or **SOURCE ONLY** (needs a build or
  export before it can play). Last-updated time shows on every entry.
- The top-bar sync pill opens the sync feed: last-sync timestamp, trigger
  source (scheduler / startup / watcher / manual), status, error state,
  lock holder, and history.

## How sync works (and how it fails visibly)

Three triggers — the scheduled task, the startup entry, and the in-app
24h watcher, plus manual runs — all funnel through **one sync lock**
(`data/sync.lock.json`, stale-lock recovery after `staleLockMinutes`), so
they cannot run concurrently. Every run persists a timestamped result with
its trigger, status, and any errors to `data/daily-updates.json` (also
gitignored, since history can contain local paths) and shows it in the
sync feed. A failed sync does **not** mark the day as done, so the next
trigger retries instead of going silently stale.

## Screenshots

Pending — no screenshots are committed yet. Capture steps are listed in
[docs/VERIFICATION.md](docs/VERIFICATION.md); placeholder or mock images
are deliberately not shipped.

## Proven vs claimed

| Claim | Status |
| --- | --- |
| Split-pane catalog + stage, workspace discovery, spotlight, sync feed | Existing behavior, preserved in this update |
| First-run config replaces hardcoded machine paths | Implemented (`config.example.json`, `src/server/config.js`); unit-tested, clean-machine/second-user run still pending |
| Single sync lock across scheduler/startup/watcher/manual | Implemented (`src/server/syncLock.js`); unit-tested incl. stale takeover |
| Timestamped last-sync, trigger, visible error state | Implemented; proven in a local throwaway-workspace sync incl. a forced error (see VERIFICATION.md) |
| One installer with health/disable/uninstall | Implemented (`scripts/install.ps1`); **not yet run on Windows** — pending |
| Catalog hygiene: playable/source-only, last-updated, broken state, dedupe, pin/hide | Implemented; unit-tested |
| Open-externally fallback in stage and error state | Implemented; real-title stage matrix pending |
| Stage test matrix (Hockey Arcade 2026 + 5 titles: load, keyboard, resize, fullscreen) | **Pending** — needs the maker's Windows machine; table in VERIFICATION.md |
| Clean-machine install proof | **Pending** — needs a VM or second machine/user |
| Daily sync proven end-to-end on the real workspace | **Pending** — one recorded run exists from before this update; re-prove after installing |

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for evidence and the exact
steps for everything still pending.
