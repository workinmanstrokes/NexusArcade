import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import chokidar from 'chokidar';
import { scanAllPlayables, inspectPlayableCandidate } from './arcadeScanner.js';
import {
  loadDailyState,
  runDailyUpdate,
  getTodayDateKey,
  computeDailySpotlight,
  ensureWindowsDailyTaskRegistered
} from './dailyUpdater.js';
import {
  loadConfig,
  saveConfig,
  configProblems,
  applyOverrides,
  setOverride
} from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..', '..');
export const ARCADE_PORT = Number(process.env.NEXUS_ARCADE_PORT || 4790);

function findUnityEditorExe() {
  const hubBase = 'C:\\Program Files\\Unity\\Hub\\Editor';
  if (!fs.existsSync(hubBase)) return null;
  const versions = fs
    .readdirSync(hubBase)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const exe = path.join(hubBase, v, 'Editor', 'Unity.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

function runCommandAsync(cmd, args, cwd, timeoutMs = 180000) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      shell: cmd.endsWith('.cmd') || cmd === 'npm'
    });
    let output = '';
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      resolve({ ok: false, output: output + '\nTimed out.' });
    }, timeoutMs);
    proc.stdout?.on('data', (d) => (output += d.toString()));
    proc.stderr?.on('data', (d) => (output += d.toString()));
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output });
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, output: err.message });
    });
  });
}

async function waitForHttpReady(url, maxWaitMs = 16000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (res.status < 500) return true;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  return false;
}

export async function checkExistingArcadeServer(port = ARCADE_PORT) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500)
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.service === 'nexus-arcade') return data;
  } catch {
    // not running
  }
  return null;
}

export async function startArcadeServer(port = ARCADE_PORT) {
  const existing = await checkExistingArcadeServer(port);
  if (existing) {
    return { reused: true, port, url: `http://127.0.0.1:${port}` };
  }

  // Machine-specific settings come from config.local.json (first-run
  // setup), never from hardcoded paths. See config.example.json.
  let { config, configured, configFile, error: configError } = loadConfig();
  const scanOptions = () => ({
    githubUsername: config.githubUsername,
    collectionDirName: config.collectionDirName
  });
  const workspaceRoot = config.workspaceRoot;
  let catalog = applyOverrides(scanAllPlayables(workspaceRoot, scanOptions()), config);
  const managedServers = new Map(); // itemId -> ChildProcess
  const updateDebouncers = new Map();
  let dailyRunning = false;
  let dailyProgressMsg = '';

  const app = express();
  app.use(cors());
  app.use(express.json());

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (type, payload) => {
    const msg = JSON.stringify({ type, payload, ts: new Date().toISOString() });
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(msg);
    }
  };

  function getItem(id) {
    return catalog.find((c) => c.id === id) || null;
  }

  function rescanCatalog(highlightPaths = new Set()) {
    const prevMap = new Map(catalog.map((c) => [c.id, c]));
    catalog = applyOverrides(scanAllPlayables(workspaceRoot, scanOptions()), config).map((item) => {
      const old = prevMap.get(item.id);
      const isHighlighted = highlightPaths.has(path.resolve(item.path).toLowerCase());
      return {
        ...item,
        updateCount: (old?.updateCount || 0) + (isHighlighted ? 1 : 0),
        justUpdatedAt: isHighlighted ? Date.now() : old?.justUpdatedAt || null
      };
    });
    broadcast('catalog:rescan', catalog);
    return catalog;
  }

  async function triggerDailyUpdateFlow(trigger = 'manual') {
    if (dailyRunning) {
      return { ok: false, alreadyRunning: true, state: loadDailyState() };
    }
    dailyRunning = true;
    dailyProgressMsg = 'Starting daily arcade sync...';
    broadcast('daily:started', { trigger });

    try {
      const { state, entry, alreadyRunning, heldBy } = await runDailyUpdate({
        workspaceRoot,
        trigger,
        githubUsername: config.githubUsername,
        collectionDirName: config.collectionDirName,
        syncTime: config.syncTime,
        staleLockMinutes: config.staleLockMinutes,
        problems: configProblems(config),
        onProgress: (p) => {
          dailyProgressMsg = p.message;
          broadcast('daily:progress', p);
        }
      });

      if (alreadyRunning) {
        dailyRunning = false;
        dailyProgressMsg = '';
        return { ok: false, alreadyRunning: true, heldBy, state };
      }

      const changedPaths = new Set([
        ...entry.updatedRepos.map((u) => path.resolve(u.path).toLowerCase()),
        ...entry.newReposCloned.map((n) =>
          path.resolve(workspaceRoot, config.collectionDirName, n.name).toLowerCase()
        )
      ]);
      rescanCatalog(changedPaths);

      dailyRunning = false;
      dailyProgressMsg = '';
      const payload = {
        state,
        entry,
        todayDateKey: getTodayDateKey(),
        spotlightIds: computeDailySpotlight(catalog)
      };
      broadcast('daily:completed', payload);
      return { ok: true, ...payload };
    } catch (err) {
      dailyRunning = false;
      dailyProgressMsg = '';
      broadcast('daily:error', { error: err.message });
      return { ok: false, error: err.message };
    }
  }

  // --- AUTOMATIC DAILY SCHEDULER (Startup Check + 30-Minute Date Rollover Watcher + Windows Task) ---
  ensureWindowsDailyTaskRegistered(config.syncTime).catch(() => {});

  const bootState = loadDailyState();
  if (bootState.lastDailyDateKey !== getTodayDateKey()) {
    setTimeout(() => {
      triggerDailyUpdateFlow('daily-auto-startup').catch(() => {});
    }, 4500);
  }

  const dailyInterval = setInterval(() => {
    const st = loadDailyState();
    const today = getTodayDateKey();
    const over24h = Date.now() - (st.lastDailyRunMs || 0) >= 24 * 3600 * 1000;
    if (st.lastDailyDateKey !== today || over24h) {
      triggerDailyUpdateFlow('daily-auto-schedule').catch(() => {});
    }
  }, 30 * 60 * 1000);

  // --- LIVE WORKSPACE WATCHER (Updates Arcade Whenever Any Game or App Updates!) ---
  const watcher = chokidar.watch(
    [workspaceRoot, path.join(workspaceRoot, config.collectionDirName)],
    {
      ignoreInitial: true,
      persistent: true,
      depth: 3,
      ignored: (fp) => {
        const n = fp.replace(/\\/g, '/');
        return (
          n.includes('/AppData/') ||
          n.includes('/OneDrive/') ||
          n.includes('/node_modules/') ||
          n.includes('/.git/') ||
          n.includes('/Library/') ||
          n.includes('/Temp/') ||
          n.includes('/Logs/') ||
          n.includes('/Obj/') ||
          n.includes('/.godot/') ||
          n.includes('/__pycache__/') ||
          n.includes('/NexusForge/') ||
          n.includes('/NexusArcade/') ||
          n.includes('/Downloads/')
        );
      }
    }
  );

  const handleWorkspaceChange = (changedFile) => {
    const normChanged = path.resolve(changedFile);

    const matched = catalog.find((item) =>
      normChanged.toLowerCase().startsWith(path.resolve(item.path).toLowerCase() + path.sep)
    );

    if (matched) {
      if (matched.rebuilding) return;

      if (updateDebouncers.has(matched.id)) {
        clearTimeout(updateDebouncers.get(matched.id));
      }
      updateDebouncers.set(
        matched.id,
        setTimeout(async () => {
          updateDebouncers.delete(matched.id);
          await refreshUpdatedItem(matched, normChanged);
        }, 1600)
      );
    } else {
      const wmsPrefix = path.join(workspaceRoot, config.collectionDirName) + path.sep;
      let candidateDir = null;
      if (normChanged.toLowerCase().startsWith(wmsPrefix.toLowerCase())) {
        const rel = path.relative(path.join(workspaceRoot, config.collectionDirName), normChanged);
        const sub = rel.split(path.sep)[0];
        if (sub && !sub.startsWith('.')) {
          candidateDir = path.join(workspaceRoot, config.collectionDirName, sub);
        }
      } else {
        const rel = path.relative(workspaceRoot, normChanged);
        const topFolder = rel.split(path.sep)[0];
        if (topFolder && !topFolder.startsWith('.')) {
          candidateDir = path.join(workspaceRoot, topFolder);
        }
      }
      if (!candidateDir) return;

      const debounceKey = `new:${candidateDir}`;
      if (updateDebouncers.has(debounceKey)) clearTimeout(updateDebouncers.get(debounceKey));
      updateDebouncers.set(
        debounceKey,
        setTimeout(() => {
          updateDebouncers.delete(debounceKey);
          const inspected = inspectPlayableCandidate(candidateDir, scanOptions());
          if (inspected && !catalog.some((c) => c.id === inspected.id)) {
            inspected.justUpdatedAt = Date.now();
            catalog.unshift(inspected);
            broadcast('catalog:added', inspected);
          }
        }, 2000)
      );
    }
  };

  async function refreshUpdatedItem(item, changedFile) {
    const prevCount = (item.updateCount || 0) + 1;
    item.rebuilding = true;
    broadcast('item:updating', { id: item.id, file: path.basename(changedFile) });

    const inDist =
      item.webRoot &&
      item.webRoot !== item.path &&
      changedFile.toLowerCase().startsWith(item.webRoot.toLowerCase());

    if (item.buildCommand && !inDist) {
      await runCommandAsync('npm.cmd', ['run', 'build'], item.path, 120000);
    }

    if (managedServers.has(item.id)) {
      const oldProc = managedServers.get(item.id);
      try {
        oldProc.kill();
      } catch {}
      managedServers.delete(item.id);
      if (item.serverConfig) {
        startManagedItemServer(item);
      }
    }

    const refreshed = inspectPlayableCandidate(item.path, scanOptions());
    if (refreshed) {
      refreshed.updateCount = prevCount;
      refreshed.justUpdatedAt = Date.now();
      refreshed.rebuilding = false;
      const idx = catalog.findIndex((c) => c.id === item.id);
      if (idx >= 0) catalog[idx] = refreshed;
      broadcast('item:updated', refreshed);
    } else {
      item.rebuilding = false;
    }
  }

  watcher.on('change', handleWorkspaceChange);
  watcher.on('add', handleWorkspaceChange);

  function startManagedItemServer(item) {
    if (!item.serverConfig) return;
    if (managedServers.has(item.id)) return;
    const proc = spawn(item.serverConfig.cmd, item.serverConfig.args || [], {
      cwd: item.path,
      windowsHide: true,
      shell: item.serverConfig.cmd.endsWith('.cmd')
    });
    proc.on('exit', () => {
      if (managedServers.get(item.id) === proc) {
        managedServers.delete(item.id);
      }
    });
    managedServers.set(item.id, proc);
  }

  // --- API ENDPOINTS ---

  app.get('/api/health', (_req, res) => {
    const sync = loadDailyState();
    res.json({
      ok: true,
      service: 'nexus-arcade',
      count: catalog.length,
      configured,
      configError,
      configProblems: configProblems(config),
      sync: {
        status: sync.status,
        lastSyncAt: sync.lastSyncAt,
        lastSuccessAt: sync.lastSuccessAt,
        lastTrigger: sync.lastTrigger,
        error: sync.error,
        lock: sync.lock
      }
    });
  });

  app.get('/api/config', (_req, res) => {
    res.json({ ok: true, configured, configFile, configError, config, problems: configProblems(config) });
  });

  app.post('/api/config', (req, res) => {
    try {
      config = saveConfig({ ...config, ...(req.body || {}) });
      configured = true;
      configError = null;
      rescanCatalog();
      ensureWindowsDailyTaskRegistered(config.syncTime).catch(() => {});
      res.json({ ok: true, configured, config, problems: configProblems(config), items: catalog });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/items/:id/override', (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Title not found' });
    const { kind, enabled } = req.body || {};
    try {
      config = setOverride(config, kind, item.folderName, Boolean(enabled));
      catalog = applyOverrides(catalog, config);
      broadcast('catalog:rescan', catalog);
      res.json({ ok: true, items: catalog, overrides: config.overrides });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/items/:id/open-external', async (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Title not found' });
    const target =
      item.playType && item.playType.startsWith('web')
        ? `http://127.0.0.1:${port}/play/${item.id}/`
        : item.path;
    const opener =
      process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', target]]
        : process.platform === 'darwin'
          ? ['open', [target]]
          : ['xdg-open', [target]];
    try {
      spawn(opener[0], opener[1], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      res.json({ ok: true, target });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message, target });
    }
  });

  app.get('/api/catalog', (_req, res) => {
    res.json({
      ok: true,
      configured,
      githubUsername: config.githubUsername,
      items: catalog,
      spotlightIds: computeDailySpotlight(catalog),
      todayDateKey: getTodayDateKey()
    });
  });

  app.get('/api/daily-update/status', (_req, res) => {
    const state = loadDailyState();
    res.json({
      ok: true,
      running: dailyRunning,
      progressMessage: dailyProgressMsg,
      todayDateKey: getTodayDateKey(),
      upToDateToday: state.lastDailyDateKey === getTodayDateKey(),
      spotlightIds: computeDailySpotlight(catalog),
      state
    });
  });

  app.post('/api/daily-update/run', async (req, res) => {
    const trigger = req.body?.trigger || 'manual-ui';
    const result = await triggerDailyUpdateFlow(trigger);
    res.json(result);
  });

  app.post('/api/rescan', (_req, res) => {
    rescanCatalog();
    res.json({ ok: true, items: catalog, spotlightIds: computeDailySpotlight(catalog) });
  });

  app.get('/icon/:id', (req, res) => {
    const item = getItem(req.params.id);
    if (!item?.iconFile || !fs.existsSync(item.iconFile)) {
      return res.status(404).end();
    }
    res.sendFile(item.iconFile);
  });

  app.post('/api/items/:id/prepare', async (req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).json({ ok: false, error: 'Title not found' });

    if (item.broken) {
      return res.status(400).json({
        ok: false,
        broken: true,
        error: item.brokenReason || 'This entry is broken.',
        openExternal: true
      });
    }

    if (item.playType === 'web-static') {
      const v = `${item.lastUpdatedMs}_${item.updateCount || 0}`;
      return res.json({
        ok: true,
        mode: 'iframe',
        playUrl: `/play/${item.id}/?v=${v}`
      });
    }

    if (item.playType === 'web-static-needs-build') {
      item.rebuilding = true;
      broadcast('item:updating', { id: item.id, file: 'dist build' });
      if (!fs.existsSync(path.join(item.path, 'node_modules'))) {
        await runCommandAsync('npm.cmd', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], item.path, 120000);
        const esb = path.join(item.path, 'node_modules', 'esbuild', 'install.js');
        if (fs.existsSync(esb)) await runCommandAsync('node', [esb], item.path, 45000);
      }
      const buildOut = await runCommandAsync('npx.cmd', ['vite', 'build', '--base', './'], item.path, 120000);
      const refreshed = inspectPlayableCandidate(item.path, scanOptions());
      if (refreshed) {
        const idx = catalog.findIndex((c) => c.id === item.id);
        if (idx >= 0) catalog[idx] = refreshed;
      }
      if (!buildOut.ok || !refreshed?.webRoot) {
        item.rebuilding = false;
        return res.status(400).json({ ok: false, error: 'Failed building web bundle', log: buildOut.output });
      }
      return res.json({
        ok: true,
        mode: 'iframe',
        playUrl: `/play/${refreshed.id}/?v=${Date.now()}`
      });
    }

    if (item.playType === 'web-server' && item.serverConfig) {
      const alreadyUp = await waitForHttpReady(item.serverConfig.url, 900);
      if (!alreadyUp) {
        startManagedItemServer(item);
        const ready = await waitForHttpReady(item.serverConfig.url, 22000);
        if (!ready) {
          return res.status(500).json({
            ok: false,
            error: `Timed out waiting for ${item.title} server on ${item.serverConfig.url}`
          });
        }
      }
      return res.json({
        ok: true,
        mode: 'iframe',
        playUrl: item.serverConfig.url
      });
    }

    if (item.playType === 'godot-docked' || item.playType === 'native-docked') {
      return res.json({
        ok: true,
        mode: 'native-docked',
        item
      });
    }

    if (item.playType === 'unity-source') {
      return res.json({
        ok: true,
        mode: 'unity-needs-build',
        item
      });
    }

    return res.status(400).json({ ok: false, error: 'Unsupported play mode' });
  });

  app.post('/api/items/:id/build-unity', async (req, res) => {
    const item = getItem(req.params.id);
    if (!item || !item.hasUnity) {
      return res.status(400).json({ ok: false, error: 'Not a Unity project' });
    }
    if (fs.existsSync(path.join(item.path, 'Temp', 'UnityLockfile'))) {
      return res.status(400).json({
        ok: false,
        error: 'Close this project in Unity Editor first so NexusArcade can export its playable binary.'
      });
    }
    const unityExe = findUnityEditorExe();
    if (!unityExe) {
      return res.status(400).json({ ok: false, error: 'Unity Editor not found on PC.' });
    }

    const editorDir = path.join(item.path, 'Assets', 'Editor');
    fs.mkdirSync(editorDir, { recursive: true });
    const builderScript = path.join(editorDir, 'NexusArcadeAutoExport.cs');
    const csCode = `using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;

public static class NexusArcadeAutoExport
{
    public static void BuildWin64()
    {
        var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
        if (scenes.Length == 0)
        {
            scenes = AssetDatabase.FindAssets("t:Scene")
                .Select(AssetDatabase.GUIDToAssetPath)
                .Where(p => p.StartsWith("Assets/"))
                .ToArray();
        }
        string outDir = Path.Combine("Build", "StandaloneWindows64");
        Directory.CreateDirectory(outDir);
        string exePath = Path.Combine(outDir, "${item.folderName.replace(/[^a-zA-Z0-9_-]/g, '')}.exe");
        BuildPipeline.BuildPlayer(scenes, exePath, BuildTarget.StandaloneWindows64, BuildOptions.None);
    }
}
`;
    fs.writeFileSync(builderScript, csCode, 'utf8');

    item.rebuilding = true;
    broadcast('item:updating', { id: item.id, file: 'Unity Win64 Build' });

    const out = await runCommandAsync(
      unityExe,
      [
        '-batchmode',
        '-nographics',
        '-quit',
        '-projectPath',
        item.path,
        '-executeMethod',
        'NexusArcadeAutoExport.BuildWin64',
        '-logFile',
        '-'
      ],
      item.path,
      12 * 60 * 1000
    );

    const refreshed = inspectPlayableCandidate(item.path, scanOptions());
    if (refreshed) {
      const idx = catalog.findIndex((c) => c.id === item.id);
      if (idx >= 0) catalog[idx] = refreshed;
      broadcast('item:updated', refreshed);
      if (refreshed.playType === 'native-docked') {
        return res.json({ ok: true, item: refreshed });
      }
    }
    item.rebuilding = false;
    return res.status(400).json({
      ok: false,
      error: 'Unity export did not produce an .exe',
      log: out.output.slice(-2000)
    });
  });

  // --- DYNAMIC PLAYABLE GAME STATIC MOUNT (/play/:id/*) ---
  app.use('/play/:id', (req, res, next) => {
    const item = getItem(req.params.id);
    if (!item?.webRoot || !fs.existsSync(item.webRoot)) {
      return res.status(404).send('Game web root not found.');
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    if (req.path === '/sw.js' || req.path === '/service-worker.js') {
      res.setHeader('Content-Type', 'application/javascript');
      return res.send(
        "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));"
      );
    }

    if (req.path === '/' || req.path === '/index.html') {
      const indexFile = path.join(item.webRoot, 'index.html');
      if (fs.existsSync(indexFile)) {
        let html = fs.readFileSync(indexFile, 'utf8');
        html = html
          .replace(/(src|href)=["']\/(?!\/)/gi, '$1="./')
          .replace(/navigator\.serviceWorker\.register/g, '(()=>Promise.resolve())');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }
    }

    express.static(item.webRoot, { etag: false, lastModified: false, maxAge: 0 })(req, res, next);
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/play') || req.path.startsWith('/icon')) {
      return next();
    }
    const ref = req.headers.referer || '';
    const m = ref.match(/\/play\/([^/?#]+)/);
    if (m) {
      const item = getItem(m[1]);
      if (item?.webRoot) {
        const rootDir = path.resolve(item.webRoot);
        const candidate = path.resolve(path.join(rootDir, req.path));
        if (
          candidate.startsWith(rootDir + path.sep) &&
          fs.existsSync(candidate) &&
          fs.statSync(candidate).isFile()
        ) {
          res.setHeader('Cache-Control', 'no-store');
          return res.sendFile(candidate);
        }
      }
    }
    next();
  });

  const distDir = path.join(APP_ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/play')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  return {
    reused: false,
    port,
    url: `http://127.0.0.1:${port}`,
    cleanup: () => {
      clearInterval(dailyInterval);
      watcher.close().catch(() => {});
      for (const proc of managedServers.values()) {
        try {
          proc.kill();
        } catch {}
      }
    }
  };
}
