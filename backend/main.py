from contextlib import asynccontextmanager
from typing import Dict, List, Optional

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from google import genai
from pydantic import BaseModel, Field

from .config import (
    FRONTEND_DIST_DIR,
    PDF_PATH,
    SOURCE_PDF_URL,
    get_api_key,
    is_real_pdf_binary,
    save_api_key,
    save_env_vars,
)
from .llm_factory import llm_factory
from .pdf_ingestor import render_page_png
from .rag_engine import PRIMARY_DOC_ID, SYSTEM_INSTRUCTION, rag_engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not rag_engine.corpus:
        rag_engine.initialize()
    yield


app = FastAPI(
    title="FortiGate 7.6 NetRAG API",
    description=(
        "Production Source-of-Truth Hybrid RAG Engine over FortiGate Administration (FortiOS 7.6) "
        "with Multi-Document Support and Multi-LLM Failover Factory."
    ),
    version="2.1.0",
    lifespan=lifespan,
)


@app.middleware("http")
async def ensure_corpus_loaded_middleware(request, call_next):
    if not rag_engine.corpus:
        rag_engine.initialize()
    return await call_next(request)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ApiKeyRequest(BaseModel):
    api_key: str = Field(..., min_length=10)


class ProviderConfigRequest(BaseModel):
    gemini_api_key: Optional[str] = None
    freellmapi_base_url: Optional[str] = None
    freellmapi_api_key: Optional[str] = None
    freellmapi_model: Optional[str] = None
    groq_api_key: Optional[str] = None
    groq_model: Optional[str] = None
    openrouter_api_key: Optional[str] = None
    openrouter_model: Optional[str] = None
    cerebras_api_key: Optional[str] = None
    cerebras_model: Optional[str] = None
    custom_llm_base_url: Optional[str] = None
    custom_llm_api_key: Optional[str] = None
    custom_llm_model: Optional[str] = None


class UserProvidersPayload(BaseModel):
    gemini_api_key: Optional[str] = None
    gemini_model: Optional[str] = None
    groq_api_key: Optional[str] = None
    groq_model: Optional[str] = None
    openrouter_api_key: Optional[str] = None
    openrouter_model: Optional[str] = None
    cerebras_api_key: Optional[str] = None
    cerebras_model: Optional[str] = None
    custom_base_url: Optional[str] = None
    custom_api_key: Optional[str] = None
    custom_model: Optional[str] = None


class TestProviderKeyRequest(BaseModel):
    provider: str = Field(..., min_length=2)
    api_key: str = Field(default="")
    model: str = Field(default="")
    base_url: str = Field(default="")


class ChatTurn(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    history: List[ChatTurn] = Field(default_factory=list)
    chapter_id: Optional[int] = None
    doc_ids: Optional[List[str]] = None
    model_route: Optional[str] = "auto"
    custom_system_prompt: Optional[str] = Field(default=None, max_length=4000)
    replace_system_prompt: bool = False
    user_providers: Optional[UserProvidersPayload] = None
    top_k: int = Field(default=8, ge=3, le=14)


@app.get("/api/health")
def healthcheck():
    return {
        "status": "ok",
        "corpus_ready": bool(rag_engine.corpus),
        "primary_chunks": len(rag_engine.primary_chunks),
        "extra_documents": len(rag_engine.extra_store.documents),
    }


@app.get("/api/status")
def get_status():
    return rag_engine.get_status()


@app.get("/api/providers")
def get_providers():
    return llm_factory.list_provider_status()


@app.post("/api/providers/configure")
def configure_providers(payload: ProviderConfigRequest):
    updates: Dict[str, str] = {}

    if payload.gemini_api_key is not None and payload.gemini_api_key.strip():
        cleaned_gemini = payload.gemini_api_key.strip()
        try:
            client = genai.Client(api_key=cleaned_gemini)
            client.models.embed_content(model="gemini-embedding-001", contents="FortiGate")
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Gemini API key validation failed: {str(exc)[:200]}",
            )
        updates["GEMINI_API_KEY"] = cleaned_gemini

    field_map = {
        "freellmapi_base_url": "FREELMAPI_BASE_URL",
        "freellmapi_api_key": "FREELMAPI_API_KEY",
        "freellmapi_model": "FREELMAPI_MODEL",
        "groq_api_key": "GROQ_API_KEY",
        "groq_model": "GROQ_MODEL",
        "openrouter_api_key": "OPENROUTER_API_KEY",
        "openrouter_model": "OPENROUTER_MODEL",
        "cerebras_api_key": "CEREBRAS_API_KEY",
        "cerebras_model": "CEREBRAS_MODEL",
        "custom_llm_base_url": "CUSTOM_LLM_BASE_URL",
        "custom_llm_api_key": "CUSTOM_LLM_API_KEY",
        "custom_llm_model": "CUSTOM_LLM_MODEL",
    }

    for attr, env_name in field_map.items():
        val = getattr(payload, attr)
        if val is not None:
            updates[env_name] = val.strip()

    if updates:
        save_env_vars(updates)
        llm_factory.clear_cooldowns()

    if updates.get("GEMINI_API_KEY"):
        rag_engine.start_background_indexing()

    return {"ok": True, "status": rag_engine.get_status()}


@app.post("/api/config/apikey")
def configure_api_key(payload: ApiKeyRequest):
    cleaned = payload.api_key.strip()
    try:
        client = genai.Client(api_key=cleaned)
        client.models.embed_content(model="gemini-embedding-001", contents="FortiGate")
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid Gemini API key or API unreachable: {str(exc)[:200]}",
        )

    save_api_key(cleaned)
    llm_factory.clear_cooldowns()
    status = rag_engine.start_background_indexing()
    return {"ok": True, "status": status}


@app.get("/api/chapters")
def get_chapters():
    return {
        "chapters": rag_engine.corpus.get("chapters", []),
        "total_pages": rag_engine.corpus.get("total_pages", 0),
    }


@app.get("/api/documents")
def list_documents():
    return {
        "primary_doc_id": PRIMARY_DOC_ID,
        "documents": rag_engine.list_documents(),
    }


@app.post("/api/documents/upload")
async def upload_document(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    raw_bytes = await file.read()
    try:
        doc_meta = rag_engine.add_uploaded_document(file.filename, raw_bytes)
        return {
            "ok": True,
            "document": doc_meta,
            "documents": rag_engine.list_documents(),
            "status": rag_engine.get_status(),
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str):
    try:
        deleted = rag_engine.delete_uploaded_document(doc_id)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    return {
        "ok": True,
        "documents": rag_engine.list_documents(),
        "status": rag_engine.get_status(),
    }


@app.get("/api/documents/{doc_id}/pages/{page_num}/image")
def get_document_page_image(
    doc_id: str,
    page_num: int,
    dpi: int = Query(default=150, ge=96, le=220),
):
    try:
        if doc_id == PRIMARY_DOC_ID:
            if not is_real_pdf_binary(PDF_PATH):
                raise HTTPException(status_code=404, detail="Primary PDF binary not available.")
            png_path = render_page_png(page_num, dpi=dpi)
        else:
            png_path = rag_engine.extra_store.render_extra_pdf_page(doc_id, page_num, dpi=dpi)
        return FileResponse(
            str(png_path),
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/pages/{page_num}")
def get_page_info(page_num: int):
    page = rag_engine.pages_by_num.get(page_num)
    if not page:
        raise HTTPException(status_code=404, detail=f"Page {page_num} not found")
    return {
        **page,
        "image_url": f"/api/pages/{page_num}/image",
        "pdf_binary_available": bool(is_real_pdf_binary(PDF_PATH) or SOURCE_PDF_URL),
        "total_pages": rag_engine.corpus.get("total_pages", 820),
    }


@app.get("/api/pages/{page_num}/image")
def get_page_image(page_num: int, dpi: int = Query(default=150, ge=96, le=240)):
    try:
        png_path = render_page_png(page_num, dpi=dpi)
        return FileResponse(
            str(png_path),
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/pdf")
def get_raw_pdf():
    if not is_real_pdf_binary(PDF_PATH):
        raise HTTPException(status_code=404, detail="PDF file not found")
    return FileResponse(str(PDF_PATH), media_type="application/pdf", filename=PDF_PATH.name)


@app.post("/api/index/start")
def trigger_indexing():
    if not get_api_key():
        raise HTTPException(status_code=400, detail="Configure Gemini API key first.")
    return rag_engine.start_background_indexing()


@app.get("/api/search")
def search_passages(
    q: str = Query(..., min_length=1),
    chapter_id: Optional[int] = Query(default=None),
    top_k: int = Query(default=8, ge=1, le=20),
):
    results, mode = rag_engine.retrieve(q, top_k=top_k, chapter_id=chapter_id)
    return {"query": q, "retrieval_mode": mode, "results": results}


@app.get("/api/prompt/default")
def get_default_system_prompt():
    return {"system_prompt": SYSTEM_INSTRUCTION}


@app.post("/api/providers/test")
def test_provider_key(payload: TestProviderKeyRequest):
    try:
        return llm_factory.test_single_route(
            provider=payload.provider,
            api_key=payload.api_key,
            model=payload.model,
            base_url=payload.base_url,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)[:220])


@app.post("/api/chat/stream")
def chat_stream(req: ChatRequest):
    history_dicts: List[Dict[str, str]] = [
        {"role": m.role, "content": m.content} for m in req.history
    ]
    user_prov_dict = (
        req.user_providers.model_dump(exclude_none=True)
        if req.user_providers is not None
        else None
    )
    return StreamingResponse(
        rag_engine.stream_chat(
            question=req.question,
            history=history_dicts,
            chapter_id=req.chapter_id,
            doc_ids=req.doc_ids,
            model_route=req.model_route or "auto",
            custom_system_prompt=req.custom_system_prompt,
            replace_system_prompt=req.replace_system_prompt,
            user_providers=user_prov_dict,
            top_k=req.top_k,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt():
    return "User-agent: *\nAllow: /\n"


# Serve built React SPA dynamically from frontend/dist
@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found")
    if FRONTEND_DIST_DIR.exists():
        dist_root = FRONTEND_DIST_DIR.resolve()
        if full_path:
            candidate = (dist_root / full_path).resolve()
            if candidate.is_relative_to(dist_root) and candidate.is_file():
                return FileResponse(str(candidate))
        index_file = dist_root / "index.html"
        if index_file.is_file():
            return FileResponse(str(index_file))
    return {
        "service": "FortiGate 7.6 NetRAG API",
        "docs": "/docs",
        "health": "/api/health",
    }
