<#
.SYNOPSIS
  NexusArcade one-script installer / health check / disable / uninstall.

.DESCRIPTION
  Collapses setup into a single entry point instead of three separate
  failure points (scheduled task, startup sync, 24h watcher). The watcher
  runs inside the app server; this script owns the two OS-level pieces:
  the Windows Task Scheduler daily sync and the optional Startup entry.
  Both funnel into scripts/daily-update.js, which shares one sync lock
  with the in-app triggers, so they cannot run concurrently.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Install
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Health
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Disable
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Mode Uninstall -RemoveConfig
#>
[CmdletBinding()]
param(
  [ValidateSet('Install', 'Health', 'Disable', 'Uninstall')]
  [string]$Mode = 'Install',
  [string]$WorkspaceRoot = $env:USERPROFILE,
  [string]$GitHubUsername = '',
  [string]$SyncTime = '09:00',
  [switch]$NoStartupEntry,
  [switch]$RemoveConfig,
  [switch]$RemoveAppFiles
)

$ErrorActionPreference = 'Stop'
$AppRoot = Split-Path -Parent $PSScriptRoot
$TaskName = 'NexusArcade-DailyUpdate'
$ConfigFile = Join-Path $AppRoot 'config.local.json'
$DailyScript = Join-Path $AppRoot 'scripts\daily-update.js'
$StartupShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\NexusArcade-DailySync.lnk'

function Get-NodeExe {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { return $node.Source }
  return $null
}

function Write-Config {
  if (-not $GitHubUsername) {
    $GitHubUsername = Read-Host 'GitHub username whose repos NexusArcade should sync'
  }
  if (-not $GitHubUsername) { throw 'A GitHub username is required.' }
  $config = [ordered]@{
    workspaceRoot    = $WorkspaceRoot
    githubUsername   = $GitHubUsername
    collectionDirName = $GitHubUsername
    syncTime         = $SyncTime
    staleLockMinutes = 120
    overrides        = [ordered]@{ pinned = @(); hidden = @(); excluded = @() }
  }
  if (Test-Path $ConfigFile) {
    $existing = Get-Content $ConfigFile -Raw | ConvertFrom-Json
    if ($existing.overrides) { $config.overrides = $existing.overrides }
    Write-Host "Updating existing $ConfigFile (pin/hide overrides preserved)."
  }
  $config | ConvertTo-Json -Depth 5 | Set-Content -Path $ConfigFile -Encoding UTF8
  Write-Host "Wrote $ConfigFile (workspace: $WorkspaceRoot, GitHub: $GitHubUsername, sync: $SyncTime)"
}

function Register-DailyTask {
  $nodeExe = Get-NodeExe
  if (-not $nodeExe) { throw 'Node.js was not found on PATH. Install Node.js, then re-run.' }
  $action = "`"$nodeExe`" `"$DailyScript`" --trigger scheduler"
  schtasks.exe /Create /SC DAILY /TN $TaskName /TR $action /ST $SyncTime /F | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "schtasks failed to register $TaskName." }
  Write-Host "Registered scheduled task $TaskName at $SyncTime daily."
}

function Register-StartupEntry {
  $nodeExe = Get-NodeExe
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($StartupShortcut)
  $shortcut.TargetPath = $nodeExe
  $shortcut.Arguments = "`"$DailyScript`" --trigger startup"
  $shortcut.WorkingDirectory = $AppRoot
  $shortcut.Description = 'NexusArcade startup sync (shares the single sync lock)'
  $shortcut.Save()
  Write-Host "Created startup entry $StartupShortcut"
}

function Remove-DailyTask {
  schtasks.exe /Query /TN $TaskName *> $null
  if ($LASTEXITCODE -eq 0) {
    schtasks.exe /Delete /TN $TaskName /F | Out-Null
    Write-Host "Removed scheduled task $TaskName."
  } else {
    Write-Host "Scheduled task $TaskName was not present."
  }
}

function Remove-StartupEntry {
  if (Test-Path $StartupShortcut) {
    Remove-Item $StartupShortcut -Force
    Write-Host "Removed startup entry $StartupShortcut."
  } else {
    Write-Host 'Startup entry was not present.'
  }
}

function Show-Health {
  $nodeExe = Get-NodeExe
  Write-Host "App root:        $AppRoot"
  Write-Host "Node.js:         $(if ($nodeExe) { $nodeExe } else { 'NOT FOUND on PATH' })"
  Write-Host "Config file:     $(if (Test-Path $ConfigFile) { $ConfigFile } else { 'missing (run -Mode Install)' })"
  if (Test-Path $ConfigFile) {
    $cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
    Write-Host "Workspace root:  $($cfg.workspaceRoot) (exists: $(Test-Path $cfg.workspaceRoot))"
    Write-Host "GitHub username: $($cfg.githubUsername)"
    Write-Host "Sync time:       $($cfg.syncTime)"
  }
  schtasks.exe /Query /TN $TaskName *> $null
  Write-Host "Scheduled task:  $(if ($LASTEXITCODE -eq 0) { "$TaskName registered" } else { 'not registered' })"
  Write-Host "Startup entry:   $(if (Test-Path $StartupShortcut) { 'present' } else { 'not present' })"
  $stateFile = Join-Path $AppRoot 'data\daily-updates.json'
  if (Test-Path $stateFile) {
    $state = Get-Content $stateFile -Raw | ConvertFrom-Json
    Write-Host "Last sync:       $($state.lastSyncAt) via $($state.lastTrigger) (status: $($state.status))"
    if ($state.error) { Write-Host "Last sync error: $($state.error)" }
  } else {
    Write-Host 'Last sync:       never run (no data\daily-updates.json yet)'
  }
  $lockFile = Join-Path $AppRoot 'data\sync.lock.json'
  Write-Host "Sync lock:       $(if (Test-Path $lockFile) { Get-Content $lockFile -Raw } else { 'free' })"
}

switch ($Mode) {
  'Install' {
    Write-Config
    Register-DailyTask
    if (-not $NoStartupEntry) { Register-StartupEntry }
    Write-Host ''
    Show-Health
    Write-Host ''
    Write-Host 'Install complete. Launch NexusArcade, then run one manual sync from the sync feed to prove the cycle.'
  }
  'Health' { Show-Health }
  'Disable' {
    Remove-DailyTask
    Remove-StartupEntry
    Write-Host 'Daily sync disabled. Config and catalog data were left untouched.'
  }
  'Uninstall' {
    Remove-DailyTask
    Remove-StartupEntry
    if ($RemoveConfig -and (Test-Path $ConfigFile)) {
      Remove-Item $ConfigFile -Force
      Write-Host "Removed $ConfigFile."
    }
    if ($RemoveAppFiles) {
      Write-Host "Removing app files under $AppRoot ..."
      Set-Location $env:TEMP
      Remove-Item $AppRoot -Recurse -Force
    } else {
      Write-Host "App files left in $AppRoot (re-run with -RemoveAppFiles to delete them)."
    }
    Write-Host 'Uninstall complete.'
  }
}
