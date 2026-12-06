import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  ImageIcon,
  FileCode2,
  BookOpen,
  ExternalLink,
  X,
} from '../icons';
import { fetchPageDetail } from '../api';
import { PageDetail, SourceChunk } from '../types';
import { detectTextDir } from './MarkdownWithCitations';

interface Props {
  pageNum: number;
  totalPages: number;
  onChangePage: (page: number) => void;
  activeSources: SourceChunk[];
  pdfBinaryAvailable: boolean;
}

export const PageInspector: React.FC<Props> = ({
  pageNum,
  totalPages,
  onChangePage,
  activeSources,
  pdfBinaryAvailable,
}) => {
  const [pageDetail, setPageDetail] = useState<PageDetail | null>(null);
  const [viewMode, setViewMode] = useState<'visual' | 'text'>(
    pdfBinaryAvailable ? 'visual' : 'text'
  );
  const [zoom, setZoom] = useState<number>(100);
  const [pageInput, setPageInput] = useState<string>(String(pageNum));
  const [imgLoading, setImgLoading] = useState<boolean>(true);
  const [imgError, setImgError] = useState<boolean>(false);
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);

  useEffect(() => {
    setPageInput(String(pageNum));
    setImgLoading(true);
    setImgError(false);
    let cancelled = false;
    fetchPageDetail(pageNum)
      .then((detail) => {
        if (!cancelled) {
          setPageDetail(detail);
          if (!detail.pdf_binary_available) {
            setViewMode('text');
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageNum]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      if (e.key === 'ArrowLeft' && pageNum > 1) onChangePage(pageNum - 1);
      if (e.key === 'ArrowRight' && pageNum < (totalPages || 820)) onChangePage(pageNum + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen, pageNum, totalPages, onChangePage]);

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= totalPages) {
      onChangePage(parsed);
    } else {
      setPageInput(String(pageNum));
    }
  };

  // Deduplicate cited pages from primary book sources
  const citedPages: { page: number; hasVisuals: boolean; section: string }[] = [];
  const seen = new Set<number>();
  for (const src of activeSources) {
    if (src.is_primary === false) continue;
    for (const p of src.pages) {
      if (!seen.has(p)) {
        seen.add(p);
        citedPages.push({
          page: p,
          hasVisuals: src.has_visuals,
          section: src.section_title,
        });
      }
    }
  }

  const imageSrc = `/api/pages/${pageNum}/image?dpi=${zoom > 115 ? 200 : 150}`;

  return (
    <aside className="inspector-pane" aria-label="Source-of-Truth PDF Page Inspector">
      <div className="inspector-header">
        <div className="inspector-title-row">
          <div className="inspector-kicker">
            <BookOpen size={13} />
            <span>SOURCE-OF-TRUTH INSPECTOR</span>
          </div>
          {pdfBinaryAvailable && (
            <a
              href={`/api/pdf#page=${pageNum}`}
              target="_blank"
              rel="noreferrer"
              className="raw-pdf-link"
              title="Open original PDF at this page in new tab"
            >
              <span>Raw PDF</span>
              <ExternalLink size={11} />
            </a>
          )}
        </div>

        {pageDetail && (
          <div className="inspector-meta">
            <span className="chapter-crumb">{pageDetail.chapter_title}</span>
            {pageDetail.image_count > 0 && (
              <span
                className="visual-badge"
                title="Page contains FortiGate GUI screenshot or topology diagram"
              >
                <ImageIcon size={11} />
                <span>
                  {pageDetail.image_count} diagram{pageDetail.image_count > 1 ? 's' : ''}
                </span>
              </span>
            )}
          </div>
        )}

        <div className="inspector-toolbar">
          <div className="pager-controls">
            <button
              type="button"
              className="tool-btn"
              disabled={pageNum <= 1}
              onClick={() => onChangePage(pageNum - 1)}
              aria-label="Previous page"
              title="Previous page"
            >
              <ChevronLeft size={15} />
            </button>
            <form onSubmit={handleJumpSubmit} className="page-jump-form">
              <input
                type="text"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                aria-label="Jump to page number"
                className="page-jump-input"
              />
              <span className="page-total-label">/ {totalPages || 820}</span>
            </form>
            <button
              type="button"
              className="tool-btn"
              disabled={pageNum >= (totalPages || 820)}
              onClick={() => onChangePage(pageNum + 1)}
              aria-label="Next page"
              title="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="view-controls">
            {viewMode === 'visual' && pdfBinaryAvailable && (
              <>
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => setZoom((z) => Math.max(80, z - 20))}
                  aria-label="Zoom out"
                  title="Zoom out"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="zoom-readout">{zoom}%</span>
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => setZoom((z) => Math.min(180, z + 20))}
                  aria-label="Zoom in"
                  title="Zoom in"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Inspect fullscreen"
                  title="Inspect fullscreen"
                >
                  <Maximize2 size={14} />
                </button>
              </>
            )}

            <div className="segmented-toggle" role="group" aria-label="Inspector view mode">
              <button
                type="button"
                className={viewMode === 'visual' ? 'active' : ''}
                onClick={() => setViewMode('visual')}
                disabled={!pdfBinaryAvailable}
                title="Rendered PDF page with screenshots & diagrams"
              >
                <ImageIcon size={12} />
                <span>Page</span>
              </button>
              <button
                type="button"
                className={viewMode === 'text' ? 'active' : ''}
                onClick={() => setViewMode('text')}
                title="Normalized extracted text"
              >
                <FileCode2 size={12} />
                <span>Text</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {citedPages.length > 0 && (
        <div className="cited-strip">
          <span className="cited-strip-label">CITED IN ANSWER:</span>
          <div className="cited-strip-chips">
            {citedPages.slice(0, 12).map((item) => (
              <button
                key={item.page}
                type="button"
                onClick={() => onChangePage(item.page)}
                className={`cited-tab ${item.page === pageNum ? 'cited-tab--active' : ''}`}
                title={`${item.section} (Page ${item.page})`}
              >
                <span>p.{item.page}</span>
                {item.hasVisuals && <ImageIcon size={10} />}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="inspector-stage">
        {viewMode === 'visual' && !imgError && pdfBinaryAvailable ? (
          <div className="pdf-canvas-scroll">
            <div className="pdf-frame-holder" style={{ width: `${zoom}%` }}>
              {imgLoading && <div className="page-skeleton">Rendering page {pageNum}...</div>}
              <img
                key={`${pageNum}-${zoom > 115 ? 200 : 150}`}
                src={imageSrc}
                alt={`FortiGate 7.6 PDF Page ${pageNum}`}
                width={595}
                height={842}
                loading="eager"
                className="rendered-pdf-img"
                style={{ opacity: imgLoading ? 0.3 : 1 }}
                onLoad={() => setImgLoading(false)}
                onError={() => {
                  setImgLoading(false);
                  setImgError(true);
                  setViewMode('text');
                }}
                onClick={() => setLightboxOpen(true)}
              />
            </div>
          </div>
        ) : (
          <div
            className="extracted-text-view"
            dir={pageDetail ? detectTextDir(pageDetail.text) : 'auto'}
          >
            {pageDetail?.text ? (
              <pre className="clean-page-pre">{pageDetail.text}</pre>
            ) : (
              <p className="empty-page-note">
                This page contains cover artwork or visual diagrams.
              </p>
            )}
          </div>
        )}
      </div>

      {lightboxOpen && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Fullscreen Page ${pageNum}`}
          onClick={() => setLightboxOpen(false)}
        >
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span>
              <strong>Page {pageNum}</strong> — {pageDetail?.chapter_title}
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="secondary-btn"
                disabled={pageNum <= 1}
                onClick={() => onChangePage(pageNum - 1)}
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <button
                type="button"
                className="secondary-btn"
                disabled={pageNum >= (totalPages || 820)}
                onClick={() => onChangePage(pageNum + 1)}
              >
                Next <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close fullscreen"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          <img
            src={`/api/pages/${pageNum}/image?dpi=220`}
            alt={`Fullscreen Page ${pageNum}`}
            className="lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </aside>
  );
};
