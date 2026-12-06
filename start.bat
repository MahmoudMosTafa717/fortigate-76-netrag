@echo off
title FortiGate 7.6 NetRAG Server
cd /d "%~dp0"
echo Starting FortiGate 7.6 Source-of-Truth RAG Website on http://127.0.0.1:8000 ...
start "" http://127.0.0.1:8000
".\.venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
pause
