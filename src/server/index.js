import { startArcadeServer, ARCADE_PORT } from './server.js';

startArcadeServer(ARCADE_PORT)
  .then((info) => {
    console.log(`[NexusArcade] Live Arcade Server active at ${info.url}`);
  })
  .catch((err) => {
    console.error('[NexusArcade] Server error:', err);
    process.exit(1);
  });
