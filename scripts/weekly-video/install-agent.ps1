<#
.SYNOPSIS
  Installs the WeSetup weekly-video render agent for the current user.

.DESCRIPTION
  1) Writes the agent config (-ConfigPath, %LOCALAPPDATA% expanded) to %LOCALAPPDATA%\WeSetup\VideoAgent\agent.json.
  2) Registers a per-user Scheduled Task "WeSetupVideoAgent" that runs at logon:
     npx tsx scripts/weekly-video/agent.ts from the repository root.
  No administrator rights are needed. Use -DryRun to print what would happen
  without changing anything. Re-running replaces the task.

  NOTE: this file is intentionally ASCII-only (Windows PowerShell 5.1 mis-parses
  UTF-8 without BOM).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\weekly-video\install-agent.ps1 -ConfigPath C:\tmp\agent.json
  powershell -ExecutionPolicy Bypass -File scripts\weekly-video\install-agent.ps1 -ConfigPath C:\tmp\agent.json -DryRun
#>
param(
  [Parameter(Mandatory = $true)][string]$ConfigPath,
  [string]$RepoRoot = "D:/www/Wesetup.ru",
  [string]$TaskName = "WeSetupVideoAgent",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $ConfigPath)) { throw "Config not found: $ConfigPath" }
if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "scripts/weekly-video/agent.ts"))) {
  throw "Repository root does not contain scripts/weekly-video/agent.ts: $RepoRoot"
}

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
if (-not $config.siteUrl -or -not $config.token) { throw "Config must contain siteUrl and token" }
if ($config.siteUrl -notmatch '^(https://wesetup\.ru|http://localhost(:\d+)?)/?$') { throw "siteUrl must be https://wesetup.ru or http://localhost:*" }

$targetDir = Join-Path $env:LOCALAPPDATA "WeSetup\VideoAgent"
$targetFile = Join-Path $targetDir "agent.json"
$npx = (Get-Command npx.cmd -ErrorAction SilentlyContinue)
$npxPath = if ($npx) { $npx.Source } else { "npx.cmd" }
$arguments = "/c `"cd /d `"$RepoRoot`" && `"$npxPath`" tsx scripts/weekly-video/agent.ts`""

Write-Host "Config   : $ConfigPath -> $targetFile"
Write-Host "Task     : $TaskName (at logon, user $env:USERNAME, limited rights)"
Write-Host "Command  : cmd.exe $arguments"

if ($DryRun) { Write-Host "DryRun: nothing changed."; return }

New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
# The admin download uses %LOCALAPPDATA% in workDir/envFile: expand it here (forward slashes).
foreach ($name in 'workDir', 'envFile') {
  if ($config.$name) { $config.$name = ([string]$config.$name).Replace('%LOCALAPPDATA%', $env:LOCALAPPDATA).Replace([string][char]92, '/') }
}
$json = $config | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($targetFile, $json, (New-Object System.Text.UTF8Encoding($false)))

$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $arguments -WorkingDirectory $RepoRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Write-Host "Registered. Start now: Start-ScheduledTask -TaskName $TaskName"
