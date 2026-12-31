import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { rcedit } from 'rcedit';

const require = createRequire(import.meta.url);
const { createArcadeIconPng } = require('../electron/iconGen.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');
const RELEASE_DIR = path.join(ROOT, 'release');
const INSTALL_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  'NexusArcade'
);

function buildMultiSizeIco(sizes = [16, 32, 48, 256]) {
  const pngBuffers = sizes.map((s) => ({ size: s, buf: createArcadeIconPng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngBuffers.length, 4);

  const entries = [];
  let dataOffset = 6 + pngBuffers.length * 16;

  for (const { size, buf } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(dataOffset, 12);
    entries.push(entry);
    dataOffset += buf.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.buf)]);
}

function copyRecursiveSync(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursiveSync(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

async function main() {
  console.log('[1/5] Generating high-DPI NexusArcade icon (nexusarcade.ico)...');
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const icoPath = path.join(ASSETS_DIR, 'nexusarcade.ico');
  fs.writeFileSync(icoPath, buildMultiSizeIco([16, 32, 48, 256]));

  console.log('[2/5] Compiling StageDocker.exe & building Arcade UI...');
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  const dockerCs = path.join(ROOT, 'electron', 'StageDocker.cs');
  const dockerExe = path.join(ROOT, 'electron', 'StageDocker.exe');
  execFileSync(csc, ['/nologo', '/optimize+', `/out:${dockerExe}`, dockerCs], { stdio: 'inherit' });

  execFileSync('npm.cmd', ['run', 'build:ui'], { cwd: ROOT, stdio: 'inherit', shell: true });

  console.log('[3/5] Installing standalone NexusArcade.exe to PC...');
  try {
    execFileSync('taskkill', ['/IM', 'NexusArcade.exe', '/F'], { stdio: 'ignore' });
  } catch {}

  fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
  fs.mkdirSync(INSTALL_DIR, { recursive: true });

  const electronDist = path.join(ROOT, 'node_modules', 'electron', 'dist');
  copyRecursiveSync(electronDist, INSTALL_DIR);

  const brandedExe = path.join(INSTALL_DIR, 'NexusArcade.exe');
  fs.renameSync(path.join(INSTALL_DIR, 'electron.exe'), brandedExe);

  const defaultAsar = path.join(INSTALL_DIR, 'resources', 'default_app.asar');
  if (fs.existsSync(defaultAsar)) fs.rmSync(defaultAsar, { force: true });

  const installedIco = path.join(INSTALL_DIR, 'nexusarcade.ico');
  fs.copyFileSync(icoPath, installedIco);

  const appBundleDir = path.join(INSTALL_DIR, 'resources', 'app');
  fs.mkdirSync(appBundleDir, { recursive: true });
  copyRecursiveSync(path.join(ROOT, 'dist'), path.join(appBundleDir, 'dist'));
  copyRecursiveSync(path.join(ROOT, 'electron'), path.join(appBundleDir, 'electron'));
  copyRecursiveSync(path.join(ROOT, 'src', 'server'), path.join(appBundleDir, 'src', 'server'));
  fs.mkdirSync(path.join(appBundleDir, 'scripts'), { recursive: true });
  if (fs.existsSync(path.join(ROOT, 'scripts', 'daily-update.js'))) {
    fs.copyFileSync(
      path.join(ROOT, 'scripts', 'daily-update.js'),
      path.join(appBundleDir, 'scripts', 'daily-update.js')
    );
  }
  if (fs.existsSync(path.join(ROOT, 'data'))) {
    copyRecursiveSync(path.join(ROOT, 'data'), path.join(appBundleDir, 'data'));
  }
  fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(appBundleDir, 'README.md'));

  const runtimePkg = {
    name: 'nexus-arcade',
    version: '1.0.0',
    main: 'electron/main.cjs',
    type: 'module',
    dependencies: {
      chokidar: '^4.0.3',
      cors: '^2.8.5',
      express: '^4.21.2',
      ws: '^8.18.1'
    }
  };
  fs.writeFileSync(path.join(appBundleDir, 'package.json'), JSON.stringify(runtimePkg, null, 2), 'utf8');

  execFileSync('npm.cmd', ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: appBundleDir,
    stdio: 'inherit',
    shell: true
  });

  const uninstallCmd = path.join(INSTALL_DIR, 'Uninstall-NexusArcade.cmd');
  fs.writeFileSync(
    uninstallCmd,
    `@echo off
taskkill /IM NexusArcade.exe /F >nul 2>&1
del /F /Q "%USERPROFILE%\\Desktop\\NexusArcade.lnk" >nul 2>&1
del /F /Q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\NexusArcade.lnk" >nul 2>&1
reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NexusArcade" /F >nul 2>&1
start /b "" cmd /c "ping 127.0.0.1 -n 2 >nul & rmdir /S /Q \\"%~dp0\\""
exit
`,
    'utf8'
  );

  console.log('[4/5] Stamping Win32 PE icon & metadata onto NexusArcade.exe...');
  await rcedit(brandedExe, {
    icon: installedIco,
    'file-version': '1.0.0',
    'product-version': '1.0.0',
    'version-string': {
      ProductName: 'NexusArcade',
      FileDescription: 'NexusArcade — Live Playable Games & Apps Deck',
      CompanyName: 'NexusForge',
      InternalName: 'NexusArcade',
      OriginalFilename: 'NexusArcade.exe'
    }
  });

  console.log('[5/5] Creating Desktop Shortcut, Start Menu App, and Registry Entry...');
  const psRegister = `
    $ws = New-Object -ComObject WScript.Shell
    foreach ($lnkPath in @(
      "$env:USERPROFILE\\Desktop\\NexusArcade.lnk",
      "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\NexusArcade.lnk"
    )) {
      $sc = $ws.CreateShortcut($lnkPath)
      $sc.TargetPath = '${brandedExe}'
      $sc.WorkingDirectory = '${INSTALL_DIR}'
      $sc.IconLocation = '${installedIco},0'
      $sc.Description = 'NexusArcade — Live Playable Games & Apps Deck'
      $sc.Save()
    }
    $regPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NexusArcade'
    New-Item -Path $regPath -Force | Out-Null
    Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'NexusArcade — Playable Games & Apps Deck'
    Set-ItemProperty -Path $regPath -Name 'DisplayVersion' -Value '1.0.0'
    Set-ItemProperty -Path $regPath -Name 'Publisher' -Value 'NexusForge'
    Set-ItemProperty -Path $regPath -Name 'DisplayIcon' -Value '${installedIco}'
    Set-ItemProperty -Path $regPath -Name 'InstallLocation' -Value '${INSTALL_DIR}'
    Set-ItemProperty -Path $regPath -Name 'UninstallString' -Value '"${uninstallCmd}"'
  `;
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psRegister], {
    stdio: 'inherit'
  });

  fs.mkdirSync(RELEASE_DIR, { recursive: true });
  console.log('\n✓ NexusArcade 1.0.0 is built and installed on your PC!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
