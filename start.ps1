$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "Starting FortiGate 7.6 Source-of-Truth RAG Website on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
& ".\.venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
