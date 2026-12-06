"""Persistent storage, parsing, and vector caching for additional user-uploaded RAG documents."""

import json
import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pymupdf
import pypdf
from google import genai
from google.genai import types

from .config import (
    EMBEDDING_DIM,
    EXTRA_DOCS_META_PATH,
    EXTRA_EMBEDDINGS_PATH,
    PAGE_CACHE_DIR,
    UPLOADS_DIR,
    get_api_key,
    get_embedding_model,
)
from .normalizer import clean_page_text

ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md", ".conf", ".log"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB
EXTRA_CHUNK_CHARS = 1500
EXTRA_OVERLAP_CHARS = 220


def _sanitize_filename(name: str) -> str:
    base = Path(name).name
    cleaned = re.sub(r"[^A-Za-z0-9._\-\u0600-\u06FF ]+", "_", base).strip()
    return cleaned or "document.txt"


def _chunk_text_segments(
    segments: List[Tuple[int, str]],
    max_chars: int = EXTRA_CHUNK_CHARS,
    overlap_chars: int = EXTRA_OVERLAP_CHARS,
) -> List[Tuple[List[int], str]]:
    chunks: List[Tuple[List[int], str]] = []
    buf: List[Tuple[int, str]] = []
    buf_len = 0

    for page_num, seg in segments:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", seg) if p.strip()]
        if not paragraphs and seg.strip():
            paragraphs = [seg.strip()]
        for para in paragraphs:
            # Break very large single paragraphs (e.g. FortiGate .conf blocks) cleanly by lines
            sub_parts = [para]
            if len(para) > max_chars:
                lines = para.splitlines()
                sub_parts = []
                cur_lines: List[str] = []
                cur_l = 0
                for ln in lines:
                    if cur_lines and cur_l + len(ln) + 1 > max_chars:
                        sub_parts.append("\n".join(cur_lines))
                        cur_lines = cur_lines[-3:]
                        cur_l = sum(len(x) + 1 for x in cur_lines)
                    cur_lines.append(ln)
                    cur_l += len(ln) + 1
                if cur_lines:
                    sub_parts.append("\n".join(cur_lines))

            for part in sub_parts:
                part_len = len(part) + 2
                if buf and buf_len + part_len > max_chars:
                    pages = sorted({p for p, _ in buf})
                    body = "\n\n".join(t for _, t in buf).strip()
                    if body:
                        chunks.append((pages, body))

                    ov: List[Tuple[int, str]] = []
                    ov_len = 0
                    for prev_p, prev_t in reversed(buf):
                        if ov_len + len(prev_t) <= overlap_chars or not ov:
                            ov.insert(0, (prev_p, prev_t))
                            ov_len += len(prev_t)
                            if ov_len >= overlap_chars:
                                break
                        else:
                            break
                    buf = ov
                    buf_len = sum(len(t) + 2 for _, t in buf)

                buf.append((page_num, part))
                buf_len += part_len

    if buf:
        pages = sorted({p for p, _ in buf})
        body = "\n\n".join(t for _, t in buf).strip()
        if body:
            chunks.append((pages, body))

    return chunks


class ExtraDocumentStore:
    """Manages persistent uploaded documents and their normalized embedding matrices."""

    def __init__(self) -> None:
        self.documents: List[Dict[str, Any]] = []
        self.chunks: List[Dict[str, Any]] = []
        self.embeddings: np.ndarray = np.zeros((0, EMBEDDING_DIM), dtype=np.float32)
        self.embedded_mask: np.ndarray = np.zeros(0, dtype=bool)
        self.load()

    def load(self) -> None:
        if not EXTRA_DOCS_META_PATH.exists():
            self.documents = []
            self.chunks = []
            self.embeddings = np.zeros((0, EMBEDDING_DIM), dtype=np.float32)
            self.embedded_mask = np.zeros(0, dtype=bool)
            return

        try:
            raw = json.loads(EXTRA_DOCS_META_PATH.read_text(encoding="utf-8"))
            self.documents = raw.get("documents", [])
            self.chunks = raw.get("chunks", [])
        except Exception:
            self.documents = []
            self.chunks = []

        n = len(self.chunks)
        if EXTRA_EMBEDDINGS_PATH.exists() and n > 0:
            try:
                data = np.load(str(EXTRA_EMBEDDINGS_PATH), allow_pickle=False)
                vecs = data["embeddings"].astype(np.float32)
                mask = data["mask"].astype(bool)
                if vecs.shape == (n, EMBEDDING_DIM) and len(mask) == n:
                    self.embeddings = vecs
                    self.embedded_mask = mask
                    return
            except Exception:
                pass

        self.embeddings = np.zeros((n, EMBEDDING_DIM), dtype=np.float32)
        self.embedded_mask = np.zeros(n, dtype=bool)

    def save(self) -> None:
        EXTRA_DOCS_META_PATH.write_text(
            json.dumps(
                {"documents": self.documents, "chunks": self.chunks},
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        np.savez_compressed(
            str(EXTRA_EMBEDDINGS_PATH),
            embeddings=self.embeddings,
            mask=self.embedded_mask,
        )

    def _embed_texts(self, texts: List[str]) -> Tuple[np.ndarray, np.ndarray]:
        n = len(texts)
        vecs = np.zeros((n, EMBEDDING_DIM), dtype=np.float32)
        mask = np.zeros(n, dtype=bool)

        api_key = get_api_key()
        if not api_key or n == 0:
            return vecs, mask

        client = genai.Client(api_key=api_key)
        emb_model = get_embedding_model()
        batch_size = 64

        for start in range(0, n, batch_size):
            batch = texts[start : start + batch_size]
            try:
                resp = client.models.embed_content(
                    model=emb_model,
                    contents=batch,
                    config=types.EmbedContentConfig(
                        task_type="RETRIEVAL_DOCUMENT",
                        output_dimensionality=EMBEDDING_DIM,
                    ),
                )
                for offset, emb_obj in enumerate(resp.embeddings):
                    v = np.array(emb_obj.values, dtype=np.float32)
                    norm = float(np.linalg.norm(v))
                    vecs[start + offset] = v / norm if norm > 0 else v
                    mask[start + offset] = True
            except Exception:
                # Keep BM25 searchable even if embedding API is rate-limited
                break

        return vecs, mask

    def add_document(self, filename: str, raw_bytes: bytes) -> Dict[str, Any]:
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            raise ValueError("File exceeds the 25 MB upload limit.")

        safe_name = _sanitize_filename(filename)
        ext = Path(safe_name).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise ValueError(
                f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}"
            )

        doc_id = f"doc_{uuid.uuid4().hex[:10]}"
        stored_path = UPLOADS_DIR / f"{doc_id}_{safe_name}"
        stored_path.write_bytes(raw_bytes)

        segments: List[Tuple[int, str]] = []
        image_counts: List[int] = []
        total_pages = 1

        try:
            if ext == ".pdf":
                mupdf_doc = pymupdf.open(str(stored_path))
                total_pages = len(mupdf_doc)
                for p in range(total_pages):
                    image_counts.append(len(mupdf_doc[p].get_images()))
                mupdf_doc.close()

                reader = pypdf.PdfReader(str(stored_path))
                for idx in range(total_pages):
                    txt = clean_page_text(reader.pages[idx].extract_text() or "")
                    if txt:
                        segments.append((idx + 1, txt))
            else:
                decoded = raw_bytes.decode("utf-8", errors="replace").strip()
                if decoded:
                    segments.append((1, decoded))
                image_counts = [0]
                total_pages = 1
        except Exception as exc:
            stored_path.unlink(missing_ok=True)
            raise ValueError(f"Failed to parse uploaded file: {str(exc)[:180]}")

        chunk_blocks = _chunk_text_segments(segments)
        if not chunk_blocks:
            stored_path.unlink(missing_ok=True)
            raise ValueError("No readable text could be extracted from this file.")

        new_chunks: List[Dict[str, Any]] = []
        for idx, (pages, body) in enumerate(chunk_blocks, start=1):
            p_label = (
                f"p. {pages[0]}" if len(pages) == 1 else f"pp. {pages[0]}-{pages[-1]}"
            )
            imgs = sum(image_counts[p - 1] for p in pages if p - 1 < len(image_counts))
            # Use first non-empty line or Part N as section title
            first_line = next((ln.strip("# -") for ln in body.splitlines() if ln.strip()), "")
            section_title = first_line[:70] if len(first_line) >= 4 else f"Excerpt {idx}"
            breadcrumb = f"[Uploaded Document: {safe_name} | Section: {section_title} | {p_label}]"
            new_chunks.append(
                {
                    "id": f"{doc_id}_chk_{idx:04d}",
                    "doc_id": doc_id,
                    "doc_title": safe_name,
                    "is_primary": False,
                    "chapter_id": -1,
                    "chapter_number": 0,
                    "chapter_title": f"Uploaded · {safe_name}",
                    "section_title": section_title,
                    "pages": pages,
                    "primary_page": pages[0],
                    "image_count": imgs,
                    "has_visuals": imgs > 0,
                    "text": body,
                    "embedding_text": f"{breadcrumb}\n{body}",
                }
            )

        new_vecs, new_mask = self._embed_texts([c["embedding_text"] for c in new_chunks])

        doc_meta = {
            "id": doc_id,
            "title": safe_name,
            "filename": safe_name,
            "stored_path": str(stored_path),
            "file_type": ext.lstrip("."),
            "size_bytes": len(raw_bytes),
            "total_pages": total_pages,
            "chunk_count": len(new_chunks),
            "embedded_count": int(new_mask.sum()),
            "is_primary": False,
            "uploaded_at": int(time.time()),
        }

        self.documents.append(doc_meta)
        self.chunks.extend(new_chunks)
        if len(self.embeddings) == 0:
            self.embeddings = new_vecs
            self.embedded_mask = new_mask
        else:
            self.embeddings = np.vstack([self.embeddings, new_vecs])
            self.embedded_mask = np.concatenate([self.embedded_mask, new_mask])

        self.save()
        return doc_meta

    def delete_document(self, doc_id: str) -> bool:
        target = next((d for d in self.documents if d["id"] == doc_id), None)
        if not target:
            return False

        # Delete stored binary file
        try:
            Path(target["stored_path"]).unlink(missing_ok=True)
        except Exception:
            pass

        keep_indices = [i for i, c in enumerate(self.chunks) if c["doc_id"] != doc_id]
        self.documents = [d for d in self.documents if d["id"] != doc_id]
        self.chunks = [self.chunks[i] for i in keep_indices]
        if keep_indices:
            self.embeddings = self.embeddings[keep_indices]
            self.embedded_mask = self.embedded_mask[keep_indices]
        else:
            self.embeddings = np.zeros((0, EMBEDDING_DIM), dtype=np.float32)
            self.embedded_mask = np.zeros(0, dtype=bool)

        self.save()
        return True

    def get_document(self, doc_id: str) -> Optional[Dict[str, Any]]:
        return next((d for d in self.documents if d["id"] == doc_id), None)

    def render_extra_pdf_page(self, doc_id: str, page_num: int, dpi: int = 150) -> Path:
        doc_meta = self.get_document(doc_id)
        if not doc_meta or doc_meta["file_type"] != "pdf":
            raise ValueError("Document not found or not a PDF.")

        dpi = max(96, min(dpi, 220))
        out_path = PAGE_CACHE_DIR / f"{doc_id}_p{page_num:04d}_{dpi}.png"
        if out_path.exists() and out_path.stat().st_size > 0:
            return out_path

        src_path = Path(doc_meta["stored_path"])
        if not src_path.exists():
            raise ValueError("Uploaded PDF binary missing on disk.")

        pdf = pymupdf.open(str(src_path))
        try:
            if page_num < 1 or page_num > len(pdf):
                raise ValueError(f"Page {page_num} out of range (1..{len(pdf)})")
            pix = pdf[page_num - 1].get_pixmap(dpi=dpi, alpha=False)
            pix.save(str(out_path))
        finally:
            pdf.close()

        return out_path
