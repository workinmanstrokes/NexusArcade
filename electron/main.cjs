const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync, execFile } = require('node:child_process');
const {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  screen,
  shell
} = require('electron');
const { createArcadeIconPng } = require('./iconGen.cjs');

let mainWindow = null;
let serverInfo = null;
let dockedSession = null; // { itemId, proc, hwnd, lastCssRect }

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getStageDockerExe() {
  const exePath = path.join(__dirname, 'StageDocker.exe');
  if (fs.existsSync(exePath)) return exePath;
  const csPath = path.join(__dirname, 'StageDocker.cs');
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  if (fs.existsSync(csPath) && fs.existsSync(csc)) {
    try {
      execFileSync(csc, ['/nologo', '/optimize+', `/out:${exePath}`, csPath], { windowsHide: true });
    } catch (err) {
      console.error('[StageDocker] Compile error:', err.message);
    }
  }
  return exePath;
}

function resolveGodotGuiExe() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const winget = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'godot.exe');
  if (fs.existsSync(winget)) return winget;
  return 'godot';
}

function getOwnerHwndDecimal() {
  if (!mainWindow) return '0';
  const buf = mainWindow.getNativeWindowHandle();
  const val = buf.length >= 8 ? buf.readBigInt64LE(0) : BigInt(buf.readInt32LE(0));
  return val.toString();
}

function cssRectToScreenPixels(cssRect) {
  if (!mainWindow || !cssRect) return null;
  const contentBounds = mainWindow.getContentBounds();
  const display = screen.getDisplayMatching(contentBounds);
  const scale = display?.scaleFactor || 1;

  return {
    x: Math.round((contentBounds.x + cssRect.left) * scale),
    y: Math.round((contentBounds.y + cssRect.top) * scale),
    w: Math.max(200, Math.round(cssRect.width * scale)),
    h: Math.max(150, Math.round(cssRect.height * scale)),
    logicalX: Math.round(contentBounds.x + cssRect.left),
    logicalY: Math.round(contentBounds.y + cssRect.top),
    logicalW: Math.max(200, Math.round(cssRect.width)),
    logicalH: Math.max(150, Math.round(cssRect.height))
  };
}

function runDockerCmd(args) {
  return new Promise((resolve) => {
    const dockerExe = getStageDockerExe();
    if (!fs.existsSync(dockerExe)) {
      return resolve({ ok: false, stdout: '', error: `StageDocker.exe not found at ${dockerExe}` });
    }
    execFile(dockerExe, args.map(String), { windowsHide: true, timeout: 12000 }, (err, stdout = '', stderr = '') => {
      if (err) {
        const msg = String(stderr || err.message || 'StageDocker failed').trim();
        return resolve({ ok: false, stdout: String(stdout).trim(), code: err.code, error: msg });
      }
      resolve({ ok: true, stdout: String(stdout).trim() });
    });
  });
}

async function stopActiveDockedGame() {
  if (!dockedSession) return;
  const current = dockedSession;
  dockedSession = null;
  if (current.hwnd) {
    await runDockerCmd(['close', current.hwnd]);
  }
  if (current.proc?.pid) {
    try {
      execFile('taskkill', ['/PID', String(current.proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {}
  }
}

async function repositionDockedGame() {
  if (!dockedSession?.hwnd || !dockedSession?.lastCssRect || !mainWindow) return;
  if (mainWindow.isMinimized()) {
    await runDockerCmd(['hide', dockedSession.hwnd]);
    return;
  }
  const b = cssRectToScreenPixels(dockedSession.lastCssRect);
  if (!b) return;
  await runDockerCmd(['move', dockedSession.hwnd, b.x, b.y, b.w, b.h]);
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 930,
    minWidth: 1080,
    minHeight: 680,
    frame: false,
    backgroundColor: '#07080d',
    icon: nativeImage.createFromBuffer(createArcadeIconPng(64)),
    title: 'NexusArcade — Live Playable Games & Apps Deck',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadURL(url);

  mainWindow.on('move', () => repositionDockedGame());
  mainWindow.on('resize', () => repositionDockedGame());
  mainWindow.on('minimize', () => {
    if (dockedSession?.hwnd) runDockerCmd(['hide', dockedSession.hwnd]);
  });
  mainWindow.on('restore', () => {
    if (dockedSession?.hwnd) {
      runDockerCmd(['show', dockedSession.hwnd]).then(() => repositionDockedGame());
    }
  });
  mainWindow.on('closed', () => {
    stopActiveDockedGame();
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.nexusforge.arcade');
  getStageDockerExe();

  const serverMod = await import('../src/server/server.js');
  serverInfo = await serverMod.startArcadeServer(serverMod.ARCADE_PORT);

  createWindow(serverInfo.url);

  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('win:close', async () => {
    await stopActiveDockedGame();
    app.quit();
  });
  ipcMain.handle('shell:open-folder', (_e, dirPath) => {
    if (dirPath && fs.existsSync(dirPath)) shell.openPath(dirPath);
  });

  ipcMain.handle('stage:launch-native', async (_e, { item, rect, forceGodot }) => {
    await stopActiveDockedGame();
    const px = cssRectToScreenPixels(rect);
    if (!px) return { ok: false, error: 'Stage bounds unavailable' };

    let proc = null;
    const godotProjectDir = item.godotPath || item.path;
    if (item.playType === 'godot-docked' || forceGodot) {
      const godotExe = resolveGodotGuiExe();
      proc = spawn(
        godotExe,
        [
          '--path',
          godotProjectDir,
          '--resolution',
          `${px.w}x${px.h}`,
          '--position',
          `${px.x},${px.y}`,
          '--borderless'
        ],
        { cwd: godotProjectDir, detached: false }
      );
    } else if (item.exePath && fs.existsSync(item.exePath)) {
      const args = item.hasUnity
        ? ['-popupwindow', '-screen-fullscreen', '0', '-screen-width', String(px.w), '-screen-height', String(px.h)]
        : [];
      proc = spawn(item.exePath, args, {
        cwd: path.dirname(item.exePath),
        detached: false
      });
    } else {
      return { ok: false, error: 'Executable not found' };
    }

    const session = {
      itemId: item.id,
      proc,
      hwnd: null,
      lastCssRect: rect
    };
    dockedSession = session;

    proc.on('exit', () => {
      if (dockedSession === session) {
        dockedSession = null;
        mainWindow?.webContents.send('stage:native-exited', { itemId: item.id });
      }
    });

    const ownerDec = getOwnerHwndDecimal();
    const dockRes = await runDockerCmd(['dock', proc.pid, ownerDec, px.x, px.y, px.w, px.h]);
    if (!dockRes.ok) {
      if (dockedSession === session) {
        await stopActiveDockedGame();
      }
      return {
        ok: false,
        error: dockRes.error || `StageDocker dock failed (exit code ${dockRes.code ?? 'unknown'})`,
        pid: proc.pid
      };
    }
    if (dockRes.stdout && dockedSession === session) {
      session.hwnd = dockRes.stdout.split(/\r?\n/)[0].trim();
      // Re-sync with latest CSS rect in case layout settled while booting
      await repositionDockedGame();
    }

    return { ok: true, pid: proc.pid, hwnd: session.hwnd };
  });

  ipcMain.handle('stage:sync-bounds', async (_e, rect) => {
    if (dockedSession) {
      dockedSession.lastCssRect = rect;
      await repositionDockedGame();
    }
    return { ok: true };
  });

  ipcMain.handle('stage:stop-native', async () => {
    await stopActiveDockedGame();
    return { ok: true };
  });
});

app.on('before-quit', () => {
  stopActiveDockedGame();
  serverInfo?.cleanup?.();
});
