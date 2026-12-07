import json
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pymupdf
import pypdf
import requests

from .config import (
    CORPUS_CACHE_PATH,
    PAGE_CACHE_DIR,
    PDF_FILENAME,
    PDF_PATH,
    SOURCE_PDF_URL,
    is_real_pdf_binary,
)
from .normalizer import clean_page_text

_pdf_download_started = False


def ensure_pdf_available_async() -> None:
    """If the 61 MB binary PDF is absent or only a Git LFS pointer, download from SOURCE_PDF_URL in background."""
    global _pdf_download_started
    if is_real_pdf_binary(PDF_PATH) or not SOURCE_PDF_URL or _pdf_download_started:
        return
    _pdf_download_started = True

    def _download() -> None:
        tmp_path = PDF_PATH.with_suffix(".pdf.part")
        try:
            with requests.get(SOURCE_PDF_URL, stream=True, timeout=(15, 180)) as resp:
                resp.raise_for_status()
                with tmp_path.open("wb") as fh:
                    for chunk in resp.iter_content(chunk_size=1024 * 256):
                        if chunk:
                            fh.write(chunk)
            tmp_path.replace(PDF_PATH)
        except Exception:
            tmp_path.unlink(missing_ok=True)

    threading.Thread(target=_download, daemon=True).start()

MAX_CHUNK_CHARS = 1650
OVERLAP_CHARS = 240
MIN_CHUNK_CHARS = 80


def _extract_chapters_and_images(pdf_path: Path) -> Tuple[List[Dict[str, Any]], List[int], int]:
    """Use PyMuPDF to read the TOC bookmarks and per-page embedded image counts."""
    doc = pymupdf.open(str(pdf_path))
    total_pages = len(doc)
    toc = doc.get_toc()

    level1 = [(title.strip(), int(page_num)) for lvl, title, page_num in toc if lvl == 1]
    chapters: List[Dict[str, Any]] = []

    if level1 and level1[0][1] > 1:
        chapters.append(
            {
                "id": 0,
                "number": 0,
                "title": "Cover & Preface",
                "start_page": 1,
                "end_page": level1[0][1] - 1,
            }
        )

    for idx, (title, start_page) in enumerate(level1):
        # Fix minor typo in PDF bookmark ("Signle" -> keep display clean while preserving original meaning)
        end_page = level1[idx + 1][1] - 1 if idx + 1 < len(level1) else total_pages
        chapters.append(
            {
                "id": idx + 1,
                "number": idx + 1,
                "title": title,
                "start_page": start_page,
                "end_page": end_page,
            }
        )

    if not chapters:
        chapters.append(
            {
                "id": 1,
                "number": 1,
                "title": "FortiGate 7.6 Guide",
                "start_page": 1,
                "end_page": total_pages,
            }
        )

    image_counts: List[int] = []
    for i in range(total_pages):
        image_counts.append(len(doc[i].get_images()))

    doc.close()
    return chapters, image_counts, total_pages


def _find_chapter_for_page(chapters: List[Dict[str, Any]], page_num: int) -> Dict[str, Any]:
    for ch in chapters:
        if ch["start_page"] <= page_num <= ch["end_page"]:
            return ch
    return chapters[-1]


def _split_long_block(
    paragraphs: List[Tuple[int, str]],
    max_chars: int = MAX_CHUNK_CHARS,
    overlap_chars: int = OVERLAP_CHARS,
) -> List[Tuple[List[int], str]]:
    """Split a list of (page_num, paragraph_text) into bounded chunks with overlap."""
    chunks: List[Tuple[List[int], str]] = []
    cur_items: List[Tuple[int, str]] = []
    cur_len = 0

    for page_num, para in paragraphs:
        p_len = len(para) + 2
        if cur_items and cur_len + p_len > max_chars:
            pages = sorted({p for p, _ in cur_items})
            body = "\n\n".join(t for _, t in cur_items).strip()
            if body:
                chunks.append((pages, body))

            # Carry overlap from the tail of cur_items
            overlap_items: List[Tuple[int, str]] = []
            ov_len = 0
            for prev_p, prev_t in reversed(cur_items):
                if ov_len + len(prev_t) <= overlap_chars or not overlap_items:
                    overlap_items.insert(0, (prev_p, prev_t))
                    ov_len += len(prev_t)
                    if ov_len >= overlap_chars:
                        break
                else:
                    break
            cur_items = overlap_items
            cur_len = sum(len(t) + 2 for _, t in cur_items)

        cur_items.append((page_num, para))
        cur_len += p_len

    if cur_items:
        pages = sorted({p for p, _ in cur_items})
        body = "\n\n".join(t for _, t in cur_items).strip()
        if body:
            chunks.append((pages, body))

    return chunks


def build_or_load_corpus(force_rebuild: bool = False) -> Dict[str, Any]:
    """Load the pre-baked FortiGate 7.6 corpus immediately, or parse the PDF if uncached."""
    has_binary = is_real_pdf_binary(PDF_PATH)

    if not force_rebuild and CORPUS_CACHE_PATH.exists():
        try:
            cached = json.loads(CORPUS_CACHE_PATH.read_text(encoding="utf-8"))
            if cached.get("chunks"):
                # If PDF binary isn't checked out (e.g. Git LFS pointer in CI or lightweight container),
                # use the committed 5.47 MB pre-baked corpus immediately!
                if not has_binary:
                    ensure_pdf_available_async()
                    return cached
                pdf_stat = PDF_PATH.stat()
                signature = f"{PDF_FILENAME}:{pdf_stat.st_size}:{int(pdf_stat.st_mtime)}"
                cached_sig = str(cached.get("signature", ""))
                if cached_sig == signature or cached_sig.startswith(f"{PDF_FILENAME}:{pdf_stat.st_size}:"):
                    return cached
        except Exception:
            pass

    if not has_binary:
        raise FileNotFoundError(
            f"Neither pre-baked corpus ({CORPUS_CACHE_PATH}) nor valid PDF binary ({PDF_PATH}) found."
        )

    pdf_stat = PDF_PATH.stat()
    signature = f"{PDF_FILENAME}:{pdf_stat.st_size}:{int(pdf_stat.st_mtime)}"

    t0 = time.time()
    chapters, image_counts, total_pages = _extract_chapters_and_images(PDF_PATH)
    reader = pypdf.PdfReader(str(PDF_PATH))

    pages_data: List[Dict[str, Any]] = []
    for idx in range(total_pages):
        page_num = idx + 1
        raw_txt = reader.pages[idx].extract_text() or ""
        cleaned_txt = clean_page_text(raw_txt)
        chapter = _find_chapter_for_page(chapters, page_num)
        headings = [
            line[4:].strip()
            for line in cleaned_txt.splitlines()
            if line.startswith("### ")
        ]
        pages_data.append(
            {
                "page_num": page_num,
                "chapter_id": chapter["id"],
                "chapter_title": chapter["title"],
                "text": cleaned_txt,
                "image_count": image_counts[idx],
                "headings": headings,
            }
        )

    # Build hierarchical chunks grouped by Chapter -> Section (### Heading)
    chunks: List[Dict[str, Any]] = []
    chunk_counter = 0

    for chapter in chapters:
        ch_pages = [
            p for p in pages_data if chapter["start_page"] <= p["page_num"] <= chapter["end_page"]
        ]
        current_section = chapter["title"]
        section_paragraphs: List[Tuple[int, str]] = []

        def flush_section(sec_title: str, paras: List[Tuple[int, str]]) -> None:
            nonlocal chunk_counter
            if not paras:
                return
            split_blocks = _split_long_block(paras)
            for sub_idx, (block_pages, block_text) in enumerate(split_blocks):
                if len(block_text.strip()) < MIN_CHUNK_CHARS and len(split_blocks) > 1:
                    continue
                chunk_counter += 1
                primary_page = block_pages[0]
                page_label = (
                    f"p. {block_pages[0]}"
                    if len(block_pages) == 1
                    else f"pp. {block_pages[0]}-{block_pages[-1]}"
                )
                imgs_in_span = sum(image_counts[p - 1] for p in block_pages)
                breadcrumb = f"[Chapter {chapter['number']}: {chapter['title']} | Section: {sec_title} | {page_label}]"
                embedding_text = f"{breadcrumb}\n{block_text}"
                chunks.append(
                    {
                        "id": f"chk_{chunk_counter:04d}",
                        "index": chunk_counter - 1,
                        "chapter_id": chapter["id"],
                        "chapter_number": chapter["number"],
                        "chapter_title": chapter["title"],
                        "section_title": sec_title,
                        "pages": block_pages,
                        "primary_page": primary_page,
                        "image_count": imgs_in_span,
                        "has_visuals": imgs_in_span > 0,
                        "text": block_text,
                        "embedding_text": embedding_text,
                    }
                )

        for p_obj in ch_pages:
            p_num = p_obj["page_num"]
            p_text = p_obj["text"]
            if not p_text:
                # Image-only page: still note visual presence if needed
                continue

            # Split page text on ### section headings
            raw_blocks = p_text.split("\n### ")
            for b_i, block in enumerate(raw_blocks):
                if b_i == 0 and block.startswith("### "):
                    block = block[4:]
                    has_new_heading = True
                elif b_i > 0:
                    has_new_heading = True
                else:
                    has_new_heading = False

                if has_new_heading:
                    flush_section(current_section, section_paragraphs)
                    section_paragraphs = []
                    lines = block.split("\n", 1)
                    current_section = lines[0].strip() or chapter["title"]
                    remainder = lines[1].strip() if len(lines) > 1 else ""
                else:
                    remainder = block.strip()

                if remainder:
                    # Break into paragraphs for clean boundary splitting
                    for para in remainder.split("\n\n"):
                        para_clean = para.strip()
                        # Skip redundant bare chapter title lines at chapter start
                        if para_clean and para_clean.lower() != chapter["title"].lower():
                            section_paragraphs.append((p_num, para_clean))

        flush_section(current_section, section_paragraphs)

    # Enrich chapter stats with chunk counts and visual counts
    for ch in chapters:
        ch_chunks = [c for c in chunks if c["chapter_id"] == ch["id"]]
        ch["chunk_count"] = len(ch_chunks)
        ch["image_count"] = sum(
            image_counts[p - 1] for p in range(ch["start_page"], ch["end_page"] + 1)
        )
        # Collect unique section titles in this chapter
        seen_secs: List[str] = []
        for c in ch_chunks:
            s = c["section_title"]
            if s != ch["title"] and s not in seen_secs:
                seen_secs.append(s)
        ch["sections"] = seen_secs

    elapsed = round(time.time() - t0, 2)
    corpus = {
        "signature": signature,
        "title": "FortiGate Administration — FortiOS 7.6",
        "author": "Mohamed Sami",
        "filename": PDF_FILENAME,
        "total_pages": total_pages,
        "total_images": sum(image_counts),
        "total_chunks": len(chunks),
        "parse_seconds": elapsed,
        "chapters": [c for c in chapters if c["number"] > 0],
        "all_chapters": chapters,
        "pages": pages_data,
        "chunks": chunks,
    }

    CORPUS_CACHE_PATH.write_text(json.dumps(corpus, ensure_ascii=False), encoding="utf-8")
    return corpus


def ensure_pdf_available_sync() -> bool:
    """Download the PDF synchronously on-demand (e.g. first page image preview in serverless) if not cached yet."""
    if is_real_pdf_binary(PDF_PATH):
        return True
    if not SOURCE_PDF_URL:
        return False
    tmp_path = PDF_PATH.with_suffix(".pdf.part")
    try:
        PDF_PATH.parent.mkdir(parents=True, exist_ok=True)
        with requests.get(SOURCE_PDF_URL, stream=True, timeout=(10, 120)) as resp:
            resp.raise_for_status()
            with tmp_path.open("wb") as fh:
                for chunk in resp.iter_content(chunk_size=1024 * 512):
                    if chunk:
                        fh.write(chunk)
        tmp_path.replace(PDF_PATH)
        return is_real_pdf_binary(PDF_PATH)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        return False


def render_page_png(page_num: int, dpi: int = 150) -> Path:
    """Render a 1-indexed PDF page to PNG on disk and return its path."""
    dpi = max(96, min(dpi, 240))
    out_path = PAGE_CACHE_DIR / f"page_{page_num:04d}_{dpi}.png"
    if out_path.exists() and out_path.stat().st_size > 0:
        return out_path

    if not ensure_pdf_available_sync():
        raise ValueError("Source PDF binary is not available.")

    doc = pymupdf.open(str(PDF_PATH))
    try:
        if page_num < 1 or page_num > len(doc):
            raise ValueError(f"Page {page_num} out of range (1..{len(doc)})")
        page = doc[page_num - 1]
        pix = page.get_pixmap(dpi=dpi, alpha=False)
        pix.save(str(out_path))
    finally:
        doc.close()

    return out_path
