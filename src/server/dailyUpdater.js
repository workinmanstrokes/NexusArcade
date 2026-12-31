import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acquireSyncLock, releaseSyncLock, readLock } from './syncLock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(APP_ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'daily-updates.json');

// Skip non-playable raw dumps or repos mapped to custom local names
const SKIP_GH_REPOS = new Set(['qa-logs', 'Squadmind']);
const KNOWN_LOCAL_REPO_ALIASES = new Set([
  'bronze-and-blood',
  'comanche-rpg',
  'diddlers-forge',
  'diddlersFreq0ff',
  'final-cast',
  'hockey-arcade',
  'NHL94-Remake',
  'resale-hub',
  'SquadMind_Core_Rebuild',
  'squadmind-learn',
  'card-scanner',
  'dirttrack',
  'fishing-almanac',
  'hunterduel',
  'brainrot-aura-rush',
  'drag-racing-game',
  'paydirt-soil-assay',
  'neon-chop-shop',
  'argggghon'
]);

export function getTodayDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getNextDailyIso(syncTime = '09:00') {
  const [hh, mm] = /^\d{2}:\d{2}$/.test(syncTime || '')
    ? syncTime.split(':').map(Number)
    : [9, 0];
  const now = new Date();
  const next = new Date(now);
  next.setHours(hh, mm, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.toISOString();
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function computeDailySpotlight(catalog, dateKey = getTodayDateKey()) {
  if (!catalog || catalog.length === 0) return [];
  const seed = hashSeed(dateKey);
  const pool = [...catalog];
  const picks = [];

  // Always spotlight Hockey Arcade 2026 or any title updated today, plus 3 deterministic daily picks
  const hockey = pool.find((i) => i.folderName === 'hockey-arcade-repo');
  if (hockey) picks.push(hockey.id);

  const nonHockey = pool.filter((i) => i.folderName !== 'hockey-arcade-repo');
  for (let slot = 0; slot < 5 && picks.length < 4 && nonHockey.length > 0; slot++) {
    const idx = (seed + slot * 7919) % nonHockey.length;
    const candidate = nonHockey[idx];
    if (candidate && !picks.includes(candidate.id)) {
      picks.push(candidate.id);
    }
  }
  return picks;
}

export function loadDailyState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      return {
        lastDailyDateKey: parsed.lastDailyDateKey || null,
        lastDailyRunIso: parsed.lastDailyRunIso || null,
        lastDailyRunMs: parsed.lastDailyRunMs || 0,
        nextScheduledIso: getNextDailyIso(),
        totalRuns: parsed.totalRuns || 0,
        taskScheduled: Boolean(parsed.taskScheduled),
        lastSyncAt: parsed.lastSyncAt || parsed.lastDailyRunIso || null,
        lastSuccessAt: parsed.lastSuccessAt || null,
        lastTrigger: parsed.lastTrigger || null,
        status: parsed.status || (parsed.lastDailyRunIso ? 'ok' : 'never-run'),
        error: parsed.error || null,
        lock: readLock(),
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 30) : []
      };
    }
  } catch {}
  return {
    lastDailyDateKey: null,
    lastDailyRunIso: null,
    lastDailyRunMs: 0,
    nextScheduledIso: getNextDailyIso(),
    totalRuns: 0,
    taskScheduled: false,
    lastSyncAt: null,
    lastSuccessAt: null,
    lastTrigger: null,
    status: 'never-run',
    error: null,
    lock: readLock(),
    history: []
  };
}

export function saveDailyState(state, syncTime) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  state.nextScheduledIso = getNextDailyIso(syncTime);
  const { lock, ...persisted } = state;
  state = persisted;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function execAsync(cmd, args, cwd, timeoutMs = 90000) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      shell: cmd.endsWith('.cmd')
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      resolve({ ok: false, stdout, stderr: stderr + '\nTimeout' });
    }, timeoutMs);
    proc.stdout?.on('data', (d) => (stdout += d.toString()));
    proc.stderr?.on('data', (d) => (stderr += d.toString()));
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout: '', stderr: err.message });
    });
  });
}

// Register Windows Scheduled Task so NexusArcade syncs daily even if closed!
export async function ensureWindowsDailyTaskRegistered(syncTime = '09:00') {
  if (process.platform !== 'win32') return false;
  const scriptPath = path.join(APP_ROOT, 'scripts', 'daily-update.js');
  if (!fs.existsSync(scriptPath)) return false;

  const nodeExe = process.execPath.toLowerCase().includes('nexusarcade.exe')
    ? 'node'
    : process.execPath;
  const tr = `"${nodeExe}" "${scriptPath}"`;

  const res = await execAsync(
    'schtasks.exe',
    [
      '/Create',
      '/SC',
      'DAILY',
      '/TN',
      'NexusArcade-DailyUpdate',
      '/TR',
      tr,
      '/ST',
      /^\d{2}:\d{2}$/.test(syncTime || '') ? syncTime : '09:00',
      '/F'
    ],
    APP_ROOT,
    15000
  );
  return res.ok;
}

function collectLocalGitDirs(workspaceRoot, collectionDirName) {
  const gitDirs = [];
  const rootsToScan = [workspaceRoot, path.join(workspaceRoot, collectionDirName)];

  for (const base of rootsToScan) {
    if (!fs.existsSync(base)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      if (d.name === 'NexusArcade' || d.name === 'NexusForge' || d.name === 'node_modules') continue;
      const full = path.join(base, d.name);
      if (fs.existsSync(path.join(full, '.git'))) {
        gitDirs.push(full);
      }
    }
  }
  return gitDirs;
}

async function maybeBuildProject(dirPath) {
  const pkgPath = path.join(dirPath, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    return false;
  }
  if (!pkg?.scripts?.build) return false;
  const hasVite =
    fs.existsSync(path.join(dirPath, 'vite.config.js')) ||
    fs.existsSync(path.join(dirPath, 'vite.config.ts')) ||
    Boolean(pkg.devDependencies?.vite || pkg.dependencies?.vite);
  if (!hasVite) return false;

  if (!fs.existsSync(path.join(dirPath, 'node_modules'))) {
    await execAsync('npm.cmd', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], dirPath, 120000);
    const esb = path.join(dirPath, 'node_modules', 'esbuild', 'install.js');
    if (fs.existsSync(esb)) {
      await execAsync('node', [esb], dirPath, 45000);
    }
  }

  const out = await execAsync('npx.cmd', ['vite', 'build', '--base', './'], dirPath, 120000);
  return out.ok;
}

async function runDailyUpdateInner({
  workspaceRoot = os.homedir(),
  trigger = 'scheduled-daily',
  githubUsername = 'workinmanstrokes',
  collectionDirName = githubUsername,
  syncTime = '09:00',
  problems = [],
  onProgress = () => {}
} = {}) {
  const state = loadDailyState();
  const startedMs = Date.now();
  const dateKey = getTodayDateKey();

  const errors = [...problems];
  const wmsDir = path.join(workspaceRoot, collectionDirName);
  if (!fs.existsSync(workspaceRoot)) {
    errors.push(`Workspace root does not exist: ${workspaceRoot}`);
  } else {
    fs.mkdirSync(wmsDir, { recursive: true });
  }

  const newReposCloned = [];
  const updatedRepos = [];
  const rebuiltRepos = [];

  onProgress({ step: 'discover', message: `Checking github.com/${githubUsername} for new games & apps...` });

  // 1. Discover & clone any brand-new repos published on the configured GitHub account
  const ghOut = await execAsync(
    'gh',
    ['repo', 'list', githubUsername, '--limit', '200', '--json', 'name,url,description,pushedAt'],
    workspaceRoot,
    25000
  );

  if (ghOut.ok && ghOut.stdout) {
    try {
      const remoteRepos = JSON.parse(ghOut.stdout);
      const localGitDirs = collectLocalGitDirs(workspaceRoot, collectionDirName);
      const existingRemoteSlugs = new Set();
      for (const gd of localGitDirs) {
        try {
          const cfg = fs.readFileSync(path.join(gd, '.git', 'config'), 'utf8');
          const m = cfg.match(new RegExp(`${githubUsername}/([^.\\s/]+)(?:\\.git)?`, 'i'));
          if (m) existingRemoteSlugs.add(m[1].toLowerCase());
        } catch {}
      }

      for (const r of remoteRepos) {
        if (SKIP_GH_REPOS.has(r.name)) continue;
        if (KNOWN_LOCAL_REPO_ALIASES.has(r.name)) continue;
        if (existingRemoteSlugs.has(r.name.toLowerCase())) continue;

        const targetDir = path.join(wmsDir, r.name);
        if (fs.existsSync(targetDir)) continue;

        onProgress({ step: 'clone', message: `Cloning new ${githubUsername} title: ${r.name}...` });
        const cloneRes = await execAsync(
          'git',
          ['clone', '--depth', '1', `${r.url}.git`, targetDir],
          wmsDir,
          90000
        );
        if (cloneRes.ok) {
          newReposCloned.push({ name: r.name, description: r.description || '' });
          const built = await maybeBuildProject(targetDir);
          if (built) rebuiltRepos.push(r.name);
        }
      }
    } catch (err) {
      errors.push(`Could not parse GitHub repo list: ${err.message}`);
    }
  } else if (fs.existsSync(workspaceRoot)) {
    errors.push(
      `GitHub repo list failed (is the gh CLI installed and signed in?): ${(ghOut.stderr || 'unknown error').slice(0, 300)}`
    );
  }

  // 2. Pull latest commits across all clean local git repositories
  const allGitDirs = fs.existsSync(workspaceRoot) ? collectLocalGitDirs(workspaceRoot, collectionDirName) : [];
  let checkedCount = 0;

  for (const repoPath of allGitDirs) {
    checkedCount++;
    const repoName = path.basename(repoPath);

    // Check if working tree is clean so we never clobber local in-progress edits
    const statusOut = await execAsync('git', ['status', '--porcelain'], repoPath, 10000);
    if (!statusOut.ok || statusOut.stdout.length > 0) {
      continue;
    }

    onProgress({
      step: 'pull',
      message: `Checking daily updates (${checkedCount}/${allGitDirs.length}): ${repoName}...`
    });

    const beforeSha = (await execAsync('git', ['rev-parse', 'HEAD'], repoPath, 8000)).stdout;
    const pullRes = await execAsync('git', ['pull', '--ff-only', '--quiet'], repoPath, 35000);
    if (!pullRes.ok) continue;

    const afterSha = (await execAsync('git', ['rev-parse', 'HEAD'], repoPath, 8000)).stdout;
    if (beforeSha && afterSha && beforeSha !== afterSha) {
      const logOut = await execAsync(
        'git',
        ['log', `${beforeSha}..${afterSha}`, '--oneline', '-n', '5'],
        repoPath,
        8000
      );
      const commits = logOut.stdout
        ? logOut.stdout.split(/\r?\n/).filter(Boolean)
        : ['Updated to latest commit'];

      updatedRepos.push({ name: repoName, path: repoPath, commits });
      const built = await maybeBuildProject(repoPath);
      if (built) rebuiltRepos.push(repoName);
    }
  }

  // 3. Ensure Windows Daily Scheduled Task is registered
  const taskOk = await ensureWindowsDailyTaskRegistered(syncTime);

  const summary =
    newReposCloned.length === 0 && updatedRepos.length === 0
      ? `Checked ${checkedCount} repositories — all games & apps are on the latest ${dateKey} build.`
      : `Added ${newReposCloned.length} new repo(s) and updated ${updatedRepos.length} title(s) (${rebuiltRepos.length} web bundle(s) rebuilt).`;

  const status = errors.length ? 'error' : 'ok';
  const entry = {
    id: `sync-${startedMs}`,
    dateKey,
    timestampIso: new Date().toISOString(),
    durationMs: Date.now() - startedMs,
    trigger,
    status,
    errors,
    totalChecked: checkedCount,
    newReposCloned,
    updatedRepos,
    rebuiltRepos,
    summary: errors.length ? `${summary} Sync errors: ${errors.join(' ')}` : summary
  };

  // A failed sync must not mark today as done: lastDailyDateKey only
  // advances on success, so the next trigger retries and the error stays
  // visible in the feed instead of going silently stale.
  if (status === 'ok') {
    state.lastDailyDateKey = dateKey;
    state.lastSuccessAt = entry.timestampIso;
  }
  state.lastDailyRunIso = entry.timestampIso;
  state.lastDailyRunMs = Date.now();
  state.lastSyncAt = entry.timestampIso;
  state.lastTrigger = trigger;
  state.status = status;
  state.error = errors.length ? errors.join(' ') : null;
  state.totalRuns = (state.totalRuns || 0) + 1;
  state.taskScheduled = taskOk || state.taskScheduled;
  state.history = [entry, ...(state.history || [])].slice(0, 30);

  saveDailyState(state, syncTime);
  return { state: loadDailyState(), entry };
}

// Public entry point: every trigger (Task Scheduler, startup, watcher,
// manual UI) funnels through the single sync lock. A concurrent trigger
// gets { alreadyRunning: true, heldBy } and does not start a second sync.
export async function runDailyUpdate(options = {}) {
  const lock = acquireSyncLock({
    trigger: options.trigger || 'scheduled-daily',
    staleMinutes: options.staleLockMinutes || 120,
    lockFile: options.lockFile
  });
  if (!lock.acquired) {
    return { state: loadDailyState(), entry: null, alreadyRunning: true, heldBy: lock.heldBy };
  }
  try {
    return await runDailyUpdateInner(options);
  } finally {
    releaseSyncLock(lock.token, options.lockFile);
  }
}
