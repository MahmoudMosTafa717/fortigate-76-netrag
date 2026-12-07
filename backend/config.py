import os
from pathlib import Path
from typing import Dict
from dotenv import load_dotenv, set_key

# Use the OS native certificate store on Windows so HTTPS calls (Gemini SDK & requests) trust system CAs
try:
    import truststore
    truststore.inject_into_ssl()
except Exception:
    pass

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env"

if ENV_PATH.exists():
    load_dotenv(ENV_PATH, override=True)

PDF_FILENAME = "FortiGate 7.6(1).pdf"
PDF_PATH = ROOT_DIR / PDF_FILENAME
SOURCE_PDF_URL = os.environ.get("SOURCE_PDF_URL", "").strip()


def is_real_pdf_binary(path: Path = PDF_PATH) -> bool:
    """Return True only if `path` exists and is an actual PDF binary (not a ~130-byte Git LFS pointer)."""
    try:
        if not path.exists() or not path.is_file() or path.stat().st_size < 4096:
            return False
        with path.open("rb") as fh:
            header = fh.read(5)
        return header == b"%PDF-"
    except OSError:
        return False

DATA_DIR = ROOT_DIR / "data"
UPLOADS_DIR = DATA_DIR / "uploads"
PAGE_CACHE_DIR = DATA_DIR / "page_cache"
CORPUS_CACHE_PATH = DATA_DIR / "corpus_v1.json"
EMBEDDINGS_CACHE_PATH = DATA_DIR / "embeddings_v1.npz"
EXTRA_DOCS_META_PATH = DATA_DIR / "extra_docs.json"
EXTRA_EMBEDDINGS_PATH = DATA_DIR / "extra_embeddings.npz"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
PAGE_CACHE_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_CHAT_MODEL = "gemini-3.8-flash"
DEFAULT_FALLBACK_GEMINI_MODELS = [
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
]
DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIM = 768

ALLOWED_ENV_KEYS = {
    "GEMINI_API_KEY",
    "GEMINI_CHAT_MODEL",
    "GEMINI_EMBEDDING_MODEL",
    "GROQ_API_KEY",
    "GROQ_MODEL",
    "OPENROUTER_API_KEY",
    "OPENROUTER_MODEL",
    "CEREBRAS_API_KEY",
    "CEREBRAS_MODEL",
    "FREELMAPI_BASE_URL",
    "FREELMAPI_API_KEY",
    "FREELMAPI_MODEL",
    "CUSTOM_LLM_BASE_URL",
    "CUSTOM_LLM_API_KEY",
    "CUSTOM_LLM_MODEL",
}


def get_env(key: str, default: str = "") -> str:
    if ENV_PATH.exists():
        load_dotenv(ENV_PATH, override=False)
    val = os.environ.get(key)
    if val is None or not val.strip():
        return default
    return val.strip()


def save_env_vars(updates: Dict[str, str]) -> None:
    """Persist whitelisted config variables to local .env and active process env."""
    if not ENV_PATH.exists():
        ENV_PATH.write_text("", encoding="utf-8")

    for k, v in updates.items():
        if k not in ALLOWED_ENV_KEYS:
            continue
        cleaned = (v or "").strip()
        if cleaned:
            os.environ[k] = cleaned
            try:
                set_key(str(ENV_PATH), k, cleaned)
            except OSError:
                # Read-only filesystem in some serverless/container environments
                pass
        else:
            os.environ.pop(k, None)


def get_api_key() -> str:
    """Return the active Gemini API key from environment or .env."""
    return get_env("GEMINI_API_KEY") or get_env("GOOGLE_API_KEY")


def save_api_key(api_key: str) -> None:
    save_env_vars({"GEMINI_API_KEY": api_key})


def get_chat_model() -> str:
    model = get_env("GEMINI_CHAT_MODEL", DEFAULT_CHAT_MODEL)
    # Auto-upgrade deprecated gemini-2.5-flash for new API keys
    if model == "gemini-2.5-flash":
        return DEFAULT_CHAT_MODEL
    return model


def get_embedding_model() -> str:
    return get_env("GEMINI_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)
