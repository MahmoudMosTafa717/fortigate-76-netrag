import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from '../icons';
import { configureProviders, startIndexing } from '../api';
import { SystemStatus } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  status: SystemStatus | null;
  onStatusUpdate: (newStatus: SystemStatus) => void;
}

type TabId = 'gemini' | 'freellmapi' | 'cloud';

export const ApiKeyModal: React.FC<Props> = ({
  isOpen,
  onClose,
  status,
  onStatusUpdate,
}) => {
  const [tab, setTab] = useState<TabId>('gemini');
  const [geminiKey, setGeminiKey] = useState('');

  const [freeUrl, setFreeUrl] = useState('http://localhost:3001/v1');
  const [freeKey, setFreeKey] = useState('');
  const [freeModel, setFreeModel] = useState('auto');

  const [groqKey, setGroqKey] = useState('');
  const [groqModel, setGroqModel] = useState('llama-3.3-70b-versatile');
  const [orKey, setOrKey] = useState('');
  const [orModel, setOrModel] = useState('meta-llama/llama-3.3-70b-instruct:free');
  const [cerKey, setCerKey] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [customModel, setCustomModel] = useState('gpt-4o-mini');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const summary = status?.providers?.env_summary;
    if (summary) {
      setFreeUrl(summary.freellmapi_url || 'http://localhost:3001/v1');
      setFreeModel(summary.freellmapi_model || 'auto');
      setGroqModel(summary.groq_model || 'llama-3.3-70b-versatile');
      setOrModel(summary.openrouter_model || 'meta-llama/llama-3.3-70b-instruct:free');
      setCustomUrl(summary.custom_url || '');
      setCustomModel(summary.custom_model || 'gpt-4o-mini');
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, status, onClose]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const payload: Record<string, string | undefined> = {};
      if (tab === 'gemini') {
        if (geminiKey.trim()) payload.gemini_api_key = geminiKey.trim();
      } else if (tab === 'freellmapi') {
        payload.freellmapi_base_url = freeUrl.trim();
        payload.freellmapi_model = freeModel.trim() || 'auto';
        if (freeKey.trim()) payload.freellmapi_api_key = freeKey.trim();
      } else {
        if (groqKey.trim()) payload.groq_api_key = groqKey.trim();
        payload.groq_model = groqModel.trim();
        if (orKey.trim()) payload.openrouter_api_key = orKey.trim();
        payload.openrouter_model = orModel.trim();
        if (cerKey.trim()) payload.cerebras_api_key = cerKey.trim();
        if (customUrl.trim()) payload.custom_llm_base_url = customUrl.trim();
        if (customKey.trim()) payload.custom_llm_api_key = customKey.trim();
        if (customModel.trim()) payload.custom_llm_model = customModel.trim();
      }

      const res = await configureProviders(payload);
      onStatusUpdate(res.status);
      setSuccessMsg('LLM Factory configuration saved and failover pool refreshed.');
      setGeminiKey('');
      setFreeKey('');
      setGroqKey('');
      setOrKey('');
      setCerKey('');
      setCustomKey('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update LLM configuration');
    } finally {
      setSaving(false);
    }
  };

  const handleReindex = async () => {
    setError(null);
    try {
      const st = await startIndexing();
      onStatusUpdate(st);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start indexing');
    }
  };

  const summary = status?.providers?.env_summary;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="llm-factory-title"
      onClick={onClose}
    >
      <div className="modal-card modal-card--wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <div className="modal-icon-badge">
              <Cpu size={18} />
            </div>
            <div>
              <h3 id="llm-factory-title">Multi-LLM Factory &amp; Failover Pool</h3>
              <p className="modal-subtitle">
                Automatic 429/503 failover across Gemini, FreeLLMAPI (/v1), Groq, OpenRouter &amp; Cerebras
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="modal-status-box">
          <div className="modal-status-row">
            <span className="mono-label">ACTIVE ROUTES IN POOL</span>
            <span className="mono-value emerald-txt">
              {status?.providers?.configured_count ?? 0} configured
            </span>
          </div>
          <div className="modal-status-row">
            <span className="mono-label">PRE-BAKED VECTOR INDEX</span>
            <span className="mono-value">
              {status
                ? `${status.embedded_chunks} / ${status.total_chunks} sections (${status.progress_pct}%)`
                : 'Loading...'}
            </span>
          </div>
          {status && status.index_status === 'indexing' && (
            <div className="progress-track" style={{ marginTop: '0.55rem' }}>
              <div
                className="progress-fill"
                style={{ width: `${Math.max(4, status.progress_pct)}%` }}
              />
            </div>
          )}
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'gemini'}
            className={`modal-tab ${tab === 'gemini' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('gemini')}
          >
            Google Gemini {summary?.gemini ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'freellmapi'}
            className={`modal-tab ${tab === 'freellmapi' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('freellmapi')}
          >
            FreeLLMAPI (/v1) {summary?.freellmapi ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cloud'}
            className={`modal-tab ${tab === 'cloud' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('cloud')}
          >
            Groq / OpenRouter / Custom{' '}
            {summary?.groq || summary?.openrouter || summary?.cerebras || summary?.custom_openai
              ? '●'
              : ''}
          </button>
        </div>

        <form onSubmit={handleSave} className="modal-form">
          {tab === 'gemini' && (
            <>
              <label htmlFor="gemini-key-input" className="field-label">
                {summary?.gemini
                  ? 'Google Gemini API Key (Active · leave blank to keep current)'
                  : 'Google Gemini API Key'}
              </label>
              <input
                id="gemini-key-input"
                type="password"
                className="key-input"
                placeholder={summary?.gemini ? 'Configured ••••••••••••' : 'AIzaSy... or AQ....'}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
              />
              <div className="helper-row">
                <span>
                  Powers <code>gemini-3.8-flash</code> → <code>gemini-3.5-flash-lite</code> +{' '}
                  <code>gemini-embedding-001</code>.
                </span>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="external-link"
                >
                  AI Studio <ExternalLink size={12} />
                </a>
              </div>
            </>
          )}

          {tab === 'freellmapi' && (
            <>
              <div className="helper-row" style={{ marginBottom: '0.2rem' }}>
                <span>Connect your self-hosted FreeLLMAPI router (87 free providers, 1,313 endpoints).</span>
                <a
                  href="https://github.com/tashfeenahmed/freellmapi"
                  target="_blank"
                  rel="noreferrer"
                  className="external-link"
                >
                  GitHub Repo <ExternalLink size={12} />
                </a>
              </div>
              <label htmlFor="free-url-input" className="field-label">
                FreeLLMAPI Base URL
              </label>
              <input
                id="free-url-input"
                type="text"
                className="key-input"
                placeholder="http://localhost:3001/v1"
                value={freeUrl}
                onChange={(e) => setFreeUrl(e.target.value)}
              />
              <div className="two-col-fields">
                <div>
                  <label htmlFor="free-key-input" className="field-label">
                    Bearer Token
                  </label>
                  <input
                    id="free-key-input"
                    type="password"
                    className="key-input"
                    placeholder="flm_... (optional locally)"
                    value={freeKey}
                    onChange={(e) => setFreeKey(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="free-model-input" className="field-label">
                    Route / Model
                  </label>
                  <input
                    id="free-model-input"
                    type="text"
                    className="key-input"
                    placeholder="auto"
                    value={freeModel}
                    onChange={(e) => setFreeModel(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          {tab === 'cloud' && (
            <div className="cloud-providers-grid">
              <div className="two-col-fields">
                <div>
                  <label htmlFor="groq-key" className="field-label">
                    Groq API Key {summary?.groq ? '(Active)' : ''}
                  </label>
                  <input
                    id="groq-key"
                    type="password"
                    className="key-input"
                    placeholder="gsk_..."
                    value={groqKey}
                    onChange={(e) => setGroqKey(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="groq-model" className="field-label">
                    Groq Model
                  </label>
                  <input
                    id="groq-model"
                    type="text"
                    className="key-input"
                    value={groqModel}
                    onChange={(e) => setGroqModel(e.target.value)}
                  />
                </div>
              </div>

              <div className="two-col-fields">
                <div>
                  <label htmlFor="or-key" className="field-label">
                    OpenRouter Key {summary?.openrouter ? '(Active)' : ''}
                  </label>
                  <input
                    id="or-key"
                    type="password"
                    className="key-input"
                    placeholder="sk-or-v1-..."
                    value={orKey}
                    onChange={(e) => setOrKey(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="or-model" className="field-label">
                    OpenRouter Free Model
                  </label>
                  <input
                    id="or-model"
                    type="text"
                    className="key-input"
                    value={orModel}
                    onChange={(e) => setOrModel(e.target.value)}
                  />
                </div>
              </div>

              <div className="two-col-fields">
                <div>
                  <label htmlFor="cer-key" className="field-label">
                    Cerebras API Key {summary?.cerebras ? '(Active)' : ''}
                  </label>
                  <input
                    id="cer-key"
                    type="password"
                    className="key-input"
                    placeholder="csk-..."
                    value={cerKey}
                    onChange={(e) => setCerKey(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="custom-url" className="field-label">
                    Custom OpenAI /v1 URL
                  </label>
                  <input
                    id="custom-url"
                    type="text"
                    className="key-input"
                    placeholder="https://api.example.com/v1"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                  />
                </div>
              </div>

              {customUrl && (
                <div className="two-col-fields">
                  <div>
                    <label htmlFor="custom-key" className="field-label">
                      Custom API Key
                    </label>
                    <input
                      id="custom-key"
                      type="password"
                      className="key-input"
                      value={customKey}
                      onChange={(e) => setCustomKey(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="custom-model" className="field-label">
                      Custom Model ID
                    </label>
                    <input
                      id="custom-model"
                      type="text"
                      className="key-input"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {error && <div className="alert-box alert-box--error">{error}</div>}
          {successMsg && (
            <div className="alert-box alert-box--success">
              <CheckCircle2 size={16} />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="modal-actions">
            {status?.api_key_configured &&
              status.index_status !== 'indexing' &&
              status.progress_pct < 100 && (
                <button type="button" className="secondary-btn" onClick={handleReindex}>
                  <RefreshCw size={14} />
                  <span>Resume Vector Indexing</span>
                </button>
              )}
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
              <span>{saving ? 'Validating & Saving...' : 'Save Provider Config'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
