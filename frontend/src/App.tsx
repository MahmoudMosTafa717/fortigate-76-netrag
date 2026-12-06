import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Send,
  Layers,
  Sparkles,
  Sun,
  Moon,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  FileText,
  ImageIcon,
  Square,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Upload,
  Trash2,
  Lock,
  Cpu,
  Copy,
  Search,
} from './icons';
import {
  deleteRagDocument,
  fetchChapters,
  fetchDocuments,
  fetchStatus,
  streamChatAnswer,
  uploadRagDocument,
} from './api';
import { ApiKeyModal } from './components/ApiKeyModal';
import { detectTextDir, MarkdownWithCitations } from './components/MarkdownWithCitations';
import { PageInspector } from './components/PageInspector';
import {
  Chapter,
  ChatMessage,
  DocumentItem,
  SourceChunk,
  SystemStatus,
} from './types';

const CURATED_PROMPTS = [
  {
    tag: 'Routing · EN',
    question:
      'Explain the complete FortiGate Route Lookup Process step by step and what happens when Policy Route, ISDB, and SD-WAN rules do not match.',
  },
  {
    tag: 'Application Control · AR',
    question:
      'إزاي أعمل Troubleshoot للترافيك اللي بيمر على Application Control Profile وأعرف أنهي Firewall Policy مطبقة عليه؟',
  },
  {
    tag: 'IPSec VPN · EN',
    question:
      'What is IPSec VPN according to the book, and how do Phase 1 and Phase 2 work in FortiGate?',
  },
  {
    tag: 'High Availability · AR',
    question:
      'اشرح بالتفصيل الفرق بين أوضاع الـ High Availability (HA) في FortiGate وإزاي بيتم اختيار الـ Primary؟',
  },
];

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [activeDocIds, setActiveDocIds] = useState<string[]>(['primary_fortigate_76']);

  // Requirement 3.2: Entire book stays pinned, Chapters & Sections live inside collapsible dropdown!
  const [chaptersDropdownOpen, setChaptersDropdownOpen] = useState<boolean>(false);
  const [chapterSearch, setChapterSearch] = useState<string>('');
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);

  // LLM Factory model route selection
  const [selectedModelRoute, setSelectedModelRoute] = useState<string>('auto');

  const [leftSidebarOpen, setLeftSidebarOpen] = useState<boolean>(
    () => typeof window === 'undefined' || window.innerWidth >= 1100
  );
  const [rightInspectorOpen, setRightInspectorOpen] = useState<boolean>(
    () => typeof window === 'undefined' || window.innerWidth >= 900
  );
  const [activePage, setActivePage] = useState<number>(4);
  const [activeSources, setActiveSources] = useState<SourceChunk[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [expandedExcerpts, setExpandedExcerpts] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [input, setInput] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [keyModalOpen, setKeyModalOpen] = useState<boolean>(false);

  // Upload state & user toast feedback (Nielsen Heuristic #1)
  const [uploading, setUploading] = useState<boolean>(false);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const showToast = (kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4200);
  };

  useEffect(() => {
    fetchStatus().then(setStatus).catch(console.error);
    fetchChapters()
      .then((d) => setChapters(d.chapters))
      .catch(console.error);
    fetchDocuments()
      .then((d) => {
        setDocuments(d.documents);
        setActiveDocIds(d.documents.map((doc) => doc.id));
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (!status || status.index_status !== 'indexing') return;
    const timer = window.setInterval(() => {
      fetchStatus().then(setStatus).catch(() => {});
    }, 1800);
    return () => window.clearInterval(timer);
  }, [status?.index_status]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSelectPage = (p: number) => {
    setActivePage(p);
    if (!rightInspectorOpen) setRightInspectorOpen(true);
  };

  const toggleExcerpts = (msgId: string) => {
    setExpandedExcerpts((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const handleCopyAnswer = (msgId: string, content: string) => {
    navigator.clipboard?.writeText(content).then(() => {
      setCopiedId(msgId);
      window.setTimeout(() => setCopiedId(null), 1800);
    });
  };

  const handleToggleDoc = (docId: string, isPrimary: boolean) => {
    if (isPrimary) return; // Primary FortiGate 7.6 book stays locked ON as main source of truth
    setActiveDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadRagDocument(file);
      setDocuments(res.documents);
      setStatus(res.status);
      setActiveDocIds((prev) =>
        prev.includes(res.document.id) ? prev : [...prev, res.document.id]
      );
      showToast(
        'success',
        `Indexed "${res.document.filename}" (${res.document.chunk_count} chunks added to RAG).`
      );
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeleteDoc = async (doc: DocumentItem) => {
    try {
      const res = await deleteRagDocument(doc.id);
      setDocuments(res.documents);
      setStatus(res.status);
      setActiveDocIds((prev) => prev.filter((id) => id !== doc.id));
      showToast('success', `Removed "${doc.filename}" from RAG library.`);
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to remove file');
    }
  };

  const handleSend = async (customQuestion?: string) => {
    const q = (customQuestion ?? input).trim();
    if (!q || isStreaming) return;
    if (!customQuestion) setInput('');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: q,
    };
    const assistantId = `a_${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      isStreaming: true,
    };

    const historyForApi = messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChatAnswer(
        {
          question: q,
          history: historyForApi,
          chapter_id: selectedChapterId,
          doc_ids: activeDocIds,
          model_route: selectedModelRoute,
        },
        {
          onSources: (srcs, mode) => {
            setActiveSources(srcs);
            const firstPrimary = srcs.find((s) => s.is_primary !== false);
            if (firstPrimary?.primary_page) {
              setActivePage(firstPrimary.primary_page);
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, sources: srcs, retrievalMode: mode } : m
              )
            );
          },
          onModelMeta: (meta) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, modelMeta: meta } : m))
            );
          },
          onDelta: (delta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onDone: () => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
            );
            setIsStreaming(false);
          },
          onError: (errMsg) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, isStreaming: false, error: errMsg } : m
              )
            );
            setIsStreaming(false);
          },
        },
        controller.signal
      );
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  isStreaming: false,
                  error: err instanceof Error ? err.message : 'Connection interrupted',
                }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
        );
      }
      setIsStreaming(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const handleResetChat = () => {
    if (isStreaming) handleStop();
    setMessages([]);
    setActiveSources([]);
  };

  const selectedChapter = chapters.find((c) => c.id === selectedChapterId) || null;
  const filteredChapters = chapterSearch.trim()
    ? chapters.filter(
        (c) =>
          c.title.toLowerCase().includes(chapterSearch.toLowerCase()) ||
          c.sections.some((s) => s.toLowerCase().includes(chapterSearch.toLowerCase()))
      )
    : chapters;

  const configuredRoutes = (status?.providers?.routes || []).filter((r) => r.configured);
  const inputDir = detectTextDir(input);

  return (
    <div className="workbench-shell">
      {/* TOP TELEMETRY & MODEL FACTORY CHROME */}
      <header className="top-chrome">
        <div className="brand-cluster">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setLeftSidebarOpen((v) => !v)}
            aria-label={leftSidebarOpen ? 'Collapse knowledge sidebar' : 'Expand knowledge sidebar'}
            title={leftSidebarOpen ? 'Collapse knowledge sidebar' : 'Expand knowledge sidebar'}
          >
            {leftSidebarOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
          </button>

          <div className="brand-mark" aria-hidden="true">
            <ShieldCheck size={18} />
          </div>
          <div className="brand-titles">
            <div className="brand-row">
              <span className="brand-name">FORTIGATE 7.6</span>
              <span className="brand-badge">SOURCE OF TRUTH</span>
            </div>
            <span className="brand-sub">
              Mohamed Sami · {status?.total_pages || 820} Pages · {status?.total_chunks || 669}{' '}
              Pre-Indexed Sections
              {documents.length > 1 ? ` + ${documents.length - 1} Extra Doc(s)` : ''}
            </span>
          </div>
        </div>

        <div className="chrome-actions">
          {/* Live Multi-LLM Factory Selector */}
          <div className="model-select-wrap">
            <Cpu size={13} className="model-select-icon" />
            <select
              aria-label="Select active LLM model or Auto Failover"
              className="model-select"
              value={selectedModelRoute}
              onChange={(e) => setSelectedModelRoute(e.target.value)}
            >
              <option value="auto">
                Auto Failover ({configuredRoutes.length || 0} active)
              </option>
              {configuredRoutes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className={`engine-pill ${
              !status?.any_llm_configured
                ? 'engine-pill--warn'
                : status.index_status === 'indexing'
                ? 'engine-pill--indexing'
                : 'engine-pill--ready'
            }`}
            onClick={() => setKeyModalOpen(true)}
          >
            {!status?.any_llm_configured ? (
              <>
                <Cpu size={13} />
                <span>Setup LLM Factory</span>
              </>
            ) : status.index_status === 'indexing' ? (
              <>
                <Loader2 size={13} className="spin" />
                <span>Indexing {status.progress_pct}%</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={13} />
                <span>LLM Factory</span>
              </>
            )}
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              className="secondary-btn"
              onClick={handleResetChat}
              title="Start a new chat session"
            >
              <RotateCcw size={13} />
              <span className="hide-sm">New Chat</span>
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to paper light mode' : 'Switch to dark NOC mode'}
            title="Toggle dark / paper reading mode"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setRightInspectorOpen((v) => !v)}
            aria-label={rightInspectorOpen ? 'Hide PDF Inspector' : 'Show PDF Inspector'}
            title={rightInspectorOpen ? 'Hide PDF Inspector' : 'Show PDF Inspector'}
          >
            {rightInspectorOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
          </button>
        </div>
      </header>

      {/* TOAST FEEDBACK */}
      {toast && (
        <div
          role="status"
          className={`toast-banner ${
            toast.kind === 'error' ? 'toast-banner--error' : 'toast-banner--success'
          }`}
        >
          {toast.kind === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* MAIN 3-ZONE WORKBENCH */}
      <div className="workbench-grid">
        {/* LEFT SPINE: PINNED ENTIRE BOOK + COLLAPSIBLE CHAPTERS DROPDOWN + DOCUMENT UPLOAD LIBRARY */}
        {leftSidebarOpen && (
          <nav className="chapter-rail" aria-label="Knowledge Scope and Document Library">
            <div className="rail-scroll-body">
              {/* SECTION 1: BOOK SCOPE (Entire Book ALWAYS pinned outside dropdown!) */}
              <div className="rail-group">
                <div className="rail-section-head">
                  <div className="rail-kicker">
                    <Layers size={13} />
                    <span>KNOWLEDGE SCOPE</span>
                  </div>
                  <span className="rail-count">{status?.total_pages || 820} PP</span>
                </div>

                <div className="pinned-scope-wrap">
                  <button
                    type="button"
                    className={`chapter-item chapter-item--pinned ${
                      selectedChapterId === null ? 'chapter-item--active' : ''
                    }`}
                    onClick={() => setSelectedChapterId(null)}
                  >
                    <span className="ch-num">ALL</span>
                    <div className="ch-body">
                      <span className="ch-title">Entire FortiOS 7.6 Book</span>
                      <span className="ch-meta">
                        pp. 1–{status?.total_pages || 820} · All {chapters.length || 20} Chapters
                      </span>
                    </div>
                  </button>

                  {/* COLLAPSIBLE DROPDOWN FOR ALL 20 CHAPTERS & SECTIONS */}
                  <button
                    type="button"
                    className={`dropdown-trigger ${
                      chaptersDropdownOpen ? 'dropdown-trigger--open' : ''
                    }`}
                    aria-expanded={chaptersDropdownOpen}
                    aria-controls="chapters-accordion-panel"
                    onClick={() => setChaptersDropdownOpen((v) => !v)}
                  >
                    <div className="dropdown-trigger-left">
                      <span>Chapters &amp; Sections ({chapters.length || 20})</span>
                      {selectedChapter && (
                        <span className="active-ch-pill">
                          Ch.{selectedChapter.number}
                        </span>
                      )}
                    </div>
                    {chaptersDropdownOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>

                  {chaptersDropdownOpen && (
                    <div id="chapters-accordion-panel" className="dropdown-panel">
                      <div className="chapter-search-box">
                        <Search size={13} />
                        <input
                          type="text"
                          value={chapterSearch}
                          onChange={(e) => setChapterSearch(e.target.value)}
                          placeholder="Filter chapters or topics..."
                          aria-label="Filter chapters or sections"
                        />
                      </div>

                      <div className="chapter-dropdown-list">
                        {filteredChapters.map((ch) => {
                          const isSelected = selectedChapterId === ch.id;
                          return (
                            <div
                              key={ch.id}
                              className={`chapter-item ${
                                isSelected ? 'chapter-item--active' : ''
                              }`}
                            >
                              <button
                                type="button"
                                className="ch-select-area"
                                onClick={() =>
                                  setSelectedChapterId((prev) => (prev === ch.id ? null : ch.id))
                                }
                                title={`Scope RAG answers to Chapter ${ch.number}: ${ch.title}`}
                              >
                                <span className="ch-num">
                                  {String(ch.number).padStart(2, '0')}
                                </span>
                                <div className="ch-body">
                                  <span className="ch-title">{ch.title}</span>
                                  <span className="ch-meta">
                                    {ch.chunk_count} sections · {ch.image_count} visuals
                                  </span>
                                </div>
                              </button>
                              <button
                                type="button"
                                className="ch-page-jump"
                                onClick={() => handleSelectPage(ch.start_page)}
                                title={`Preview Page ${ch.start_page}`}
                              >
                                p.{ch.start_page}
                              </button>
                            </div>
                          );
                        })}
                        {filteredChapters.length === 0 && (
                          <p className="empty-filter-msg">No matching chapters found.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION 2: KNOWLEDGE LIBRARY (Primary Book Locked + Multi-File Upload) */}
              <div className="rail-group">
                <div className="rail-section-head">
                  <div className="rail-kicker">
                    <FileText size={13} />
                    <span>RAG DOCUMENTS</span>
                  </div>
                  <span className="rail-count">{documents.length} FILE(S)</span>
                </div>

                <div className="doc-library-list">
                  {documents.map((doc) => {
                    const isChecked = activeDocIds.includes(doc.id);
                    return (
                      <div
                        key={doc.id}
                        className={`doc-card ${doc.is_primary ? 'doc-card--primary' : ''}`}
                      >
                        <label className="doc-card-main">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={doc.is_primary}
                            onChange={() => handleToggleDoc(doc.id, doc.is_primary)}
                            aria-label={`Include ${doc.filename} in RAG search`}
                          />
                          <div className="doc-card-info">
                            <div className="doc-title-row">
                              <span className="doc-name" title={doc.filename}>
                                {doc.is_primary ? 'FortiGate 7.6 (Main)' : doc.filename}
                              </span>
                              {doc.is_primary && (
                                <span className="primary-lock-badge" title="Core Source of Truth (Pre-Indexed)">
                                  <Lock size={9} /> MAIN
                                </span>
                              )}
                            </div>
                            <span className="doc-meta">
                              {doc.chunk_count} chunks · {doc.total_pages}p ·{' '}
                              {doc.file_type.toUpperCase()}
                            </span>
                          </div>
                        </label>
                        {!doc.is_primary && (
                          <button
                            type="button"
                            className="doc-del-btn"
                            onClick={() => handleDeleteDoc(doc)}
                            aria-label={`Remove ${doc.filename}`}
                            title="Delete uploaded file from RAG"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.txt,.md,.conf,.log"
                    style={{ display: 'none' }}
                    onChange={handleUploadFile}
                  />
                  <button
                    type="button"
                    className="upload-doc-btn"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                    <span>
                      {uploading
                        ? 'Parsing & Embedding...'
                        : 'Upload PDF / MD / TXT / .conf'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="rail-footer">
              <div className="telemetry-row">
                <span>GROUNDING POLICY</span>
                <strong className="emerald-txt">100% STRICT RAG</strong>
              </div>
              <div className="telemetry-row">
                <span>PRE-BAKED VECTORS</span>
                <strong>
                  {status ? `${status.embedded_chunks}/${status.total_chunks}` : '—'}
                </strong>
              </div>
            </div>
          </nav>
        )}

        {/* CENTER STAGE: BILINGUAL RAG CONVERSATION */}
        <main className="chat-stage">
          {status && !status.any_llm_configured && (
            <div className="setup-banner">
              <div className="setup-banner-text">
                <AlertCircle size={16} />
                <span>
                  <strong>Connect an LLM Provider:</strong> Add a Gemini, Groq, OpenRouter, or
                  FreeLLMAPI key in <strong>LLM Factory</strong> to start generating answers.
                </span>
              </div>
              <button
                type="button"
                className="primary-btn primary-btn--sm"
                onClick={() => setKeyModalOpen(true)}
              >
                <Cpu size={13} />
                <span>Open LLM Factory</span>
              </button>
            </div>
          )}

          <div className="messages-viewport">
            {messages.length === 0 ? (
              <div className="hero-empty-state">
                <div className="hero-eyebrow">
                  <Sparkles size={13} />
                  <span>ZERO-HALLUCINATION HYBRID RAG · PRE-INDEXED</span>
                </div>
                <h1 className="hero-headline">
                  Ask anything inside <span>FortiGate 7.6</span>.
                </h1>
                <p className="hero-lead">
                  Grounded strictly in Mohamed Sami&apos;s pre-indexed 820-page{' '}
                  <em>FortiGate Administration (FortiOS 7.6)</em> reference (plus any files you
                  upload)—supporting <strong>Arabic</strong> &amp; <strong>English</strong> with
                  automatic multi-LLM failover and clickable{' '}
                  <code className="inline-tech-code">[p. N]</code> page previews.
                </p>

                <div className="prompt-grid">
                  {CURATED_PROMPTS.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="prompt-card"
                      onClick={() => handleSend(item.question)}
                    >
                      <span className="prompt-tag">{item.tag}</span>
                      <p dir={detectTextDir(item.question)} className="prompt-text">
                        {item.question}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="message-stream">
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="msg-row msg-row--user">
                        <div className="user-bubble" dir={detectTextDir(msg.content)}>
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  const isExpanded = Boolean(expandedExcerpts[msg.id]);
                  const uniquePrimaryPages = Array.from(
                    new Set(
                      (msg.sources || [])
                        .filter((s) => s.is_primary !== false)
                        .flatMap((s) => s.pages)
                    )
                  );

                  return (
                    <article key={msg.id} className="msg-row msg-row--assistant">
                      <div className="assistant-card">
                        <div className="assistant-meta-bar">
                          <div className="verified-tag">
                            <ShieldCheck size={13} />
                            <span>SOURCE-VERIFIED ANSWER</span>
                          </div>
                          <div className="meta-chips-right">
                            {msg.modelMeta && (
                              <span
                                className="mode-chip mode-chip--model"
                                title={
                                  msg.modelMeta.failover_chain.length > 0
                                    ? `Auto-failover recovered from: ${msg.modelMeta.failover_chain.join(', ')}`
                                    : `Generated by ${msg.modelMeta.label}`
                                }
                              >
                                {msg.modelMeta.label}
                                {msg.modelMeta.failover_chain.length > 0 ? ' · FAILOVER' : ''}
                              </span>
                            )}
                            {msg.retrievalMode && (
                              <span className="mode-chip">
                                {msg.retrievalMode === 'hybrid_gemini_bm25'
                                  ? 'HYBRID RAG'
                                  : msg.retrievalMode === 'hybrid_partial_bm25'
                                  ? 'HYBRID PARTIAL'
                                  : 'BM25 LEXICAL'}
                              </span>
                            )}
                            {msg.content && !msg.isStreaming && (
                              <button
                                type="button"
                                className="copy-answer-btn"
                                onClick={() => handleCopyAnswer(msg.id, msg.content)}
                                aria-label="Copy answer"
                                title="Copy answer to clipboard"
                              >
                                <Copy size={12} />
                                <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {msg.content ? (
                          <MarkdownWithCitations
                            content={msg.content}
                            onSelectPage={handleSelectPage}
                            activePage={activePage}
                          />
                        ) : msg.isStreaming ? (
                          <div className="thinking-indicator">
                            <Loader2 size={15} className="spin" />
                            <span>Retrieving verified excerpts &amp; streaming answer...</span>
                          </div>
                        ) : null}

                        {msg.error && (
                          <div
                            className="alert-box alert-box--error"
                            style={{ marginTop: '0.75rem' }}
                          >
                            {msg.error}
                          </div>
                        )}

                        {msg.sources && msg.sources.length > 0 && (
                          <div className="sources-footer">
                            <div className="sources-quick-row">
                              <div className="sources-pages-wrap">
                                <span className="sources-label">SOURCE PAGES:</span>
                                {uniquePrimaryPages.slice(0, 10).map((p) => (
                                  <button
                                    key={p}
                                    type="button"
                                    onClick={() => handleSelectPage(p)}
                                    className={`citation-pill ${
                                      p === activePage ? 'citation-pill--active' : ''
                                    }`}
                                  >
                                    <FileText size={11} />
                                    <span>p.{p}</span>
                                  </button>
                                ))}
                              </div>

                              <button
                                type="button"
                                className="excerpts-toggle-btn"
                                onClick={() => toggleExcerpts(msg.id)}
                              >
                                <span>
                                  {isExpanded
                                    ? 'Hide Excerpts'
                                    : `Inspect ${msg.sources.length} Excerpts`}
                                </span>
                                {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              </button>
                            </div>

                            {isExpanded && (
                              <div className="excerpts-drawer">
                                {msg.sources.map((src) => (
                                  <div
                                    key={src.id}
                                    className="excerpt-card"
                                    onClick={() => {
                                      if (src.is_primary !== false) {
                                        handleSelectPage(src.primary_page);
                                      }
                                    }}
                                  >
                                    <div className="excerpt-card-head">
                                      <div>
                                        <strong>
                                          {src.is_primary !== false
                                            ? `Ch.${src.chapter_number} ${src.chapter_title}`
                                            : src.chapter_title}
                                        </strong>{' '}
                                        <span className="excerpt-sep">›</span>{' '}
                                        <span>{src.section_title}</span>
                                      </div>
                                      <div className="excerpt-badges">
                                        {src.has_visuals && (
                                          <span className="visual-badge">
                                            <ImageIcon size={10} /> Diagram
                                          </span>
                                        )}
                                        <span className="citation-pill">
                                          p.{src.pages.join(', ')}
                                        </span>
                                      </div>
                                    </div>
                                    <p
                                      className="excerpt-snippet"
                                      dir={detectTextDir(src.text)}
                                    >
                                      {src.text.length > 340
                                        ? `${src.text.slice(0, 340)}...`
                                        : src.text}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          {/* COMPOSER */}
          <div className="composer-dock">
            {selectedChapter && (
              <div className="scope-pill-bar">
                <span>
                  Scoped to{' '}
                  <strong>
                    Chapter {selectedChapter.number}: {selectedChapter.title}
                  </strong>{' '}
                  (pp. {selectedChapter.start_page}–{selectedChapter.end_page})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedChapterId(null)}
                  className="clear-scope-btn"
                >
                  Search Full Book ×
                </button>
              </div>
            )}

            <form
              className="composer-box"
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
            >
              <textarea
                rows={2}
                dir={input ? inputDir : 'auto'}
                value={input}
                aria-label="Ask a question about FortiGate 7.6"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Ask a question in English or العربية about FortiGate 7.6 (e.g., SD-WAN rules, IPSec VPN, FSSO, VDOMs)..."
                className="composer-textarea"
              />
              <div className="composer-controls">
                <span className="composer-hint">
                  Grounded in <code>FortiGate 7.6</code>
                  {activeDocIds.length > 1 ? ` + ${activeDocIds.length - 1} uploaded doc(s)` : ''} ·
                  Click <code>[p. N]</code> to inspect page
                </span>
                {isStreaming ? (
                  <button type="button" onClick={handleStop} className="stop-btn">
                    <Square size={13} />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button type="submit" disabled={!input.trim()} className="send-btn">
                    <span>Ask Book</span>
                    <Send size={14} />
                  </button>
                )}
              </div>
            </form>
          </div>
        </main>

        {/* RIGHT PANE: LIVE PDF PAGE & DIAGRAM INSPECTOR */}
        {rightInspectorOpen && (
          <PageInspector
            pageNum={activePage}
            totalPages={status?.total_pages || 820}
            onChangePage={setActivePage}
            activeSources={activeSources}
            pdfBinaryAvailable={status?.pdf_binary_available ?? true}
          />
        )}
      </div>

      <ApiKeyModal
        isOpen={keyModalOpen}
        onClose={() => setKeyModalOpen(false)}
        status={status}
        onStatusUpdate={setStatus}
      />
    </div>
  );
};
