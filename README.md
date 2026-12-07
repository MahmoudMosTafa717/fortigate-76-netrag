---
title: FortiGate 7.6 NetRAG
emoji: 🛡️
colorFrom: red
colorTo: gray
sdk: docker
app_port: 8000
pinned: true
short_description: Bilingual Source-of-Truth Hybrid RAG for FortiGate 7.6
---

# FortiGate 7.6 NetRAG — Production Source-of-Truth Hybrid RAG Platform

[![CI/CD — Test, Build & Container Verify](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Lighthouse CWV Gate](https://img.shields.io/badge/Lighthouse-CWV%20Budget%20Gate-059669?logo=lighthouse&logoColor=white)](.github/workflows/lighthouse.yml)
[![Python 3.12 · FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20PyMuPDF-009688?logo=fastapi&logoColor=white)](backend/main.py)
[![React 18 · TypeScript](https://img.shields.io/badge/Frontend-React%2018%20%2B%20TypeScript-61DAFB?logo=react&logoColor=black)](frontend/src/App.tsx)

A **zero-hallucination, bilingual (Arabic + English) Retrieval-Augmented Generation (RAG)** web platform built around the 820-page reference book ***FortiGate Administration — FortiOS 7.6*** by Mohamed Sami (20 chapters, 669 indexed sections, 663 FortiGate GUI screenshots and network topology diagrams), extended with **multi-document uploads**, a **Multi-Provider LLM Factory with automatic failover**, and a synchronized **Source-of-Truth PDF Page Inspector**.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Sources["Knowledge Sources"]
        PDF["FortiGate 7.6(1).pdf<br/>820 Pages · 20 Chapters · 663 Visuals"]
        UPL["User Uploads<br/>PDF / MD / TXT / .conf"]
    end

    subgraph Ingestion["Structure-Aware Bilingual Pipeline"]
        NORM["Arabic-English Normalizer<br/>Ligature repair & CLI preservation"]
        CHUNK["Hierarchical Chunker<br/>Chapter →  Section → Pages"]
        PRE["Pre-Baked Index (5.47 MB)<br/>corpus_v1.json + embeddings_v1.npz"]
    end

    subgraph Retrieval["Hybrid Bilingual Retrieval"]
        BM25["BM25Okapi Lexical<br/>Exact CLI & Arabic stems"]
        VEC["Gemini 768d Vectors<br/>gemini-embedding-001"]
        RRF["Reciprocal Rank Fusion (RRF)"]
    end

    subgraph LLMFactory["Multi-LLM Failover Factory"]
        G38["Gemini 3.8 Flash"]
        G35["Gemini 3.5 Flash-Lite"]
        FREE["FreeLLMAPI /v1 Gateway<br/>(87 Free Providers)"]
        OAI["Groq / OpenRouter / Cerebras<br/>& Custom OpenAI /v1"]
    end

    subgraph UI["3-Pane Bilingual NOC Workbench"]
        RAIL["Left Rail<br/>Pinned Full Book + Collapsible<br/>Chapters Dropdown + Doc Library"]
        CHAT["Center Chat<br/>Auto RTL/LTR + Isolated CLI<br/>+ Clickable [p. N] Pills"]
        INSP["Right Page Inspector<br/>Live PNG Diagrams + Zoom<br/>+ Lightbox + Clean Text"]
    end

    PDF --> NORM --> CHUNK --> PRE
    UPL --> NORM
    PRE --> BM25 & VEC
    BM25 & VEC --> RRF --> LLMFactory
    G38 -. "429/503 Failover" .-> G35 -. "Failover" .-> FREE -. "Failover" .-> OAI
    LLMFactory -->|"SSE Token Stream"| CHAT
    CHAT <-->|"Click [p. N]"| INSP
    RAIL -->|"Scope / Toggle Docs"| RRF
```

---

## Key Engineering Highlights

| Capability | Implementation Details |
|---|---|
| **Zero-Wait Cold Start (5.47 MB Pre-Baked Index)** | All 820 pages are pre-parsed into `data/corpus_v1.json` (3.65 MB) and embedded into `data/embeddings_v1.npz` (1.82 MB, 669 × 768 normalized vectors). Production boots in `<0.5s` with **zero re-uploading or re-embedding**. |
| **Multi-Document Persistent RAG** | `FortiGate 7.6(1).pdf` is locked as the permanent Primary Source of Truth (`HTTP 403` deletion protection). Users can upload extra `.pdf`, `.md`, `.txt`, or FortiGate `.conf` files (`POST /api/documents/upload`), toggle them per query, and delete them cleanly. |
| **Bilingual Arabic + English Hybrid Search** | Repairs Word-to-PDF Arabic glyph splits (`الترافيك`, `الإنترنت`, `اللي`), stems Arabic prefixes (`ال`), preserves FortiOS CLI syntax (`SD-WAN`, `IPSec`, `FSSO`, `FIB`), and fuses **BM25Okapi** + **`gemini-embedding-001`** via **Reciprocal Rank Fusion (RRF)**. |
| **Multi-LLM Factory + Personal BYOK Keys** | `backend/llm_factory.py` orchestrates **Google Gemini** (`gemini-3.8-flash` → `gemini-3.5-flash-lite` → `gemini-3.5-flash`), **[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)** (`/v1` 87-provider router), **Groq**, **OpenRouter**, **Cerebras**, and custom `/v1` endpoints with automatic cooldown failover. Visitors can also add their own **browser-only BYOK keys** alongside server `.env` keys without overwriting shared config. |
| **Custom System Prompts & Saved Chat History** | Per-user **System Prompt & Answer Format** modal with 6 one-click presets (*Executive Bullets*, *CLI & GUI First*, *NSE4 Exam Study*, *Strict JSON*, *Arabic Tutor*, *Default*) plus append or full-override editing. ChatGPT-style **Saved Chats** sidebar tab persists multiple conversations in `localStorage` with instant search, inline rename, delete, and PDF page restoration. |
| **Strict Grounding & Live Page Inspector** | Low-temperature (`0.15`) strict grounding prompt refuses off-book hallucinations, matches the user's question language (**Arabic** or **English**), emits clickable `[p. N]` badges, and renders high-DPI PNG snapshots of cited FortiGate GUI screenshots & topology diagrams on demand. |
| **Accessible UI & Lighthouse CWV Gate** | WCAG 2.2 AA contrast tokens, `dir="auto"` bilingual prose with `unicode-bidi: isolate` CLI/citation chips, collapsible **Chapters & Sections (20)** dropdown keeping **Entire FortiOS 7.6 Book** pinned, plus a portable **Lighthouse CI** gate (`frontend/lighthouserc.cjs`). |

---

## Quick Start (Local Development)

### 1. Configure Environment Variables
Copy `.env.example` to `.env` and add at least one LLM key (Google Gemini powers both embeddings and primary chat):

```bash
cp .env.example .env
# Edit .env -> set GEMINI_API_KEY=... (and optional GROQ_API_KEY, OPENROUTER_API_KEY, FREELMAPI_BASE_URL)
```

### 2. Run Locally (Single Command)
```powershell
# Windows (PowerShell)
.\start.ps1
# or double-click start.bat
```
```bash
# Linux / macOS
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cd frontend && npm install && npm run build && cd ..
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
Open **http://127.0.0.1:8000**.

---

## Multi-LLM Factory & FreeLLMAPI Integration

You can switch models live from the top bar (**Auto Failover** or any pinned provider) or configure keys via **LLM Factory** in the UI / production environment variables:

| Provider | Environment Variables | Default Model |
|---|---|---|
| **Google Gemini (Primary)** | `GEMINI_API_KEY` | `gemini-3.8-flash` → `gemini-3.5-flash-lite` |
| **FreeLLMAPI Router** | `FREELMAPI_BASE_URL`, `FREELMAPI_API_KEY`, `FREELMAPI_MODEL` | `auto` (connects to [tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi) `/v1`) |
| **Groq (Free Tier)** | `GROQ_API_KEY`, `GROQ_MODEL` | `llama-3.3-70b-versatile` |
| **OpenRouter (Free Pool)** | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | `meta-llama/llama-3.3-70b-instruct:free` |
| **Cerebras (Free Tier)** | `CEREBRAS_API_KEY`, `CEREBRAS_MODEL` | `llama-3.3-70b` |
| **Custom OpenAI `/v1`** | `CUSTOM_LLM_BASE_URL`, `CUSTOM_LLM_API_KEY`, `CUSTOM_LLM_MODEL` | Any `/v1/chat/completions` endpoint |

---

## Production Deployment

Because the **5.47 MB pre-baked index** (`data/corpus_v1.json` + `data/embeddings_v1.npz`) is committed directly to the repository, **any container deployment starts instantly with the full 820-page book already chunked and embedded**.

For live PNG page previews of the 61 MB PDF in production, use either:
- **Option A (Git LFS / Hugging Face Spaces)**: `.gitattributes` tracks `*.pdf` via Git LFS so the PDF is bundled directly in the container.
- **Option B (Release Asset + `SOURCE_PDF_URL`)**: Upload `FortiGate 7.6(1).pdf` to a GitHub Release and set `SOURCE_PDF_URL` in production env vars — the server answers RAG queries immediately from the pre-baked index while fetching the PDF asynchronously in the background.

### Deploy Options
1. **Docker / Docker Compose**:
   ```bash
   docker compose up --build -d
   ```
2. **Hugging Face Spaces (Recommended Free 16 GB RAM Host)**:
   - Create a new **Docker Space**, connect this GitHub repo (or push via Git LFS), set `PORT=7860` and `GEMINI_API_KEY` (+ optional backup LLM keys) in **Settings → Secrets**.
3. **Render (One-Click Blueprint)**:
   - Connect this repository to Render using the included [`render.yaml`](render.yaml) blueprint and enter your `GEMINI_API_KEY` + backup provider keys in Environment Variables.

---

## Testing, CI/CD & Core Web Vitals

### Verified Google Lighthouse Audit (Production Build)

| Category / Metric | Measured Result | Budget |
|---|---:|---:|
| **Performance** | **100 / 100** | ≥ 90 |
| **Accessibility (WCAG 2.2 AA)** | **100 / 100** | ≥ 95 |
| **Best Practices** | **100 / 100** | ≥ 90 |
| **SEO** | **100 / 100** | ≥ 95 |
| **First Contentful Paint (FCP)** | **0.3 s** | ≤ 1.8 s |
| **Largest Contentful Paint (LCP)** | **0.7 s** | ≤ 2.5 s |
| **Total Blocking Time (TBT / INP proxy)** | **0 ms** | ≤ 200 ms |
| **Cumulative Layout Shift (CLS)** | **0.012** | ≤ 0.10 |
| **Server Response Time (TTFB)** | **10 ms** | ≤ 200 ms |

- **Backend Test Suite**: `pytest -v tests/` (verifies Arabic/English normalization, Multi-LLM automatic failover & cooldowns, document upload/delete lifecycle, primary book lock protection, and FastAPI endpoints).
- **CI/CD Pipelines**:
  - [`.github/workflows/ci.yml`](.github/workflows/ci.yml): Runs `pytest`, TypeScript typechecking + React bundle build, and full Docker image build + `/api/health` smoke test on every push & PR.
  - [`.github/workflows/lighthouse.yml`](.github/workflows/lighthouse.yml): Enforces median-of-3 Core Web Vitals budgets (`LCP ≤ 2500 ms`, `CLS ≤ 0.1`, `TBT ≤ 200 ms`, `Performance ≥ 90`, `Accessibility ≥ 95`, `SEO ≥ 95`, `Best Practices ≥ 90`) via [`frontend/lighthouserc.cjs`](frontend/lighthouserc.cjs).

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Container healthcheck & pre-baked corpus readiness |
| `GET` | `/api/status` | System telemetry, vector index progress, and provider pool status |
| `GET` | `/api/chapters` | All 20 TOC chapters with page ranges, section counts & visual counts |
| `GET` | `/api/documents` | Lists locked primary FortiGate 7.6 book + persistent uploaded docs |
| `POST` | `/api/documents/upload` | Upload & incrementally embed `.pdf`, `.txt`, `.md`, `.conf`, `.log` |
| `DELETE` | `/api/documents/{id}` | Remove an extra uploaded document (`403` on primary book) |
| `GET` | `/api/providers` | Secret-free LLM Factory status, routes, and cooldown health |
| `POST` | `/api/providers/configure` | Update server `.env` provider keys/endpoints at runtime |
| `POST` | `/api/providers/test` | Verify a user-supplied BYOK API key without persisting it on server |
| `GET` | `/api/prompt/default` | Retrieve base Source-of-Truth system prompt for inspection or editing |
| `POST` | `/api/chat/stream` | SSE streaming grounded RAG response with BYOK/env failover, custom prompt & citations |
| `GET` | `/api/pages/{n}/image` | Render cached high-DPI PNG snapshot of PDF page `n` |
