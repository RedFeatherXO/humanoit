# Humanoit (perf/load-time) on Windows: starts Companion + Editor.
# Requirements: Node.js 22.12+ (https://nodejs.org), git. No Rust needed:
# the WASM kernels are embedded as base64, with a JS fallback.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js not found. Install Node 22.12+ from https://nodejs.org and retry.'
  exit 1
}
if (-not (Test-Path node_modules)) {
  Write-Host 'Installing dependencies (first run)...'
  npm ci
}

Write-Host 'Starting Companion on http://127.0.0.1:5868 ...'
Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$PSScriptRoot'; npm run companion"

Write-Host 'Starting Editor (first build takes a few minutes)...'
Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$PSScriptRoot'; npm run dev"

Write-Host 'When the editor window says it is ready, open http://127.0.0.1:5848/editor'
Write-Host 'First visit: click Connect, then Allow connection. Character files download via Companion.'
