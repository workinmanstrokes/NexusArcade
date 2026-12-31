// Single sync lock shared by every trigger (Windows Task Scheduler,
// startup sync, 24h watcher, manual UI run) so two syncs can never run
// concurrently and stomp each other's state file.
//
// The lock is a JSON file created with the exclusive 'wx' flag. It records
// the owning trigger, pid, and acquisition time. A lock older than the
// stale threshold is treated as abandoned (crashed process) and taken
// over; a fresh lock makes the new run report "already running" instead
// of starting a second sync.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP_ROOT } from './config.js';

export const LOCK_FILE = path.join(APP_ROOT, 'data', 'sync.lock.json');

export function readLock(lockFile = LOCK_FILE) {
  try {
    if (fs.existsSync(lockFile)) {
      return JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    }
  } catch {}
  return null;
}

export function acquireSyncLock({ trigger, staleMinutes = 120, lockFile = LOCK_FILE } = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const token = crypto.randomUUID();
  const lock = {
    token,
    trigger: trigger || 'unknown',
    pid: process.pid,
    acquiredAt: new Date().toISOString()
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2), { flag: 'wx' });
      return { acquired: true, token, lock };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const heldBy = readLock(lockFile);
      const ageMs = heldBy?.acquiredAt
        ? Date.now() - new Date(heldBy.acquiredAt).getTime()
        : Infinity;
      const stale = !heldBy || ageMs > staleMinutes * 60 * 1000;
      if (!stale) return { acquired: false, heldBy };
      try {
        fs.rmSync(lockFile, { force: true });
      } catch {}
    }
  }
  return { acquired: false, heldBy: readLock(lockFile) };
}

export function releaseSyncLock(token, lockFile = LOCK_FILE) {
  const heldBy = readLock(lockFile);
  if (heldBy && heldBy.token === token) {
    try {
      fs.rmSync(lockFile, { force: true });
      return true;
    } catch {}
  }
  return false;
}
