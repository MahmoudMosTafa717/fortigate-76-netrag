import {
  Chapter,
  DocumentItem,
  ModelMeta,
  PageDetail,
  SourceChunk,
  SystemStatus,
  UserProvidersConfig,
} from './types';

export async function fetchStatus(): Promise<SystemStatus> {
  const res = await fetch('/api/status');
  if (!res.ok) throw new Error('Failed to load system status');
  return res.json();
}

export async function fetchChapters(): Promise<{ chapters: Chapter[]; total_pages: number }> {
  const res = await fetch('/api/chapters');
  if (!res.ok) throw new Error('Failed to load chapters');
  return res.json();
}

export async function fetchDocuments(): Promise<{
  primary_doc_id: string;
  documents: DocumentItem[];
}> {
  const res = await fetch('/api/documents');
  if (!res.ok) throw new Error('Failed to load documents');
  return res.json();
}

export async function uploadRagDocument(file: File): Promise<{
  ok: boolean;
  document: DocumentItem;
  documents: DocumentItem[];
  status: SystemStatus;
}> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/documents/upload', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
    throw new Error(err.detail || 'Upload failed');
  }
  return res.json();
}

export async function deleteRagDocument(docId: string): Promise<{
  ok: boolean;
  documents: DocumentItem[];
  status: SystemStatus;
}> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Delete failed' }));
    throw new Error(err.detail || 'Delete failed');
  }
  return res.json();
}

export async function fetchPageDetail(pageNum: number): Promise<PageDetail> {
  const res = await fetch(`/api/pages/${pageNum}`);
  if (!res.ok) throw new Error(`Failed to load page ${pageNum}`);
  return res.json();
}

export async function configureProviders(
  payload: Record<string, string | undefined>
): Promise<{ ok: boolean; status: SystemStatus }> {
  const res = await fetch('/api/providers/configure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to save provider config' }));
    throw new Error(err.detail || 'Failed to save provider config');
  }
  return res.json();
}

export async function fetchDefaultSystemPrompt(): Promise<string> {
  const res = await fetch('/api/prompt/default');
  if (!res.ok) throw new Error('Failed to load default system prompt');
  const data = await res.json();
  return data.system_prompt || '';
}

export async function testProviderKey(payload: {
  provider: string;
  api_key: string;
  model?: string;
  base_url?: string;
}): Promise<{ ok: boolean; provider: string; message: string }> {
  const res = await fetch('/api/providers/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Key test failed' }));
    throw new Error(err.detail || 'Key test failed');
  }
  return res.json();
}

export async function startIndexing(): Promise<SystemStatus> {
  const res = await fetch('/api/index/start', { method: 'POST' });
  if (!res.ok) throw new Error('Failed to start indexing');
  return res.json();
}

export interface StreamCallbacks {
  onSources: (sources: SourceChunk[], retrievalMode: string) => void;
  onModelMeta: (meta: ModelMeta) => void;
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  onError: (errMsg: string) => void;
}

export async function streamChatAnswer(
  params: {
    question: string;
    history: { role: string; content: string }[];
    chapter_id: number | null;
    doc_ids?: string[];
    model_route?: string;
    custom_system_prompt?: string;
    replace_system_prompt?: boolean;
    user_providers?: UserProvidersConfig;
  },
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Chat request failed');
    callbacks.onError(errText);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const evt of events) {
      const line = evt.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      try {
        const payload = JSON.parse(line.slice(6));
        if (payload.type === 'sources') {
          callbacks.onSources(payload.sources || [], payload.retrieval_mode || 'hybrid');
        } else if (payload.type === 'model') {
          callbacks.onModelMeta({
            route_id: payload.route_id,
            provider: payload.provider,
            model: payload.model,
            label: payload.label,
            failover_chain: payload.failover_chain || [],
          });
        } else if (payload.type === 'delta') {
          callbacks.onDelta(payload.text || '');
        } else if (payload.type === 'error') {
          callbacks.onError(payload.message || 'Generation error');
        } else if (payload.type === 'done') {
          callbacks.onDone();
        }
      } catch {
        // Ignore partial chunk
      }
    }
  }
}
