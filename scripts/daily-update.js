import { checkExistingArcadeServer, ARCADE_PORT } from '../src/server/server.js';
import { runDailyUpdate } from '../src/server/dailyUpdater.js';

async function main() {
  const triggerArg = process.argv.indexOf('--trigger');
  const trigger = triggerArg >= 0 ? process.argv[triggerArg + 1] : 'windows-daily-task';
  console.log(`[NexusArcade Daily Updater] Starting daily sync (trigger: ${trigger})...`);
  const running = await checkExistingArcadeServer(ARCADE_PORT);

  if (running) {
    console.log('[NexusArcade Daily Updater] Triggering live running NexusArcade server...');
    const res = await fetch(`http://127.0.0.1:${ARCADE_PORT}/api/daily-update/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger })
    });
    const data = await res.json();
    console.log('[NexusArcade Daily Updater] Done:', data?.entry?.summary || 'OK');
    return;
  }

  const { loadConfig, configProblems } = await import('../src/server/config.js');
  const { config } = loadConfig();
  const { entry, alreadyRunning, heldBy } = await runDailyUpdate({
    trigger,
    workspaceRoot: config.workspaceRoot,
    githubUsername: config.githubUsername,
    collectionDirName: config.collectionDirName,
    syncTime: config.syncTime,
    staleLockMinutes: config.staleLockMinutes,
    problems: configProblems(config),
    onProgress: (p) => console.log(`  -> ${p.message}`)
  });
  if (alreadyRunning) {
    console.log('[NexusArcade Daily Updater] Another sync holds the lock:', heldBy);
    return;
  }
  console.log('[NexusArcade Daily Updater] Completed:', entry.summary);
  if (entry.status === 'error') process.exitCode = 1;
}

main().catch((err) => {
  console.error('[NexusArcade Daily Updater] Error:', err);
  process.exit(1);
});
