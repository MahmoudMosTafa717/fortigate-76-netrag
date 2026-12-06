import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from '../icons';
import { configureProviders, startIndexing, testProviderKey } from '../api';
import { SystemStatus, UserProvidersConfig } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  status: SystemStatus | null;
  onStatusUpdate: (newStatus: SystemStatus) => void;
  userProviders: UserProvidersConfig;
  onSaveUserProviders: (next: UserProvidersConfig) => void;
}

type TabId = 'byok' | 'gemini' | 'freellmapi' | 'cloud';

export const ApiKeyModal: React.FC<Props> = ({
  isOpen,
  onClose,
  status,
  onStatusUpdate,
  userProviders,
  onSaveUserProviders,
}) => {
  const [tab, setTab] = useState<TabId>('byok');

  // Personal BYOK browser-only keys (used alongside server .env keys)
  const [byok, setByok] = useState<UserProvidersConfig>(userProviders);
  const [testingKey, setTestingKey] = useState<string | null>(null);

  // Server .env pool keys (admin / local dev)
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
    setByok(userProviders);
    setError(null);
    setSuccessMsg(null);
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
  }, [isOpen, status, userProviders, onClose]);

  if (!isOpen) return null;

  const byokCount = [
    byok.gemini_api_key,
    byok.groq_api_key,
    byok.openrouter_api_key,
    byok.cerebras_api_key,
    byok.custom_base_url,
  ].filter((v) => Boolean(v && v.trim())).length;

  const handleTestByok = async (provider: string, apiKey?: string, baseUrl?: string) => {
    if (!apiKey?.trim() && provider !== 'custom') {
      setError(`Enter a ${provider.toUpperCase()} API key first to test.`);
      return;
    }
    setTestingKey(provider);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await testProviderKey({
        provider,
        api_key: (apiKey || '').trim(),
        base_url: (baseUrl || '').trim(),
      });
      setSuccessMsg(res.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Key verification failed');
    } finally {
      setTestingKey(null);
    }
  };

  const handleSaveByok = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned: UserProvidersConfig = {
      gemini_api_key: byok.gemini_api_key?.trim() || undefined,
      gemini_model: byok.gemini_model?.trim() || 'gemini-3.8-flash',
      groq_api_key: byok.groq_api_key?.trim() || undefined,
      groq_model: byok.groq_model?.trim() || 'llama-3.3-70b-versatile',
      openrouter_api_key: byok.openrouter_api_key?.trim() || undefined,
      openrouter_model:
        byok.openrouter_model?.trim() || 'meta-llama/llama-3.3-70b-instruct:free',
      cerebras_api_key: byok.cerebras_api_key?.trim() || undefined,
      cerebras_model: byok.cerebras_model?.trim() || 'llama-3.3-70b',
      custom_base_url: byok.custom_base_url?.trim() || undefined,
      custom_api_key: byok.custom_api_key?.trim() || undefined,
      custom_model: byok.custom_model?.trim() || 'auto',
    };
    onSaveUserProviders(cleaned);
    setSuccessMsg(
      'Personal API keys saved in this browser! They now run alongside the server .env pool with automatic failover.'
    );
  };

  const handleClearByok = () => {
    const empty: UserProvidersConfig = {};
    setByok(empty);
    onSaveUserProviders(empty);
    setSuccessMsg('Cleared all personal browser keys. Using server .env pool.');
  };

  const handleSaveServerEnv = async (e: React.FormEvent) => {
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
      setSuccessMsg('Server .env LLM Factory configuration updated.');
      setGeminiKey('');
      setFreeKey('');
      setGroqKey('');
      setOrKey('');
      setCerKey('');
      setCustomKey('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update server configuration');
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
              <h3 id="llm-factory-title">Multi-LLM Factory &amp; Personal BYOK Keys</h3>
              <p className="modal-subtitle">
                Add your own API keys in this browser alongside the server&apos;s .env failover pool
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="modal-status-box">
          <div className="modal-status-row">
            <span className="mono-label">SERVER .ENV ROUTES</span>
            <span className="mono-value emerald-txt">
              {status?.providers?.configured_count ?? 0} active
            </span>
          </div>
          <div className="modal-status-row">
            <span className="mono-label">MY PERSONAL KEYS (BYOK)</span>
            <span className="mono-value">
              {byokCount > 0 ? `${byokCount} key(s) in browser` : 'None added yet'}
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
            aria-selected={tab === 'byok'}
            className={`modal-tab ${tab === 'byok' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('byok')}
          >
            My Keys (BYOK) {byokCount > 0 ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'gemini'}
            className={`modal-tab ${tab === 'gemini' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('gemini')}
          >
            Server Gemini {summary?.gemini ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'freellmapi'}
            className={`modal-tab ${tab === 'freellmapi' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('freellmapi')}
          >
            FreeLLMAPI {summary?.freellmapi ? '●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cloud'}
            className={`modal-tab ${tab === 'cloud' ? 'modal-tab--active' : ''}`}
            onClick={() => setTab('cloud')}
          >
            Server Cloud{' '}
            {summary?.groq || summary?.openrouter || summary?.cerebras || summary?.custom_openai
              ? '●'
              : ''}
          </button>
        </div>

        {tab === 'byok' ? (
          <form onSubmit={handleSaveByok} className="modal-form">
            <p className="byok-privacy-note">
              <KeyRound size={13} />
              <span>
                Stored <strong>only in your browser</strong> (<code>localStorage</code>) — never
                overwrites server <code>.env</code> keys. In Auto Failover mode, your keys run
                alongside the server pool.
              </span>
            </p>

            <div className="cloud-providers-grid">
              {/* Personal Gemini */}
              <div className="byok-row">
                <div className="byok-input-col">
                  <label htmlFor="byok-gemini" className="field-label">
                    My Gemini API Key
                  </label>
                  <input
                    id="byok-gemini"
                    type="password"
                    className="key-input"
                    placeholder="AIzaSy... or AQ...."
                    value={byok.gemini_api_key || ''}
                    onChange={(e) => setByok({ ...byok, gemini_api_key: e.target.value })}
                  />
                </div>
                <div className="byok-model-col">
                  <label htmlFor="byok-gemini-model" className="field-label">
                    Model
                  </label>
                  <select
                    id="byok-gemini-model"
                    className="key-input"
                    value={byok.gemini_model || 'gemini-3.8-flash'}
                    onChange={(e) => setByok({ ...byok, gemini_model: e.target.value })}
                  >
                    <option value="gemini-3.8-flash">gemini-3.8-flash</option>
                    <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                    <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                  </select>
                </div>
                <button
                  type="button"
                  className="secondary-btn byok-test-btn"
                  disabled={testingKey === 'gemini'}
                  onClick={() => handleTestByok('gemini', byok.gemini_api_key)}
                >
                  {testingKey === 'gemini' ? <Loader2 size={13} className="spin" /> : 'Test'}
                </button>
              </div>

              {/* Personal Groq */}
              <div className="byok-row">
                <div className="byok-input-col">
                  <label htmlFor="byok-groq" className="field-label">
                    My Groq API Key (Free)
                  </label>
                  <input
                    id="byok-groq"
                    type="password"
                    className="key-input"
                    placeholder="gsk_..."
                    value={byok.groq_api_key || ''}
                    onChange={(e) => setByok({ ...byok, groq_api_key: e.target.value })}
                  />
                </div>
                <div className="byok-model-col">
                  <label htmlFor="byok-groq-model" className="field-label">
                    Model
                  </label>
                  <input
                    id="byok-groq-model"
                    type="text"
                    className="key-input"
                    value={byok.groq_model || 'llama-3.3-70b-versatile'}
                    onChange={(e) => setByok({ ...byok, groq_model: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="secondary-btn byok-test-btn"
                  disabled={testingKey === 'groq'}
                  onClick={() => handleTestByok('groq', byok.groq_api_key)}
                >
                  {testingKey === 'groq' ? <Loader2 size={13} className="spin" /> : 'Test'}
                </button>
              </div>

              {/* Personal OpenRouter */}
              <div className="byok-row">
                <div className="byok-input-col">
                  <label htmlFor="byok-or" className="field-label">
                    My OpenRouter API Key
                  </label>
                  <input
                    id="byok-or"
                    type="password"
                    className="key-input"
                    placeholder="sk-or-v1-..."
                    value={byok.openrouter_api_key || ''}
                    onChange={(e) => setByok({ ...byok, openrouter_api_key: e.target.value })}
                  />
                </div>
                <div className="byok-model-col">
                  <label htmlFor="byok-or-model" className="field-label">
                    Model
                  </label>
                  <input
                    id="byok-or-model"
                    type="text"
                    className="key-input"
                    value={byok.openrouter_model || 'meta-llama/llama-3.3-70b-instruct:free'}
                    onChange={(e) => setByok({ ...byok, openrouter_model: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="secondary-btn byok-test-btn"
                  disabled={testingKey === 'openrouter'}
                  onClick={() => handleTestByok('openrouter', byok.openrouter_api_key)}
                >
                  {testingKey === 'openrouter' ? <Loader2 size={13} className="spin" /> : 'Test'}
                </button>
              </div>

              {/* Personal Custom / FreeLLMAPI Endpoint */}
              <div className="two-col-fields">
                <div>
                  <label htmlFor="byok-custom-url" className="field-label">
                    My Custom / FreeLLMAPI URL
                  </label>
                  <input
                    id="byok-custom-url"
                    type="text"
                    className="key-input"
                    placeholder="http://localhost:3001/v1 or https://..."
                    value={byok.custom_base_url || ''}
                    onChange={(e) => setByok({ ...byok, custom_base_url: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="byok-custom-key" className="field-label">
                    Custom Bearer Key &amp; Model
                  </label>
                  <div style={{ display: 'flex', gap: '0.35rem' }}>
                    <input
                      id="byok-custom-key"
                      type="password"
                      className="key-input"
                      style={{ flex: 1 }}
                      placeholder="API Key"
                      value={byok.custom_api_key || ''}
                      onChange={(e) => setByok({ ...byok, custom_api_key: e.target.value })}
                    />
                    <input
                      aria-label="Custom model ID"
                      type="text"
                      className="key-input"
                      style={{ width: '95px' }}
                      placeholder="auto"
                      value={byok.custom_model || ''}
                      onChange={(e) => setByok({ ...byok, custom_model: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            </div>

            {error && <div className="alert-box alert-box--error">{error}</div>}
            {successMsg && (
              <div className="alert-box alert-box--success">
                <CheckCircle2 size={16} />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="modal-actions">
              {byokCount > 0 && (
                <button type="button" className="secondary-btn" onClick={handleClearByok}>
                  <Trash2 size={13} />
                  <span>Clear My Keys</span>
                </button>
              )}
              <button type="submit" className="primary-btn">
                <Sparkles size={14} />
                <span>Save My Personal Keys</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSaveServerEnv} className="modal-form">
            {tab === 'gemini' && (
              <>
                <label htmlFor="gemini-key-input" className="field-label">
                  {summary?.gemini
                    ? 'Server .env Gemini API Key (Active · leave blank to keep)'
                    : 'Server .env Gemini API Key'}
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
                  <span>
                    Connect your self-hosted FreeLLMAPI router (87 free providers, 1,313 endpoints).
                  </span>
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
                      Server Groq Key {summary?.groq ? '(Active)' : ''}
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
                      Server OpenRouter Key {summary?.openrouter ? '(Active)' : ''}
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
                      OpenRouter Model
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
                      Server Cerebras Key {summary?.cerebras ? '(Active)' : ''}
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
                      Server Custom /v1 URL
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
                <span>{saving ? 'Saving to Server...' : 'Save Server .env Config'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
