import json
import re
import threading
import time
from typing import Any, Dict, Generator, List, Optional, Tuple

import numpy as np
from google import genai
from google.genai import types
from rank_bm25 import BM25Okapi

from .config import (
    EMBEDDING_DIM,
    EMBEDDINGS_CACHE_PATH,
    PDF_PATH,
    get_api_key,
    get_chat_model,
    get_embedding_model,
    is_real_pdf_binary,
)
from .doc_store import ExtraDocumentStore
from .llm_factory import llm_factory
from .normalizer import tokenize_bilingual
from .pdf_ingestor import build_or_load_corpus

PRIMARY_DOC_ID = "primary_fortigate_76"

SYSTEM_INSTRUCTION = """You are **FortiGate 7.6 Source-of-Truth Assistant**, a strict, zero-hallucination technical RAG assistant grounded EXCLUSIVELY in the provided `<KNOWLEDGE_EXCERPTS>` (primarily the book *"FortiGate Administration — FortiOS 7.6"* by Mohamed Sami, plus any user-uploaded reference documents when included).

### NON-NEGOTIABLE GROUNDING RULES
1. **SOURCE OF TRUTH ONLY**: Answer ONLY using facts, explanations, steps, GUI paths, and CLI commands explicitly present in `<KNOWLEDGE_EXCERPTS>`. Do NOT use external documentation, pre-trained general knowledge, or assumptions.
2. **HONEST OUT-OF-SCOPE HANDLING**: If the user's question (or part of it) is NOT answered in `<KNOWLEDGE_EXCERPTS>`, explicitly say so (e.g., in English: *"This information is not mentioned in the provided FortiGate 7.6 knowledge base."* / in Arabic: *"هذه المعلومة غير مذكورة في ملفات FortiGate 7.6 المرجعية."*). Never invent CLI syntax or parameters.
3. **MATCH THE USER'S QUESTION LANGUAGE**:
   - If the user's latest question is written primarily in **Arabic** (even with English networking terms like `SD-WAN`, `VDOM`, `FSSO`), answer in **clear, well-structured Arabic**, keeping FortiGate technical terms, GUI menu paths, and CLI commands in English.
   - If the user's latest question is written primarily in **English**, translate and synthesize the retrieved Arabic/English excerpts into **clear, well-structured English**.
4. **MANDATORY INLINE CITATIONS**:
   - For excerpts from the primary **FortiGate 7.6** book, cite pages inline in exact bracket format `[p. X]` (use separate tags like `[p. 91] [p. 92]` so every badge is clickable).
   - For excerpts from an uploaded user file, cite both filename and page like `[filename · p. X]`.
   - Never cite page numbers that do not appear in `<KNOWLEDGE_EXCERPTS>`.
5. **DIAGRAMS & GUI SCREENSHOTS**:
   - When an excerpt notes `Visuals on page` and a diagram/GUI screenshot is relevant, briefly point the user to click `[p. X]` to inspect the visual in the Page Inspector.
6. **FORMATTING**:
   - Use crisp headings, bullet points, and fenced code blocks (` ```cli `) for FortiOS commands or GUI paths (`System > Network > Interfaces`).
"""


def _detect_dominant_language(text: str) -> str:
    arabic_chars = len(re.findall(r"[\u0600-\u06FF]", text))
    latin_chars = len(re.findall(r"[A-Za-z]", text))
    if arabic_chars > 0 and arabic_chars >= latin_chars * 0.35:
        return "Arabic"
    return "English"


class FortiGateRAGEngine:
    def __init__(self) -> None:
        self.corpus: Dict[str, Any] = {}
        self.primary_chunks: List[Dict[str, Any]] = []
        self.pages_by_num: Dict[int, Dict[str, Any]] = {}
        self.chapters_by_id: Dict[int, Dict[str, Any]] = {}

        # Primary dense vector index (N_primary x EMBEDDING_DIM, L2-normalized)
        self.primary_embeddings: Optional[np.ndarray] = None
        self.primary_embedded_mask: Optional[np.ndarray] = None

        # Persistent extra uploaded documents
        self.extra_store = ExtraDocumentStore()

        # Combined BM25 + unified chunk/vector view
        self.all_chunks: List[Dict[str, Any]] = []
        self.bm25: Optional[BM25Okapi] = None

        # Background indexing state for primary PDF
        self._lock = threading.Lock()
        self.index_status: str = "idle"  # idle | indexing | ready | error
        self.index_message: str = "Waiting for Gemini API key to build semantic vectors."
        self.embedded_count: int = 0
        self._index_thread: Optional[threading.Thread] = None

    def initialize(self, force_rebuild_corpus: bool = False) -> None:
        """Load pre-baked FortiGate 7.6 corpus & vectors in <0.5s, plus any extra uploaded docs."""
        self.corpus = build_or_load_corpus(force_rebuild=force_rebuild_corpus)
        raw_chunks = self.corpus["chunks"]
        # Ensure primary chunks carry doc_id metadata
        self.primary_chunks = []
        for chk in raw_chunks:
            enriched = dict(chk)
            enriched.setdefault("doc_id", PRIMARY_DOC_ID)
            enriched.setdefault("doc_title", self.corpus.get("filename", "FortiGate 7.6(1).pdf"))
            enriched.setdefault("is_primary", True)
            self.primary_chunks.append(enriched)

        self.pages_by_num = {p["page_num"]: p for p in self.corpus["pages"]}
        self.chapters_by_id = {c["id"]: c for c in self.corpus["all_chapters"]}

        self.extra_store.load()
        self._load_cached_embeddings()
        self._rebuild_unified_bm25()

        if get_api_key() and self.index_status != "ready":
            self.start_background_indexing()

    def _rebuild_unified_bm25(self) -> None:
        with self._lock:
            self.all_chunks = self.primary_chunks + self.extra_store.chunks
            tokenized = [
                tokenize_bilingual(
                    f"{c.get('doc_title', '')} {c['chapter_title']} {c['section_title']} {c['section_title']} {c['text']}"
                )
                for c in self.all_chunks
            ]
            self.bm25 = BM25Okapi(tokenized) if tokenized else None

    def _expected_embedding_sig(self) -> str:
        return f"{self.corpus.get('signature', '')}::{get_embedding_model()}::{EMBEDDING_DIM}::{len(self.primary_chunks)}"

    def _load_cached_embeddings(self) -> None:
        n = len(self.primary_chunks)
        if not EMBEDDINGS_CACHE_PATH.exists():
            self.primary_embeddings = np.zeros((n, EMBEDDING_DIM), dtype=np.float32)
            self.primary_embedded_mask = np.zeros(n, dtype=bool)
            self.embedded_count = 0
            self.index_status = "idle"
            self.index_message = (
                "BM25 lexical index ready. Add Gemini API key to build semantic vectors."
                if not get_api_key()
                else "Ready to build semantic vector index."
            )
            return

        try:
            data = np.load(str(EMBEDDINGS_CACHE_PATH), allow_pickle=False)
            sig = str(data["signature"][0]) if "signature" in data else ""
            vecs = data["embeddings"].astype(np.float32)
            mask = data["mask"].astype(bool)
            # Accept cache if exact shape + model + dim + chunk count match (resilient across git checkout mtime shifts)
            model_marker = f"::{get_embedding_model()}::{EMBEDDING_DIM}::{n}"
            if (sig == self._expected_embedding_sig() or sig.endswith(model_marker)) and vecs.shape == (n, EMBEDDING_DIM):
                self.primary_embeddings = vecs
                self.primary_embedded_mask = mask
                self.embedded_count = int(mask.sum())
                if self.embedded_count == n:
                    self.index_status = "ready"
                    self.index_message = f"Pre-baked Hybrid Index active ({n} semantic + BM25 sections)."
                else:
                    self.index_status = "idle"
                    self.index_message = f"Partial vector cache loaded ({self.embedded_count}/{n} chunks)."
                return
        except Exception:
            pass

        self.primary_embeddings = np.zeros((n, EMBEDDING_DIM), dtype=np.float32)
        self.primary_embedded_mask = np.zeros(n, dtype=bool)
        self.embedded_count = 0
        self.index_status = "idle"

    def _save_embeddings_checkpoint(self) -> None:
        if self.primary_embeddings is None or self.primary_embedded_mask is None:
            return
        np.savez_compressed(
            str(EMBEDDINGS_CACHE_PATH),
            embeddings=self.primary_embeddings,
            mask=self.primary_embedded_mask,
            signature=np.array([self._expected_embedding_sig()]),
        )

    def list_documents(self) -> List[Dict[str, Any]]:
        primary_done = (
            int(self.primary_embedded_mask.sum())
            if self.primary_embedded_mask is not None
            else 0
        )
        primary_doc = {
            "id": PRIMARY_DOC_ID,
            "title": self.corpus.get("title", "FortiGate Administration — FortiOS 7.6"),
            "filename": self.corpus.get("filename", "FortiGate 7.6(1).pdf"),
            "file_type": "pdf",
            "total_pages": self.corpus.get("total_pages", 820),
            "chunk_count": len(self.primary_chunks),
            "embedded_count": primary_done,
            "is_primary": True,
            "pdf_binary_available": is_real_pdf_binary(PDF_PATH),
        }
        extras = [
            {k: v for k, v in d.items() if k != "stored_path"}
            for d in self.extra_store.documents
        ]
        return [primary_doc] + extras

    def add_uploaded_document(self, filename: str, raw_bytes: bytes) -> Dict[str, Any]:
        meta = self.extra_store.add_document(filename, raw_bytes)
        self._rebuild_unified_bm25()
        return {k: v for k, v in meta.items() if k != "stored_path"}

    def delete_uploaded_document(self, doc_id: str) -> bool:
        if doc_id == PRIMARY_DOC_ID:
            raise PermissionError("The primary FortiGate 7.6 book is locked as the core Source of Truth.")
        removed = self.extra_store.delete_document(doc_id)
        if removed:
            self._rebuild_unified_bm25()
        return removed

    def get_status(self) -> Dict[str, Any]:
        has_gemini = bool(get_api_key())
        has_any_llm = llm_factory.has_any_configured_llm()
        total = len(self.primary_chunks)
        done = int(self.primary_embedded_mask.sum()) if self.primary_embedded_mask is not None else 0
        extra_chunks = len(self.extra_store.chunks)
        return {
            "pdf_loaded": bool(self.corpus),
            "pdf_binary_available": is_real_pdf_binary(PDF_PATH),
            "title": self.corpus.get("title", ""),
            "author": self.corpus.get("author", ""),
            "filename": self.corpus.get("filename", ""),
            "total_pages": self.corpus.get("total_pages", 0),
            "total_images": self.corpus.get("total_images", 0),
            "total_chapters": len(self.corpus.get("chapters", [])),
            "total_chunks": total,
            "extra_documents_count": len(self.extra_store.documents),
            "extra_chunks_count": extra_chunks,
            "api_key_configured": has_gemini,
            "any_llm_configured": has_any_llm,
            "chat_model": get_chat_model(),
            "embedding_model": get_embedding_model(),
            "index_status": self.index_status,
            "index_message": self.index_message,
            "embedded_chunks": done,
            "progress_pct": round((done / total) * 100, 1) if total else 0.0,
            "providers": llm_factory.list_provider_status(),
        }

    def start_background_indexing(self) -> Dict[str, Any]:
        api_key = get_api_key()
        if not api_key:
            self.index_status = "error"
            self.index_message = "No Gemini API key configured."
            return self.get_status()

        with self._lock:
            if self._index_thread and self._index_thread.is_alive():
                return self.get_status()
            if (
                self.primary_embedded_mask is not None
                and int(self.primary_embedded_mask.sum()) == len(self.primary_chunks)
            ):
                self.index_status = "ready"
                self.index_message = f"Pre-baked Hybrid Index active ({len(self.primary_chunks)} sections)."
                return self.get_status()

            self.index_status = "indexing"
            self.index_message = "Starting Gemini multilingual vector indexing..."
            self._index_thread = threading.Thread(target=self._indexing_worker, daemon=True)
            self._index_thread.start()

        return self.get_status()

    def _indexing_worker(self) -> None:
        try:
            api_key = get_api_key()
            client = genai.Client(api_key=api_key)
            emb_model = get_embedding_model()
            assert self.primary_embeddings is not None and self.primary_embedded_mask is not None

            pending_indices = [
                i for i, done in enumerate(self.primary_embedded_mask.tolist()) if not done
            ]
            batch_size = 64
            total = len(self.primary_chunks)

            for start in range(0, len(pending_indices), batch_size):
                current_key = get_api_key()
                if current_key != api_key and current_key:
                    api_key = current_key
                    client = genai.Client(api_key=api_key)

                batch_idxs = pending_indices[start : start + batch_size]
                batch_texts = [self.primary_chunks[idx]["embedding_text"] for idx in batch_idxs]

                retries = 0
                while True:
                    try:
                        resp = client.models.embed_content(
                            model=emb_model,
                            contents=batch_texts,
                            config=types.EmbedContentConfig(
                                task_type="RETRIEVAL_DOCUMENT",
                                output_dimensionality=EMBEDDING_DIM,
                            ),
                        )
                        break
                    except Exception as exc:
                        err_str = str(exc)
                        retries += 1
                        if ("429" in err_str or "RESOURCE_EXHAUSTED" in err_str) and retries <= 6:
                            wait_s = min(60, 10 * retries)
                            done_now = int(self.primary_embedded_mask.sum())
                            self.index_message = (
                                f"Gemini rate limit — pausing {wait_s}s "
                                f"({done_now}/{total} chunks indexed)..."
                            )
                            time.sleep(wait_s)
                            continue
                        raise

                for idx, emb_obj in zip(batch_idxs, resp.embeddings):
                    vec = np.array(emb_obj.values, dtype=np.float32)
                    norm = float(np.linalg.norm(vec))
                    if norm > 0:
                        vec = vec / norm
                    self.primary_embeddings[idx] = vec
                    self.primary_embedded_mask[idx] = True

                self.embedded_count = int(self.primary_embedded_mask.sum())
                self.index_message = (
                    f"Indexing semantic embeddings: {self.embedded_count}/{total} chunks..."
                )
                self._save_embeddings_checkpoint()
                time.sleep(0.35)

            self.index_status = "ready"
            self.index_message = (
                f"Hybrid RAG ready — {total} chunks indexed with Gemini + BM25."
            )
        except Exception as exc:
            self.index_status = "error"
            self.index_message = f"Indexing error: {str(exc)[:220]}"

    def _get_combined_vectors(self) -> Tuple[Optional[np.ndarray], Optional[np.ndarray]]:
        if self.primary_embeddings is None or self.primary_embedded_mask is None:
            return None, None
        if len(self.extra_store.embeddings) == 0:
            return self.primary_embeddings, self.primary_embedded_mask
        return (
            np.vstack([self.primary_embeddings, self.extra_store.embeddings]),
            np.concatenate([self.primary_embedded_mask, self.extra_store.embedded_mask]),
        )

    def _embed_query(
        self, query: str, user_gemini_key: Optional[str] = None
    ) -> Optional[np.ndarray]:
        api_key = (user_gemini_key or "").strip() or get_api_key()
        if not api_key:
            return None
        try:
            client = genai.Client(api_key=api_key)
            resp = client.models.embed_content(
                model=get_embedding_model(),
                contents=query,
                config=types.EmbedContentConfig(
                    task_type="RETRIEVAL_QUERY",
                    output_dimensionality=EMBEDDING_DIM,
                ),
            )
            vec = np.array(resp.embeddings[0].values, dtype=np.float32)
            norm = float(np.linalg.norm(vec))
            return vec / norm if norm > 0 else vec
        except Exception:
            return None

    def retrieve(
        self,
        query: str,
        top_k: int = 8,
        chapter_id: Optional[int] = None,
        doc_ids: Optional[List[str]] = None,
        user_gemini_key: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], str]:
        """Hybrid retrieval across the primary FortiGate book + active uploaded documents via RRF."""
        chunks = self.all_chunks
        if not chunks or self.bm25 is None:
            return [], "none"

        allowed_docs = set(doc_ids) if doc_ids else None
        candidate_mask = np.ones(len(chunks), dtype=bool)

        for i, chk in enumerate(chunks):
            if allowed_docs is not None and chk.get("doc_id", PRIMARY_DOC_ID) not in allowed_docs:
                candidate_mask[i] = False
                continue
            if chapter_id is not None and chapter_id > 0:
                if chk.get("doc_id", PRIMARY_DOC_ID) != PRIMARY_DOC_ID or chk["chapter_id"] != chapter_id:
                    candidate_mask[i] = False

        if not candidate_mask.any():
            candidate_mask = np.ones(len(chunks), dtype=bool)

        q_tokens = tokenize_bilingual(query)
        bm25_scores = (
            self.bm25.get_scores(q_tokens)
            if q_tokens
            else np.zeros(len(chunks), dtype=np.float64)
        )

        q_lower = query.lower()
        heading_bonus = np.zeros(len(chunks), dtype=np.float64)
        for i, chk in enumerate(chunks):
            if not candidate_mask[i]:
                continue
            sec_low = chk["section_title"].lower()
            ch_low = chk["chapter_title"].lower()
            if len(q_lower) >= 4 and q_lower in sec_low:
                heading_bonus[i] += 6.0
            for tok in q_tokens:
                if len(tok) >= 3 and (tok in sec_low or tok in ch_low):
                    heading_bonus[i] += 1.5

        combined_lexical = np.where(candidate_mask, bm25_scores + heading_bonus, -1e9)
        lex_order = np.argsort(-combined_lexical)[:40]

        rrf_scores: Dict[int, float] = {}
        rrf_k = 50.0

        for rank, idx_val in enumerate(lex_order):
            idx = int(idx_val)
            if candidate_mask[idx] and combined_lexical[idx] > 0:
                rrf_scores[idx] = rrf_scores.get(idx, 0.0) + (1.0 / (rrf_k + rank + 1))

        retrieval_mode = "bm25_lexical"
        sem_scores_map: Dict[int, float] = {}

        all_vecs, all_mask = self._get_combined_vectors()
        if all_vecs is not None and all_mask is not None and len(all_vecs) == len(chunks) and bool(all_mask.any()):
            q_vec = self._embed_query(query, user_gemini_key=user_gemini_key)
            if q_vec is not None:
                valid_vec_mask = candidate_mask & all_mask
                if valid_vec_mask.any():
                    sims = all_vecs @ q_vec
                    sims_masked = np.where(valid_vec_mask, sims, -2.0)
                    sem_order = np.argsort(-sims_masked)[:40]
                    for rank, idx_val in enumerate(sem_order):
                        idx = int(idx_val)
                        if not valid_vec_mask[idx]:
                            continue
                        sem_scores_map[idx] = float(sims[idx])
                        rrf_scores[idx] = rrf_scores.get(idx, 0.0) + (1.35 / (rrf_k + rank + 1))
                    retrieval_mode = (
                        "hybrid_gemini_bm25"
                        if int(all_mask.sum()) == len(chunks)
                        else "hybrid_partial_bm25"
                    )

        if not rrf_scores:
            fallback_idxs = np.where(candidate_mask)[0][:top_k]
            rrf_scores = {int(i): 0.001 for i in fallback_idxs}

        ranked = sorted(rrf_scores.items(), key=lambda kv: kv[1], reverse=True)[:top_k]

        results: List[Dict[str, Any]] = []
        for idx, fused_score in ranked:
            chk = chunks[idx]
            results.append(
                {
                    "id": chk["id"],
                    "doc_id": chk.get("doc_id", PRIMARY_DOC_ID),
                    "doc_title": chk.get("doc_title", self.corpus.get("filename", "FortiGate 7.6(1).pdf")),
                    "is_primary": chk.get("is_primary", True),
                    "chapter_id": chk["chapter_id"],
                    "chapter_number": chk["chapter_number"],
                    "chapter_title": chk["chapter_title"],
                    "section_title": chk["section_title"],
                    "pages": chk["pages"],
                    "primary_page": chk["primary_page"],
                    "has_visuals": chk["has_visuals"],
                    "image_count": chk["image_count"],
                    "text": chk["text"],
                    "score": round(fused_score * 100, 2),
                    "semantic_similarity": (
                        round(sem_scores_map[idx], 4) if idx in sem_scores_map else None
                    ),
                }
            )

        return results, retrieval_mode

    def _build_rag_prompt(
        self,
        question: str,
        retrieved: List[Dict[str, Any]],
        history: Optional[List[Dict[str, str]]] = None,
    ) -> str:
        target_lang = _detect_dominant_language(question)

        excerpts_parts: List[str] = []
        for i, item in enumerate(retrieved, start=1):
            pages_str = ", ".join(f"p. {p}" for p in item["pages"])
            visual_note = (
                f" | Visuals on page: Yes ({item['image_count']} diagram/GUI screenshot(s))"
                if item["has_visuals"]
                else ""
            )
            source_header = (
                f"Primary Book — Chapter {item['chapter_number']}: {item['chapter_title']}"
                if item.get("is_primary", True)
                else f"Uploaded File — {item['doc_title']}"
            )
            excerpts_parts.append(
                f"--- EXCERPT {i} ---\n"
                f"Source: {source_header}\n"
                f"Section: {item['section_title']}\n"
                f"Pages: {pages_str}{visual_note}\n"
                f"Content:\n{item['text']}\n"
            )

        history_block = ""
        if history:
            recent = history[-4:]
            formatted_turns = []
            for msg in recent:
                role = "User" if msg.get("role") == "user" else "Assistant"
                content = (msg.get("content") or "").strip()
                if content:
                    formatted_turns.append(f"{role}: {content[:500]}")
            if formatted_turns:
                history_block = (
                    "<CONVERSATION_CONTEXT>\n"
                    + "\n".join(formatted_turns)
                    + "\n</CONVERSATION_CONTEXT>\n\n"
                )

        return (
            f"{history_block}"
            f"<KNOWLEDGE_EXCERPTS>\n"
            + "\n".join(excerpts_parts)
            + "</KNOWLEDGE_EXCERPTS>\n\n"
            f"<USER_QUESTION>\n{question}\n</USER_QUESTION>\n\n"
            f"Target response language: **{target_lang}** (matching the user's question). "
            f"Remember: Use ONLY `<KNOWLEDGE_EXCERPTS>`, include clickable page citations in the exact form `[p. N]` "
            f"(for primary book pages), and clearly state if the requested detail is not present in the excerpts."
        )

    def _contextualize_search_query(
        self, question: str, history: Optional[List[Dict[str, str]]]
    ) -> str:
        if not history:
            return question
        if len(question.split()) <= 7:
            prev_users = [m.get("content", "") for m in history if m.get("role") == "user"]
            if prev_users:
                return f"{prev_users[-1]} {question}"
        return question

    def _compose_system_instruction(
        self,
        custom_system_prompt: Optional[str] = None,
        replace_system_prompt: bool = False,
    ) -> str:
        cleaned = (custom_system_prompt or "").strip()
        if not cleaned:
            return SYSTEM_INSTRUCTION
        if replace_system_prompt:
            return cleaned
        return (
            f"{SYSTEM_INSTRUCTION}\n\n"
            f"### USER CUSTOM FORMAT & STYLE INSTRUCTIONS\n"
            f"Follow the user's preferred response structure/format below while STRICTLY obeying the Source-of-Truth grounding & `[p. X]` citation rules above:\n"
            f"{cleaned}"
        )

    def stream_chat(
        self,
        question: str,
        history: Optional[List[Dict[str, str]]] = None,
        chapter_id: Optional[int] = None,
        doc_ids: Optional[List[str]] = None,
        model_route: Optional[str] = "auto",
        custom_system_prompt: Optional[str] = None,
        replace_system_prompt: bool = False,
        user_providers: Optional[Dict[str, Any]] = None,
        top_k: int = 8,
    ) -> Generator[str, None, None]:
        """Yield SSE events: retrieved sources -> active LLM route metadata -> streamed deltas -> done."""
        search_q = self._contextualize_search_query(question, history)
        user_gemini_key = (user_providers or {}).get("gemini_api_key")
        retrieved, mode = self.retrieve(
            search_q,
            top_k=top_k,
            chapter_id=chapter_id,
            doc_ids=doc_ids,
            user_gemini_key=user_gemini_key,
        )

        yield f"data: {json.dumps({'type': 'sources', 'retrieval_mode': mode, 'sources': retrieved}, ensure_ascii=False)}\n\n"

        if not llm_factory.has_any_configured_llm(user_providers=user_providers):
            msg = (
                "يرجى إضافة مفتاح **LLM API** (شخصي أو من إعدادات السيرفر) من زر **LLM Factory** أعلى الصفحة لتفعيل الإجابات الذكية."
                if _detect_dominant_language(question) == "Arabic"
                else "Please configure at least one LLM provider (your personal BYOK key or server env key) in **LLM Factory** to generate AI answers."
            )
            yield f"data: {json.dumps({'type': 'delta', 'text': msg}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n"
            return

        if not retrieved:
            no_res = (
                "لم يتم العثور على أي نصوص مطابقة في قاعدة المعرفة."
                if _detect_dominant_language(question) == "Arabic"
                else "No matching passages were found in the selected knowledge sources."
            )
            yield f"data: {json.dumps({'type': 'delta', 'text': no_res}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n"
            return

        prompt = self._build_rag_prompt(question, retrieved, history)
        effective_system = self._compose_system_instruction(
            custom_system_prompt=custom_system_prompt,
            replace_system_prompt=replace_system_prompt,
        )
        try:
            for event_kind, payload in llm_factory.stream_with_failover(
                system_instruction=effective_system,
                prompt=prompt,
                preferred_route_id=model_route or "auto",
                temperature=0.15,
                user_providers=user_providers,
            ):
                if event_kind == "meta":
                    yield f"data: {json.dumps({'type': 'model', **payload}, ensure_ascii=False)}\n\n"
                elif event_kind == "delta":
                    yield f"data: {json.dumps({'type': 'delta', 'text': payload}, ensure_ascii=False)}\n\n"

            yield f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"


rag_engine = FortiGateRAGEngine()
