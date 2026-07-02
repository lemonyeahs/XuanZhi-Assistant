$ErrorActionPreference = 'Continue'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$webRoot = Join-Path $repoRoot 'apps\web'
$node = 'C:\Program Files\nodejs\node.exe'
$vite = Join-Path $webRoot 'node_modules\vite\bin\vite.js'
$logDir = Join-Path $repoRoot '.run'
$logFile = Join-Path $logDir 'web-preview-5173.log'
$pidFile = Join-Path $logDir 'web-preview-keepalive.pid'
$port = 5173

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$PID | Set-Content -Encoding ascii $pidFile

# Some Windows shells in this workspace expose both Path and PATH. Start-Process
# can fail with a duplicate-key error, so keep only one canonical Path.
$currentPath = $env:Path
[Environment]::SetEnvironmentVariable('PATH', $null, 'Process')
$env:Path = "C:\Program Files\nodejs;C:\Windows\System32;C:\Windows;$currentPath"

function Write-RunLog {
  param([string] $Message)
  $timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  "[$timestamp] $Message" | Tee-Object -FilePath $logFile -Append | Out-Null
}

function Test-WebReady {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$port/"
    return [int] $response.StatusCode -ge 200 -and [int] $response.StatusCode -lt 500
  } catch {
    return $false
  }
}

Write-RunLog "keepalive started, repo=$repoRoot"

while ($true) {
  if (Test-WebReady) {
    Start-Sleep -Seconds 5
    continue
  }

  Write-RunLog "starting vite preview on 127.0.0.1:$port"

  $process = Start-Process `
    -FilePath $node `
    -ArgumentList @($vite, 'preview', '--host', '127.0.0.1', '--port', "$port", '--strictPort') `
    -WorkingDirectory $webRoot `
    -WindowStyle Hidden `
    -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'web-preview-5173.out.log') `
    -RedirectStandardError (Join-Path $logDir 'web-preview-5173.err.log')

  Write-RunLog "vite preview pid=$($process.Id)"

  while (-not $process.HasExited) {
    Start-Sleep -Seconds 5
  }

  Write-RunLog "vite preview exited code=$($process.ExitCode), restarting soon"
  Start-Sleep -Seconds 2
}
