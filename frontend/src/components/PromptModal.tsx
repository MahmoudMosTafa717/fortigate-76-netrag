import React, { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, Sliders, Sparkles, X } from '../icons';
import { fetchDefaultSystemPrompt } from '../api';
import { CustomPromptConfig } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  config: CustomPromptConfig;
  onSave: (next: CustomPromptConfig) => void;
}

const FORMAT_PRESETS: { name: string; label: string; prompt: string }[] = [
  {
    name: 'default',
    label: 'Default Grounded',
    prompt: '',
  },
  {
    name: 'bullets',
    label: 'Executive Bullets',
    prompt:
      'Respond as a concise executive summary using short bullet points only (maximum 6 bullets). Highlight key FortiOS concepts in bold and include [p. N] on every bullet.',
  },
  {
    name: 'cli_first',
    label: 'CLI & GUI First',
    prompt:
      'Structure every answer in 3 sections:\n1. **Exact GUI Path & CLI Commands** (fenced code blocks first)\n2. **Step-by-Step Verification**\n3. **Troubleshooting Notes** (only if present in the book)',
  },
  {
    name: 'exam_qa',
    label: 'NSE4 / Exam Study',
    prompt:
      'Format the answer for FortiGate certification study:\n- **Core Concept** (2 sentences max)\n- **How It Works (Packet / Decision Order)**\n- **Common Gotchas & Exam Traps** mentioned in the book\n- **1 Quick Self-Check Question** at the end.',
  },
  {
    name: 'json_strict',
    label: 'Strict JSON Output',
    prompt:
      'Return the entire response as a single valid fenced ```json code block matching this exact schema (using ONLY facts from the book):\n{\n  "summary": "string",\n  "steps": ["string"],\n  "gui_or_cli": ["string"],\n  "cited_pages": [123]\n}',
  },
  {
    name: 'egyptian_tutor',
    label: 'Arabic Tutor Style',
    prompt:
      'اشرح الإجابة بالعامية المصرية الواضحة والمنظمة زي أسلوب كتاب المهندس محمد سامي، مع الاحتفاظ بجميع مصطلحات FortiGate ومسارات الـ GUI وأوامر الـ CLI بالإنجليزية، مع ذكر أرقام الصفحات [p. N] في كل نقطة.',
  },
];

export const PromptModal: React.FC<Props> = ({ isOpen, onClose, config, onSave }) => {
  const [draftPrompt, setDraftPrompt] = useState(config.prompt);
  const [replaceDefault, setReplaceDefault] = useState(config.replaceDefault);
  const [presetName, setPresetName] = useState(config.presetName);
  const [basePromptPreview, setBasePromptPreview] = useState('');
  const [showBase, setShowBase] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDraftPrompt(config.prompt);
    setReplaceDefault(config.replaceDefault);
    setPresetName(config.presetName);
    fetchDefaultSystemPrompt()
      .then(setBasePromptPreview)
      .catch(() => {});

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, config, onClose]);

  if (!isOpen) return null;

  const handleSelectPreset = (p: (typeof FORMAT_PRESETS)[number]) => {
    setPresetName(p.name);
    setDraftPrompt(p.prompt);
    setReplaceDefault(false);
  };

  const handleLoadFullBaseForEdit = () => {
    setPresetName('custom_full');
    setReplaceDefault(true);
    setDraftPrompt(basePromptPreview || draftPrompt);
  };

  const handleReset = () => {
    const resetCfg: CustomPromptConfig = {
      prompt: '',
      replaceDefault: false,
      presetName: 'default',
    };
    setDraftPrompt('');
    setReplaceDefault(false);
    setPresetName('default');
    onSave(resetCfg);
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      prompt: draftPrompt.trim(),
      replaceDefault,
      presetName: draftPrompt.trim() ? presetName : 'default',
    });
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-modal-title"
      onClick={onClose}
    >
      <div className="modal-card modal-card--wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <div className="modal-icon-badge">
              <Sliders size={18} />
            </div>
            <div>
              <h3 id="prompt-modal-title">System Prompt &amp; Answer Format</h3>
              <p className="modal-subtitle">
                Customize how answers are structured (stored in your browser — personal to you)
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <div className="preset-section">
          <span className="mono-label">QUICK FORMAT PRESETS</span>
          <div className="preset-chips-row">
            {FORMAT_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className={`preset-chip ${presetName === p.name ? 'preset-chip--active' : ''}`}
                onClick={() => handleSelectPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <div className="prompt-label-row">
            <label htmlFor="custom-system-prompt-input" className="field-label">
              {replaceDefault
                ? 'Full Custom System Prompt (Replaces Default)'
                : 'Custom Format & Style Instructions (Appended to Strict Grounding Rules)'}
            </label>
            <button
              type="button"
              className="text-link-btn"
              onClick={() => setShowBase((v) => !v)}
            >
              {showBase ? 'Hide Base Rules' : 'View Base Rules'}
            </button>
          </div>

          {showBase && basePromptPreview && (
            <div className="base-prompt-box">
              <pre>{basePromptPreview}</pre>
              <button
                type="button"
                className="secondary-btn"
                style={{ marginTop: '0.45rem' }}
                onClick={handleLoadFullBaseForEdit}
              >
                Copy Base Prompt to Edit Fully
              </button>
            </div>
          )}

          <textarea
            id="custom-system-prompt-input"
            rows={6}
            className="prompt-textarea"
            placeholder="Example: Always respond as a Markdown comparison table with columns: Feature | GUI Path | CLI Command | Page..."
            value={draftPrompt}
            onChange={(e) => {
              setDraftPrompt(e.target.value);
              if (presetName !== 'custom_full') setPresetName('custom');
            }}
          />

          <label className="checkbox-inline-row">
            <input
              type="checkbox"
              checked={replaceDefault}
              onChange={(e) => setReplaceDefault(e.target.checked)}
            />
            <span>
              <strong>Full System Prompt Override</strong> (uncheck to keep strict PDF grounding &amp;
              clickable <code>[p. N]</code> rules active automatically)
            </span>
          </label>

          <div className="modal-actions">
            <button type="button" className="secondary-btn" onClick={handleReset}>
              <RotateCcw size={13} />
              <span>Reset to Default</span>
            </button>
            <button type="submit" className="primary-btn">
              <CheckCircle2 size={14} />
              <span>Save Prompt &amp; Format</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
