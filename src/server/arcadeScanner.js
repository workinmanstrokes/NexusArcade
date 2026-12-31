import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const SKIP_DIRS = new Set([
  'AppData',
  'Application Data',
  'Contacts',
  'Cookies',
  'Desktop',
  'Documents',
  'Downloads',
  'Favorites',
  'Links',
  'Local Settings',
  'Music',
  'My Documents',
  'NetHood',
  'OneDrive',
  'Pictures',
  'PrintHood',
  'Recent',
  'Saved Games',
  'Searches',
  'SendTo',
  'Start Menu',
  'Templates',
  'Videos',
  'node_modules',
  'bin',
  'blobs',
  'data',
  'logs',
  'terminals',
  'platform-tools',
  'Unity user templates',
  'NexusForge',
  'NexusArcade',
  'workinmanstrokes',
  'Setup Guide In-Editor Tutorial',
  'Setup Guide In-Editor Tutorial (1)',
  'My project',
  'My project (1)',
  'My project (2)'
]);

  const GAME_KEYWORDS = [
  'rpg', 'game', 'arcade', 'remake', 'nhl', 'hockey', 'duel', 'hunter',
  'racing', 'drag', 'blood', 'bronze', 'slice', 'survivor', 'chop',
  'surge', 'aether', 'cast', 'oracle', 'legends', 'comanche', 'spire',
  'roguelite', 'period 8', 'horror', 'aura', 'brainrot', 'tycoon',
  'lunker', 'foundry', 'hydraulic', 'assay', 'paydirt', 'wing', 'quest',
  'pond', 'pop', 'casino', 'slots', 'saga', 'ashen'
];

// Curated standalone web games/apps inside multi-artifact bundles
const ARTIFACT_SUBAPPS = [
  'living-pond',
  'loop-pop',
  'overlap',
  'prism-grade',
  'reel-legends-usa',
  'velvet-vault'
];

const TEST_BUILD_SUBAPPS = [
  'lantern-quest',
  'pocket-tutor'
];

function makeId(dirPath) {
  const base = path.basename(dirPath).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const hash = crypto.createHash('md5').update(dirPath.toLowerCase()).digest('hex').slice(0, 5);
  return `${base}-${hash}`;
}

function humanizeFolderName(name) {
  return name
    .replace(/[-_]+/g, ' ')
    .replace(/\b(app|repo|src)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || name;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&mdash;|—|â€”/g, '—')
    .trim();
}

function detectGitOrigin(dirPath) {
  let cur = dirPath;
  for (let i = 0; i < 3; i++) {
    const cfgPath = path.join(cur, '.git', 'config');
    if (fs.existsSync(cfgPath)) {
      try {
        const raw = fs.readFileSync(cfgPath, 'utf8');
        const m = raw.match(/url\s*=\s*([^\r\n]+)/i);
        if (m) return m[1].trim();
      } catch {
        return null;
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function parseHtmlMeta(htmlFilePath) {
  try {
    const raw = fs.readFileSync(htmlFilePath, 'utf8').slice(0, 14000);
    const titleMatch = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
    const descMatch = raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    const colorMatch = raw.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i);
    const usesRawViteSrc = /src=["']\/?src\/main\.(t|j)sx?["']/i.test(raw);
    const hasCanvas = /<canvas\b|three|webgl|kaboom|phaser/i.test(raw);
    return {
      title: titleMatch ? decodeHtmlEntities(titleMatch[1]) : null,
      description: descMatch ? decodeHtmlEntities(descMatch[1]) : null,
      themeColor: colorMatch ? colorMatch[1].trim() : null,
      usesRawViteSrc,
      hasCanvas
    };
  } catch {
    return { title: null, description: null, themeColor: null, usesRawViteSrc: false, hasCanvas: false };
  }
}

function findIconFile(projectDir, webRoot) {
  const searchRoots = [webRoot, projectDir].filter(Boolean);
  const relCandidates = [
    'icon.svg',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icon-192.png',
    'icon.png',
    'favicon.png',
    'favicon.svg',
    'apple-touch-icon.png',
    'public/icon.svg',
    'public/favicon.svg',
    'public/favicon.png',
    'assets/icon.png',
    'Icons/icon.png'
  ];
  for (const base of searchRoots) {
    for (const rel of relCandidates) {
      const full = path.join(base, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return full;
      }
    }
  }
  return null;
}

function findLatestMtimeMs(rootDir, maxDepth = 2) {
  let latest = 0;
  const ignore = new Set([
    'node_modules',
    '.git',
    'Library',
    'Temp',
    'Logs',
    'Obj',
    '.godot',
    '__pycache__',
    '.venv'
  ]);

  function walk(dir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ignore.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs > latest) latest = st.mtimeMs;
        if (ent.isDirectory() && depth < maxDepth) {
          walk(full, depth + 1);
        }
      } catch {
        // ignore
      }
    }
  }

  walk(rootDir, 0);
  return latest || Date.now();
}

function findPrebuiltWindowsExe(projectDir) {
  const searchDirs = [
    path.join(projectDir, 'Build', 'StandaloneWindows64'),
    path.join(projectDir, 'Build'),
    path.join(projectDir, 'Builds'),
    path.join(projectDir, 'dist')
  ];
  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs.readdirSync(dir);
      const exe = files.find(
        (f) =>
          f.toLowerCase().endsWith('.exe') &&
          !f.toLowerCase().includes('crashhandler') &&
          !f.toLowerCase().includes('uninstall')
      );
      if (exe) return path.join(dir, exe);
    } catch {
      // ignore
    }
  }
  return null;
}

function parseGodotInfo(projectDir) {
  const godotFile = fs.existsSync(path.join(projectDir, 'project.godot'))
    ? path.join(projectDir, 'project.godot')
    : fs.existsSync(path.join(projectDir, path.basename(projectDir), 'project.godot'))
      ? path.join(projectDir, path.basename(projectDir), 'project.godot')
      : null;
  if (!godotFile) return null;
  try {
    const txt = fs.readFileSync(godotFile, 'utf8');
    const nameMatch = txt.match(/config\/name="([^"]+)"/);
    const mainMatch = txt.match(/run\/main_scene="([^"]+)"/);
    const descMatch = txt.match(/config\/description="([^"]+)"/);
    return {
      godotDir: path.dirname(godotFile),
      title: nameMatch ? nameMatch[1] : null,
      mainScene: mainMatch ? mainMatch[1] : null,
      description: descMatch ? descMatch[1] : null
    };
  } catch {
    return { godotDir: path.dirname(godotFile), title: null, mainScene: null, description: null };
  }
}

export function inspectPlayableCandidate(dirPath, options = {}) {
  const githubUsername = options.githubUsername || 'workinmanstrokes';
  const collectionDirName = options.collectionDirName || githubUsername;
  if (!fs.existsSync(dirPath)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return null;
  }

  const folderName = path.basename(dirPath);
  let pkg = null;
  if (entries.includes('package.json')) {
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8'));
    } catch {
      pkg = null;
    }
  }

  const gitOrigin = detectGitOrigin(dirPath) || '';
  const isGithubCollection =
    gitOrigin.toLowerCase().includes(`${githubUsername.toLowerCase()}/`) ||
    dirPath
      .toLowerCase()
      .includes(`${path.sep}${collectionDirName.toLowerCase()}${path.sep}`) ||
    [
      'FishingAlmanac',
      'HunterDuel',
      'neon-chop-shop',
      'card-scanner-app',
      'dirttrack',
      'argon'
    ].includes(folderName);

  const hasCapacitor =
    entries.includes('capacitor.config.json') || entries.includes('capacitor.config.ts');
  const godotInfo = parseGodotInfo(dirPath);
  const hasGodot = Boolean(godotInfo);
  const hasUnity = fs.existsSync(path.join(dirPath, 'ProjectSettings', 'ProjectVersion.txt'));
  const prebuiltExe = findPrebuiltWindowsExe(dirPath);

  // Check static web roots (web/ prioritized for upgraded 3D WebGL2 builds like Hockey Arcade 2026!)
  const staticCandidates = [
    path.join(dirPath, 'web', 'index.html'),
    path.join(dirPath, 'dist', 'client', 'index.html'),
    path.join(dirPath, 'dist', 'index.html'),
    path.join(dirPath, 'www', 'index.html'),
    path.join(dirPath, 'public', 'index.html'),
    path.join(dirPath, 'index.html')
  ];

  let webIndexFile = null;
  let htmlMeta = null;
  const hasViteOrTs =
    Boolean(pkg?.scripts?.build) ||
    entries.includes('vite.config.js') ||
    entries.includes('vite.config.ts') ||
    entries.includes('tsconfig.json');

  for (const candidate of staticCandidates) {
    if (fs.existsSync(candidate)) {
      const parsed = parseHtmlMeta(candidate);
      if (candidate === path.join(dirPath, 'index.html') && parsed.usesRawViteSrc && hasViteOrTs) {
        continue;
      }
      // Skip static index.html if this is a full-stack Node studio/assistant server app
      if (folderName === 'diddlerrr-bot' || folderName === 'diddlers-forge') continue;
      webIndexFile = candidate;
      htmlMeta = parsed;
      break;
    }
  }

  let playType = null;
  let webRoot = null;
  let serverConfig = null;
  let exePath = null;
  let engineLabel = 'Web App';
  let title = null;
  let description = pkg?.description ? decodeHtmlEntities(pkg.description) : null;
  let themeColor = '#06b6d4';
  let buildCommand = null;
  let altGodotAvailable = false;
  let altNativeExeAvailable = false;

  if (
    pkg?.scripts?.build &&
    (entries.includes('src') ||
      entries.includes('vite.config.js') ||
      entries.includes('vite.config.ts'))
  ) {
    buildCommand = 'npm run build';
  }

  // Known local server apps/games (Diddlerrr Bot, Diddler's Forge, OllamaGame, Expo)
  if (folderName === 'diddlerrr-bot' && pkg?.scripts?.dev) {
    playType = 'web-server';
    engineLabel = 'Ollama AI Assistant';
    title = 'Diddlerrr Bot — Local AI';
    description = 'Local self-hosted personal AI assistant powered by Ollama.';
    serverConfig = {
      cmd: 'npx.cmd',
      args: ['tsx', 'server/src/index.ts'],
      port: 8787,
      url: 'http://127.0.0.1:8787'
    };
  }
  // 1. Static HTML5 / 3D WebGL2 / Vite / Capacitor playable right in iframe
  else if (webIndexFile) {
    playType = 'web-static';
    webRoot = path.dirname(webIndexFile);
    title = htmlMeta?.title;
    description = htmlMeta?.description || description;
    if (htmlMeta?.themeColor) themeColor = htmlMeta.themeColor;

    if (folderName === 'hockey-arcade-repo') {
      engineLabel = '2026 3D WebGL2';
      if (prebuiltExe) {
        exePath = prebuiltExe;
        altNativeExeAvailable = true;
      }
    } else {
      engineLabel = hasCapacitor
        ? 'HTML5 / Capacitor'
        : buildCommand
          ? 'Vite Web App'
          : htmlMeta?.hasCanvas
            ? 'HTML5 Canvas'
            : 'HTML5 Web';
    }

    if (hasGodot) {
      altGodotAvailable = true;
    }
  }
  // 2. Unbuilt Vite app that has a build script -> can auto-build dist/index.html!
  else if (!webIndexFile && buildCommand && (entries.includes('index.html') || entries.includes('src'))) {
    playType = 'web-static-needs-build';
    webRoot = path.join(dirPath, 'dist');
    if (entries.includes('index.html')) {
      const rootHtml = parseHtmlMeta(path.join(dirPath, 'index.html'));
      title = rootHtml.title;
      description = rootHtml.description || description;
    }
    engineLabel = 'Vite Web App';
    if (hasGodot) altGodotAvailable = true;
  }
  // 3. Flask / Node Studio / Expo Server Apps
  else if (entries.includes('app.py') && folderName.toLowerCase().includes('game')) {
    playType = 'web-server';
    engineLabel = 'Python AI Web Game';
    let detectedTitle = null;
    try {
      const pyTxt = fs.readFileSync(path.join(dirPath, 'app.py'), 'utf8');
      const m = pyTxt.match(/<title>([^<]+)<\/title>/i);
      if (m) detectedTitle = decodeHtmlEntities(m[1]);
    } catch {}
    title = detectedTitle || 'ORACLE — AI Dark Fantasy';
    description = 'Interactive local Ollama-powered AI adventure running live in the Arcade stage.';
    serverConfig = {
      cmd: 'python',
      args: ['app.py'],
      port: 5000,
      url: 'http://127.0.0.1:5000'
    };
  } else if (folderName === 'diddlers-forge' && entries.includes('server.js')) {
    playType = 'web-server';
    engineLabel = 'Node Studio App';
    title = "Diddler's Forge Studio";
    description = 'Local multi-project AI app & game maker powered by Ollama.';
    serverConfig = {
      cmd: 'node',
      args: ['server.js', '--port', '4848'],
      port: 4848,
      url: 'http://127.0.0.1:4848'
    };
  } else if (entries.includes('app.json') && pkg?.scripts?.web) {
    playType = 'web-server';
    engineLabel = 'Expo Web & Mobile';
    try {
      const appJson = JSON.parse(fs.readFileSync(path.join(dirPath, 'app.json'), 'utf8'));
      title = appJson?.expo?.name || null;
    } catch {}
    serverConfig = {
      cmd: 'npx.cmd',
      args: ['expo', 'start', '--web', '--port', '4890'],
      port: 4890,
      url: 'http://127.0.0.1:4890'
    };
  }
  // 4. Godot 4 Native Docked Game
  else if (hasGodot) {
    if (!godotInfo.mainScene && !fs.readdirSync(godotInfo.godotDir).some((e) => e.endsWith('.tscn'))) {
      return null;
    }
    playType = 'godot-docked';
    engineLabel = 'Godot 4 Engine';
    title = godotInfo.title;
    description =
      godotInfo.description || 'Godot 4 real-time game docked directly inside the Right-Pane Stage.';
  }
  // 5. Prebuilt Native Windows .EXE Game (Unity / Pygame / Native)
  else if (prebuiltExe) {
    playType = 'native-docked';
    exePath = prebuiltExe;
    engineLabel = hasUnity ? 'Unity 6 Native' : 'Windows Arcade .EXE';
    description = hasUnity
      ? 'Compiled Unity 6 game docked directly inside the Right-Pane Stage.'
      : 'Standalone native arcade executable docked inside the Right-Pane Stage.';
  }
  // 6. Unity Source Project (1-Click Build & Dock)
  else if (hasUnity && fs.existsSync(path.join(dirPath, 'Assets'))) {
    playType = 'unity-source';
    engineLabel = 'Unity 6 Project';
    description = 'Unity 6 game source — click Build & Play to compile and dock in the Right Pane.';
  } else {
    return null;
  }

  let finalTitle =
    (title && title !== 'Vite + React' && title !== 'Vite + React + TS' && title !== 'Document'
      ? title
      : null) || humanizeFolderName(folderName);

  if (folderName === 'card-scanner-app' && finalTitle === 'card-scanner-app') {
    finalTitle = 'Card Scanner Pro';
  } else if (folderName === 'brainrot-tactical-aura-rush-tester-fix-update') {
    finalTitle = 'Brainrot: Tactical Aura Rush (v2 Fix)';
  } else if (folderName === 'spin-deal-fair-play-update') {
    finalTitle = 'Spin & Deal: Fair Play Update';
  } else if (folderName === 'final-cast-v0-2') {
    finalTitle = 'Final Cast v0.2 — Idle Fishing';
  }

  const combinedText = `${folderName} ${finalTitle} ${description || ''} ${engineLabel}`.toLowerCase();
  const isAppExplicit = [
    'diddlers-forge',
    'ollama-forge',
    'diddlerrr-bot',
    'filterfit',
    'print-doctor',
    'scan-forge',
    'soundboard',
    'pocket-tutor',
    'prism-grade',
    'velvet-vault',
    'overlap',
    'squadmind_core_rebuild',
    'squadmind-learn',
    'game-vision-bot',
    'fishingalmanac',
    'dirttrack',
    'card-scanner-app',
    'resale-hub',
    'tidy-app',
    'yardfinder',
    'argon',
    'diddlerdev'
  ].includes(folderName.toLowerCase());

  const isGame =
    !isAppExplicit &&
    (hasGodot ||
      hasUnity ||
      Boolean(prebuiltExe) ||
      Boolean(htmlMeta?.hasCanvas) ||
      GAME_KEYWORDS.some((kw) => combinedText.includes(kw)));

  const iconFile = findIconFile(dirPath, webRoot);
  const lastUpdatedMs = findLatestMtimeMs(dirPath, 2);

  // Catalog hygiene: say plainly whether an entry can play in the stage,
  // is source-only (needs a build/export first), or is broken (its launch
  // target vanished). Broken entries stay visible with a reason instead
  // of silently disappearing or failing only when clicked.
  const sourceOnly = playType === 'unity-source';
  let brokenReason = null;
  if (playType === 'web-static' && (!webRoot || !fs.existsSync(path.join(webRoot, 'index.html')))) {
    brokenReason = 'Web entry point (index.html) is missing.';
  } else if ((playType === 'native-docked' || playType === 'godot-docked') && exePath && !fs.existsSync(exePath)) {
    brokenReason = 'Executable is missing.';
  } else if (playType === 'web-server' && !serverConfig?.url) {
    brokenReason = 'Local server configuration is incomplete.';
  }
  const broken = Boolean(brokenReason);
  const playable = !sourceOnly && !broken;

  return {
    id: makeId(dirPath),
    title: finalTitle,
    folderName,
    path: dirPath,
    godotPath: godotInfo?.godotDir || dirPath,
    sourceOrg: isGithubCollection ? githubUsername : 'local',
    gitOrigin: gitOrigin || null,
    kind: isGame ? 'game' : 'app',
    playType,
    engineLabel,
    description:
      description ||
      (isGame
        ? `Playable ${engineLabel} game ready in the Right-Pane Arcade stage.`
        : `Interactive ${engineLabel} application ready in the Right-Pane stage.`),
    themeColor,
    webRoot,
    serverConfig,
    exePath,
    hasUnity,
    hasGodot,
    altGodotAvailable,
    altNativeExeAvailable,
    preferMobileAspect: Boolean(hasCapacitor && !isGame),
    buildCommand,
    iconFile,
    lastUpdatedMs,
    lastUpdatedIso: new Date(lastUpdatedMs).toISOString(),
    playable,
    sourceOnly,
    broken,
    brokenReason,
    pinned: false,
    hidden: false,
    updateCount: 0,
    rebuilding: false
  };
}

export function scanAllPlayables(workspaceRoot = os.homedir(), options = {}) {
  const githubUsername = options.githubUsername || 'workinmanstrokes';
  const collectionDirName = options.collectionDirName || githubUsername;
  const results = [];
  let topEntries = [];
  try {
    topEntries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
  } catch {
    return results;
  }

  const candidatePaths = [];
  for (const d of topEntries) {
    if (!d.isDirectory()) continue;
    if (d.name.startsWith('.') || d.name.startsWith('_')) continue;
    if (SKIP_DIRS.has(d.name) || d.name === collectionDirName) continue;

    const full = path.join(workspaceRoot, d.name);
    candidatePaths.push(full);

    // Nested *-src/<child> pattern (e.g. dirttrack-src/dirttrack)
    if (d.name.endsWith('-src')) {
      try {
        for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
          if (sub.isDirectory() && !sub.name.startsWith('.')) {
            candidatePaths.push(path.join(full, sub.name));
          }
        }
      } catch {}
    }
  }

  // Scan the managed GitHub collection directory (<workspace>/<collectionDirName>/*)
  const wmsRoot = path.join(workspaceRoot, collectionDirName);
  if (fs.existsSync(wmsRoot)) {
    try {
      for (const d of fs.readdirSync(wmsRoot, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith('.')) continue;
        const repoDir = path.join(wmsRoot, d.name);

        if (d.name === 'artifacts') {
          // Expose each playable web game/app published inside <collection>/artifacts
          for (const sub of ARTIFACT_SUBAPPS) {
            const subDir = path.join(repoDir, sub);
            if (fs.existsSync(path.join(subDir, 'index.html'))) {
              candidatePaths.push(subDir);
            }
          }
          continue;
        }

        if (d.name === 'test-builds') {
          // Expose unique web builds inside <collection>/test-builds
          for (const sub of TEST_BUILD_SUBAPPS) {
            const subDir = path.join(repoDir, sub);
            if (fs.existsSync(path.join(subDir, 'index.html'))) {
              candidatePaths.push(subDir);
            }
          }
          continue;
        }

        candidatePaths.push(repoDir);
      }
    } catch {}
  }

  for (const dirPath of candidatePaths) {
    if (path.basename(dirPath) === 'web') continue;
    const item = inspectPlayableCandidate(dirPath, { githubUsername, collectionDirName });
    if (item) results.push(item);
  }
  const deduped = dedupeCatalog(results);
  results.length = 0;
  results.push(...deduped);

  // Sort: Hockey Arcade 2026 pinned at very top of Games, then Games vs Apps, then recently updated
  results.sort((a, b) => {
    if (a.folderName === 'hockey-arcade-repo') return -1;
    if (b.folderName === 'hockey-arcade-repo') return 1;
    if (a.kind !== b.kind) return a.kind === 'game' ? -1 : 1;
    return b.lastUpdatedMs - a.lastUpdatedMs;
  });

  return results;
}

// Dedupe by repo/workspace identity: the same GitHub repo cloned in two
// places (or a folder reachable from both the workspace root and the
// collection dir) appears once. The playable, most recently updated copy
// wins; ties keep the first seen.
export function dedupeCatalog(items) {
  const byKey = new Map();
  for (const item of items) {
    const origin = (item.gitOrigin || '')
      .toLowerCase()
      .replace(/\.git$/, '')
      .replace(/^(https?:\/\/|git@)/, '')
      .replace(':', '/');
    const key = origin || `path:${path.resolve(item.path).toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    const score = (i) => (i.playable ? 2 : 0) + (i.broken ? 0 : 1);
    if (
      score(item) > score(existing) ||
      (score(item) === score(existing) && item.lastUpdatedMs > existing.lastUpdatedMs)
    ) {
      byKey.set(key, item);
    }
  }
  return [...byKey.values()];
}
