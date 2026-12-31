// First-run / local configuration for NexusArcade.
//
// Everything machine-specific lives in config.local.json at the app root
// (gitignored, never committed): the workspace root that is scanned, the
// GitHub username whose repos are synced, the daily sync time, and the
// pin/hide/exclude overrides that survive every rescan and sync.
// config.example.json in the repo root is the committed template; it holds
// placeholder values only -- no secrets, tokens, or personal paths.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..', '..');
export const CONFIG_FILE =
  process.env.NEXUS_ARCADE_CONFIG || path.join(APP_ROOT, 'config.local.json');

// Legacy default so an existing install keeps syncing before first-run
// setup is completed. The UI still prompts until config.local.json exists.
const LEGACY_GITHUB_USERNAME = 'workinmanstrokes';

export function defaultConfig() {
  return {
    workspaceRoot: os.homedir(),
    githubUsername: LEGACY_GITHUB_USERNAME,
    collectionDirName: '',
    syncTime: '09:00',
    staleLockMinutes: 120,
    overrides: { pinned: [], hidden: [], excluded: [] }
  };
}

function normalize(raw = {}) {
  const base = defaultConfig();
  const cfg = { ...base, ...raw };
  cfg.workspaceRoot =
    typeof cfg.workspaceRoot === 'string' && cfg.workspaceRoot.trim()
      ? cfg.workspaceRoot.trim()
      : base.workspaceRoot;
  cfg.githubUsername =
    typeof cfg.githubUsername === 'string' && cfg.githubUsername.trim()
      ? cfg.githubUsername.trim()
      : base.githubUsername;
  cfg.collectionDirName =
    typeof cfg.collectionDirName === 'string' && cfg.collectionDirName.trim()
      ? cfg.collectionDirName.trim()
      : cfg.githubUsername;
  cfg.syncTime = /^\d{2}:\d{2}$/.test(cfg.syncTime || '') ? cfg.syncTime : base.syncTime;
  cfg.staleLockMinutes =
    Number.isFinite(Number(cfg.staleLockMinutes)) && Number(cfg.staleLockMinutes) > 0
      ? Number(cfg.staleLockMinutes)
      : base.staleLockMinutes;
  const ov = raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {};
  cfg.overrides = {
    pinned: Array.isArray(ov.pinned) ? ov.pinned.map(String) : [],
    hidden: Array.isArray(ov.hidden) ? ov.hidden.map(String) : [],
    excluded: Array.isArray(ov.excluded) ? ov.excluded.map(String) : []
  };
  return cfg;
}

export function loadConfig(configFile = CONFIG_FILE) {
  try {
    if (fs.existsSync(configFile)) {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      return { config: normalize(parsed), configured: true, configFile, error: null };
    }
  } catch (err) {
    return {
      config: normalize({}),
      configured: false,
      configFile,
      error: `Could not read ${path.basename(configFile)}: ${err.message}`
    };
  }
  return { config: normalize({}), configured: false, configFile, error: null };
}

export function saveConfig(config, configFile = CONFIG_FILE) {
  const normalized = normalize(config);
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  const tmp = `${configFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, configFile);
  return normalized;
}

export function configProblems(config) {
  const problems = [];
  if (!fs.existsSync(config.workspaceRoot)) {
    problems.push(`Workspace root does not exist: ${config.workspaceRoot}`);
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(config.githubUsername)) {
    problems.push(`GitHub username looks invalid: ${config.githubUsername}`);
  }
  return problems;
}

export function applyOverrides(items, config) {
  const { pinned, hidden, excluded } = config.overrides;
  const matches = (list, item) => list.includes(item.id) || list.includes(item.folderName);
  return items
    .filter((item) => !matches(excluded, item))
    .map((item) => ({
      ...item,
      pinned: matches(pinned, item),
      hidden: matches(hidden, item)
    }))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return 0;
    });
}

export function setOverride(config, kind, key, enabled, configFile = CONFIG_FILE) {
  if (!['pinned', 'hidden', 'excluded'].includes(kind)) {
    throw new Error(`Unknown override kind: ${kind}`);
  }
  const list = new Set(config.overrides[kind]);
  if (enabled) list.add(key);
  else list.delete(key);
  config.overrides[kind] = [...list];
  return saveConfig(config, configFile);
}
