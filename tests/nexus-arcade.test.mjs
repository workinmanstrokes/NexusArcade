// Local verification for the tester-fix update. Run: node --test tests/nexus-arcade.test.mjs
// Covers what can be proven without a Windows machine: the shared sync
// lock, first-run config + overrides, catalog dedupe, and one full sync
// cycle against a throwaway workspace (including a forced error).
// Windows-only proof is tracked in docs/VERIFICATION.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { acquireSyncLock, releaseSyncLock, readLock } from '../src/server/syncLock.js';
import { loadConfig, saveConfig, applyOverrides, configProblems } from '../src/server/config.js';
import { dedupeCatalog, scanAllPlayables } from '../src/server/arcadeScanner.js';
import { runDailyUpdate, loadDailyState } from '../src/server/dailyUpdater.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-arcade-test-'));
}

test('sync lock: second trigger is refused, stale lock is taken over, only owner releases', () => {
  const dir = tmpDir();
  const lockFile = path.join(dir, 'sync.lock.json');
  const first = acquireSyncLock({ trigger: 'scheduler', lockFile });
  assert.equal(first.acquired, true);
  const second = acquireSyncLock({ trigger: 'startup', lockFile });
  assert.equal(second.acquired, false);
  assert.equal(second.heldBy.trigger, 'scheduler');
  assert.equal(releaseSyncLock('not-the-token', lockFile), false);
  assert.ok(readLock(lockFile));
  const held = readLock(lockFile);
  held.acquiredAt = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  fs.writeFileSync(lockFile, JSON.stringify(held));
  const takeover = acquireSyncLock({ trigger: 'watcher', staleMinutes: 120, lockFile });
  assert.equal(takeover.acquired, true);
  assert.equal(releaseSyncLock(takeover.token, lockFile), true);
  assert.equal(readLock(lockFile), null);
});

test('config: first-run defaults, save/load round-trip, overrides survive', () => {
  const dir = tmpDir();
  const configFile = path.join(dir, 'config.local.json');
  const firstRun = loadConfig(configFile);
  assert.equal(firstRun.configured, false);
  assert.ok(firstRun.config.workspaceRoot.length > 0);
  saveConfig(
    {
      workspaceRoot: dir,
      githubUsername: 'example-user',
      syncTime: '07:30',
      overrides: { pinned: ['game-a'], hidden: ['game-b'], excluded: ['game-c'] }
    },
    configFile
  );
  const loaded = loadConfig(configFile);
  assert.equal(loaded.configured, true);
  assert.equal(loaded.config.githubUsername, 'example-user');
  assert.equal(loaded.config.collectionDirName, 'example-user');
  assert.deepEqual(configProblems(loaded.config), []);
  const items = [
    { id: '1', folderName: 'game-b' },
    { id: '2', folderName: 'game-a' },
    { id: '3', folderName: 'game-c' }
  ];
  const applied = applyOverrides(items, loaded.config);
  assert.equal(applied.length, 2, 'excluded entry dropped');
  assert.equal(applied[0].folderName, 'game-a', 'pinned sorts first');
  assert.equal(applied[0].pinned, true);
  assert.equal(applied[1].hidden, true);
  const bad = { ...loaded.config, workspaceRoot: path.join(dir, 'does-not-exist') };
  assert.match(configProblems(bad)[0], /does not exist/);
});

test('catalog dedupe: same repo twice appears once, playable copy wins', () => {
  const items = [
    { id: 'a', folderName: 'game', path: '/ws/game', gitOrigin: 'https://github.com/example/game.git', playable: false, broken: true, lastUpdatedMs: 200 },
    { id: 'b', folderName: 'game', path: '/ws/example/game', gitOrigin: 'git@github.com:example/game.git', playable: true, broken: false, lastUpdatedMs: 100 },
    { id: 'c', folderName: 'other', path: '/ws/other', gitOrigin: '', playable: true, broken: false, lastUpdatedMs: 50 }
  ];
  const deduped = dedupeCatalog(items);
  assert.equal(deduped.length, 2);
  assert.equal(deduped.find((i) => i.folderName === 'game').id, 'b');
});

test('scanner: playable flag, source-only flag, last-updated stamp', () => {
  const ws = tmpDir();
  const gameDir = path.join(ws, 'tiny-game');
  fs.mkdirSync(gameDir);
  fs.writeFileSync(
    path.join(gameDir, 'index.html'),
    '<html><head><title>Tiny Game</title></head><body><canvas></canvas></body></html>'
  );
  const unityDir = path.join(ws, 'unity-source-game');
  fs.mkdirSync(path.join(unityDir, 'ProjectSettings'), { recursive: true });
  fs.mkdirSync(path.join(unityDir, 'Assets'));
  fs.writeFileSync(path.join(unityDir, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000');
  const catalog = scanAllPlayables(ws, { githubUsername: 'example-user' });
  const tiny = catalog.find((i) => i.folderName === 'tiny-game');
  assert.ok(tiny, 'tiny game discovered');
  assert.equal(tiny.playable, true);
  assert.equal(tiny.broken, false);
  assert.ok(tiny.lastUpdatedIso);
  const unity = catalog.find((i) => i.folderName === 'unity-source-game');
  assert.ok(unity, 'unity source discovered');
  assert.equal(unity.sourceOnly, true);
  assert.equal(unity.playable, false);
});

test('one full sync cycle: timestamped state, trigger recorded, forced error is visible', async () => {
  const ws = tmpDir();
  const repoDir = path.join(ws, 'sample-repo');
  fs.mkdirSync(repoDir);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'index.html'), '<title>Sample</title>');
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync(
    'git',
    ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'init'],
    { cwd: repoDir }
  );
  const before = loadDailyState();
  const { entry, alreadyRunning } = await runDailyUpdate({
    workspaceRoot: ws,
    trigger: 'manual-test',
    githubUsername: 'example-user',
    collectionDirName: 'example-user'
  });
  assert.notEqual(alreadyRunning, true);
  assert.ok(entry.timestampIso);
  assert.equal(entry.trigger, 'manual-test');
  assert.ok(['ok', 'error'].includes(entry.status));
  if (entry.status === 'error') assert.ok(entry.errors.length > 0);
  const after = loadDailyState();
  assert.equal(after.lastTrigger, 'manual-test');
  assert.ok(after.lastSyncAt >= (before.lastSyncAt || ''));
  assert.equal(after.history[0].id, entry.id);
  const bad = await runDailyUpdate({
    workspaceRoot: path.join(ws, 'no-such-workspace'),
    trigger: 'manual-test-error',
    githubUsername: 'example-user',
    collectionDirName: 'example-user',
    problems: ['Workspace root does not exist: (test)']
  });
  assert.equal(bad.entry.status, 'error');
  assert.match(bad.entry.errors.join(' '), /does not exist/);
  const badState = loadDailyState();
  assert.equal(badState.status, 'error');
  assert.ok(badState.error);
});
