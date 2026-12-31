import { checkExistingArcadeServer, ARCADE_PORT } from '../src/server/server.js';
import { runDailyUpdate } from '../src/server/dailyUpdater.js';

async function main() {
  console.log('[NexusArcade Daily Updater] Starting daily sync...');
  const running = await checkExistingArcadeServer(ARCADE_PORT);

  if (running) {
    console.log('[NexusArcade Daily Updater] Triggering live running NexusArcade server...');
    const res = await fetch(`http://127.0.0.1:${ARCADE_PORT}/api/daily-update/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger: 'windows-daily-task' })
    });
    const data = await res.json();
    console.log('[NexusArcade Daily Updater] Done:', data?.entry?.summary || 'OK');
    return;
  }

  const { entry } = await runDailyUpdate({
    trigger: 'windows-daily-task',
    onProgress: (p) => console.log(`  -> ${p.message}`)
  });
  console.log('[NexusArcade Daily Updater] Completed:', entry.summary);
}

main().catch((err) => {
  console.error('[NexusArcade Daily Updater] Error:', err);
  process.exit(1);
});
