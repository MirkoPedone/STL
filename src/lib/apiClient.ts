import type {
  ApiConfigStatus,
  CadGenerationResponse,
  GenerationProgressEvent,
  PrecheckResult,
  SpaceInspection,
} from '../types';
import { loadUserApiKeys } from './storage';

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const keys = loadUserApiKeys();
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (keys.geminiApiKey) {
    headers['x-gemini-api-key'] = keys.geminiApiKey;
  }
  if (keys.hfToken) {
    headers['x-hf-token'] = keys.hfToken;
  }
  return headers;
}

export async function fetchApiStatus(): Promise<ApiConfigStatus> {
  const res = await fetch('/api/status');
  if (!res.ok) {
    throw new Error('Backend locale non raggiungibile sulla porta 3001.');
  }
  return res.json();
}

export async function runPhotoPrecheckApi(files: File[]): Promise<PrecheckResult> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('photos', file);
  }

  const res = await fetch('/api/gemini/precheck', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Errore durante l\'analisi fotografica con Gemini.');
  }
  return data as PrecheckResult;
}

export async function inspectSpaceApi(spaceId: string): Promise<SpaceInspection> {
  const res = await fetch('/api/hf/inspect-space', {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ spaceId }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Impossibile verificare lo Space Hugging Face.');
  }
  return data as SpaceInspection;
}

export async function streamOrganic3DGeneration(
  params: {
    files: File[];
    spaceId: string;
    removeBackground: boolean;
    steps?: number;
  },
  onEvent: (ev: GenerationProgressEvent) => void,
  signal?: AbortSignal
): Promise<GenerationProgressEvent> {
  const formData = new FormData();
  for (const file of params.files) {
    formData.append('photos', file);
  }
  formData.append('spaceId', params.spaceId);
  formData.append('removeBackground', String(params.removeBackground));
  if (params.steps) {
    formData.append('steps', String(params.steps));
  }

  const res = await fetch('/api/hf/generate-3d', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: formData,
    signal,
  });

  if (!res.ok) {
    let errText = `Errore HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.error) errText = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }

  if (!res.body) {
    throw new Error('Flusso di risposta non supportato dal browser.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: GenerationProgressEvent | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const event = JSON.parse(trimmed) as GenerationProgressEvent;
      onEvent(event);
      if (event.type === 'error') {
        throw new Error(event.message || 'Errore durante la generazione 3D.');
      }
      if (event.type === 'result') {
        finalResult = event;
      }
    }
  }

  if (buffer.trim()) {
    const event = JSON.parse(buffer.trim()) as GenerationProgressEvent;
    onEvent(event);
    if (event.type === 'error') {
      throw new Error(event.message || 'Errore durante la generazione 3D.');
    }
    if (event.type === 'result') {
      finalResult = event;
    }
  }

  if (!finalResult) {
    throw new Error('La connessione con il server si è chiusa prima di ricevere il modello 3D.');
  }

  return finalResult;
}

export async function generateOrRefineCadApi(params: {
  files: File[];
  description: string;
  measurements: Array<{ label: string; valueMm: string }>;
  history: Array<{ role: 'user' | 'assistant'; message: string }>;
  currentCode?: string;
  refinementPrompt?: string;
}): Promise<CadGenerationResponse> {
  const formData = new FormData();
  for (const file of params.files) {
    formData.append('photos', file);
  }
  formData.append('description', params.description);
  formData.append('measurements', JSON.stringify(params.measurements));
  formData.append('history', JSON.stringify(params.history));
  if (params.currentCode) {
    formData.append('currentCode', params.currentCode);
  }
  if (params.refinementPrompt) {
    formData.append('refinementPrompt', params.refinementPrompt);
  }

  const res = await fetch('/api/gemini/cad', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Errore durante la generazione del solido CAD.');
  }
  return data as CadGenerationResponse;
}
