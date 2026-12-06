export interface ProviderRouteItem {
  id: string;
  provider: string;
  label: string;
  model: string;
  kind: 'gemini' | 'openai_compat';
  tier: string;
  configured: boolean;
  healthy: boolean;
  cooldown_seconds: number;
  last_error: string | null;
  base_url: string | null;
}

export interface ProviderStatusPayload {
  configured_count: number;
  routes: ProviderRouteItem[];
  env_summary: {
    gemini: boolean;
    freellmapi: boolean;
    freellmapi_url: string;
    freellmapi_model: string;
    groq: boolean;
    groq_model: string;
    openrouter: boolean;
    openrouter_model: string;
    cerebras: boolean;
    cerebras_model: string;
    custom_openai: boolean;
    custom_url: string;
    custom_model: string;
  };
}

export interface SystemStatus {
  pdf_loaded: boolean;
  pdf_binary_available: boolean;
  title: string;
  author: string;
  filename: string;
  total_pages: number;
  total_images: number;
  total_chapters: number;
  total_chunks: number;
  extra_documents_count: number;
  extra_chunks_count: number;
  api_key_configured: boolean;
  any_llm_configured: boolean;
  chat_model: string;
  embedding_model: string;
  index_status: 'idle' | 'indexing' | 'ready' | 'error';
  index_message: string;
  embedded_chunks: number;
  progress_pct: number;
  providers: ProviderStatusPayload;
}

export interface DocumentItem {
  id: string;
  title: string;
  filename: string;
  file_type: string;
  size_bytes?: number;
  total_pages: number;
  chunk_count: number;
  embedded_count: number;
  is_primary: boolean;
  pdf_binary_available?: boolean;
  uploaded_at?: number;
}

export interface Chapter {
  id: number;
  number: number;
  title: string;
  start_page: number;
  end_page: number;
  chunk_count: number;
  image_count: number;
  sections: string[];
}

export interface SourceChunk {
  id: string;
  doc_id: string;
  doc_title: string;
  is_primary: boolean;
  chapter_id: number;
  chapter_number: number;
  chapter_title: string;
  section_title: string;
  pages: number[];
  primary_page: number;
  has_visuals: boolean;
  image_count: number;
  text: string;
  score: number;
  semantic_similarity: number | null;
}

export interface PageDetail {
  page_num: number;
  chapter_id: number;
  chapter_title: string;
  text: string;
  image_count: number;
  headings: string[];
  image_url: string;
  pdf_binary_available: boolean;
  total_pages: number;
}

export interface ModelMeta {
  route_id: string;
  provider: string;
  model: string;
  label: string;
  failover_chain: string[];
}

export interface UserProvidersConfig {
  gemini_api_key?: string;
  gemini_model?: string;
  groq_api_key?: string;
  groq_model?: string;
  openrouter_api_key?: string;
  openrouter_model?: string;
  cerebras_api_key?: string;
  cerebras_model?: string;
  custom_base_url?: string;
  custom_api_key?: string;
  custom_model?: string;
}

export interface CustomPromptConfig {
  prompt: string;
  replaceDefault: boolean;
  presetName: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: SourceChunk[];
  retrievalMode?: string;
  modelMeta?: ModelMeta;
  isStreaming?: boolean;
  error?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  chapterId: number | null;
  lastPage: number;
  messages: ChatMessage[];
}
