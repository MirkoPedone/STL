import type {
  AgentStreamEvent,
  FilamentChoice,
  ProjectListItem,
  ProjectRecord,
  ServerStatusV2,
} from '../types';

const API_KEY_STORAGE = 'stl-workbench-v2:gemini-key';

export function loadBrowserGeminiKey(): string {
  try {
    return window.localStorage.getItem(API_KEY_STORAGE)?.trim() || '';
  } catch {
    return '';
  }
}

export function saveBrowserGeminiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) window.localStorage.setItem(API_KEY_STORAGE, trimmed);
    else window.localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // ignore
  }
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const key = loadBrowserGeminiKey();
  if (key) headers['x-gemini-api-key'] = key;
  return headers;
}

export async function fetchStatusV2(): Promise<ServerStatusV2> {
  const res = await fetch('/api/status');
  if (!res.ok) throw new Error('Backend FormaLab non raggiungibile sulla porta 3002.');
  return res.json();
}

export async function listProjectsApi(): Promise<ProjectListItem[]> {
  const res = await fetch('/api/projects');
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data?.projects) ? data.projects : [];
}

export async function fetchProjectApi(projectId: string): Promise<ProjectRecord> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Impossibile caricare il progetto.');
  return data as ProjectRecord;
}

export async function updateProjectMetaApi(
  projectId: string,
  patch: { title?: string; bedMm?: { x: number; y: number }; filament?: FilamentChoice }
): Promise<ProjectRecord> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Impossibile aggiornare il progetto.');
  return data as ProjectRecord;
}

export async function deleteProjectApi(projectId: string): Promise<void> {
  await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
}

export async function recompileProjectCodeApi(
  projectId: string,
  code: string,
  baseVersion?: number
): Promise<ProjectRecord> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/recompile`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ code, baseVersion }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Errore durante la ricompilazione build123d.');
  }
  return data.project as ProjectRecord;
}

export async function streamAgentRunApi(
  params: {
    projectId?: string;
    message: string;
    files: File[];
    bedX: number;
    bedY: number;
    filament?: FilamentChoice;
    baseVersion?: number;
    maxSteps?: number;
  },
  onEvent: (ev: AgentStreamEvent) => void,
  signal?: AbortSignal
): Promise<ProjectRecord | null> {
  const formData = new FormData();
  if (params.projectId) formData.append('projectId', params.projectId);
  formData.append('message', params.message);
  formData.append('bedX', String(params.bedX));
  formData.append('bedY', String(params.bedY));
  if (params.filament) formData.append('filament', params.filament);
  if (params.baseVersion) formData.append('baseVersion', String(params.baseVersion));
  if (params.maxSteps) formData.append('maxSteps', String(params.maxSteps));
  for (const f of params.files) {
    formData.append('photos', f);
  }

  const res = await fetch('/api/agent/run', {
    method: 'POST',
    headers: buildHeaders(),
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
    throw new Error('Streaming non supportato dal browser.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalProject: ProjectRecord | null = null;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const ev = JSON.parse(trimmed) as AgentStreamEvent;
    onEvent(ev);
    if (ev.type === 'error') {
      throw new Error(ev.message || 'Errore agente CAD.');
    }
    if (ev.project) {
      finalProject = ev.project;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return finalProject;
}

export async function attachAgentRunStreamApi(
  projectId: string,
  onEvent: (ev: AgentStreamEvent) => void,
  signal?: AbortSignal
): Promise<{ attached: boolean; project: ProjectRecord | null }> {
  const res = await fetch(`/api/agent/stream/${encodeURIComponent(projectId)}`, {
    method: 'GET',
    headers: buildHeaders(),
    signal,
  });

  if (res.status === 204 || !res.ok || !res.body) {
    return { attached: false, project: null };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalProject: ProjectRecord | null = null;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const ev = JSON.parse(trimmed) as AgentStreamEvent;
    onEvent(ev);
    if (ev.type === 'error') {
      throw new Error(ev.message || 'Errore agente CAD.');
    }
    if (ev.project) {
      finalProject = ev.project;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return { attached: true, project: finalProject };
}

export async function abortAgentRunApi(projectId: string): Promise<void> {
  await fetch(`/api/agent/abort/${encodeURIComponent(projectId)}`, {
    method: 'POST',
    headers: buildHeaders(),
  }).catch(() => {});
}
