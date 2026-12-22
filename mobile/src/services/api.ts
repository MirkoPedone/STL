import type {
  AppSettings,
  CadMeasurement,
  CadResponsePayload,
  MissingAngle,
  MobilePhoto,
  OrganicJobStatus,
  PrecheckResult,
  ServerStatus,
} from '../types/models';
import { writeBase64ImageToCache } from './storage';

function buildHeaders(settings: AppSettings, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (settings.geminiApiKey.trim()) {
    headers['x-gemini-api-key'] = settings.geminiApiKey.trim();
  }
  if (settings.hfToken.trim()) {
    headers['x-hf-token'] = settings.hfToken.trim();
  }
  return headers;
}

function appendPhotoToFormData(formData: FormData, field: string, photo: MobilePhoto) {
  // React Native FormData expects { uri, name, type }
  formData.append(field, {
    uri: photo.uri,
    name: photo.name || 'photo.jpg',
    type: photo.mimeType || 'image/jpeg',
  } as unknown as Blob);
}

export async function fetchServerStatus(settings: AppSettings): Promise<ServerStatus> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${settings.serverUrl}/api/status`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as ServerStatus;
  } finally {
    clearTimeout(timeout);
  }
}

export async function runPhotoPrecheckMobile(
  settings: AppSettings,
  photos: MobilePhoto[]
): Promise<PrecheckResult> {
  const formData = new FormData();
  for (const p of photos) {
    appendPhotoToFormData(formData, 'photos', p);
  }
  const res = await fetch(`${settings.serverUrl}/api/gemini/precheck`, {
    method: 'POST',
    headers: buildHeaders(settings),
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Errore pre-check fotografico Gemini.');
  return data as PrecheckResult;
}

export async function generateMissingViewsMobile(
  settings: AppSettings,
  photos: MobilePhoto[],
  targetAngles: MissingAngle[]
): Promise<{ generatedPhotos: MobilePhoto[]; modelUsed: string }> {
  const formData = new FormData();
  for (const p of photos) {
    appendPhotoToFormData(formData, 'photos', p);
  }
  formData.append('targetAngles', JSON.stringify(targetAngles));

  const res = await fetch(`${settings.serverUrl}/api/gemini/generate-views`, {
    method: 'POST',
    headers: buildHeaders(settings),
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Errore generazione angolazioni con Gemini.');

  const rawViews = Array.isArray(data?.views) ? data.views : [];
  const generatedPhotos: MobilePhoto[] = [];

  for (const v of rawViews) {
    const uri = await writeBase64ImageToCache(v.base64, v.fileName || `vista_${v.role}.png`);
    generatedPhotos.push({
      id: `ai_${Date.now()}_${v.role}_${Math.random().toString(36).slice(2, 6)}`,
      uri,
      name: v.fileName || `vista_${v.role}.png`,
      mimeType: v.mimeType || 'image/png',
      role: v.role,
      generatedByAi: true,
    });
  }

  return {
    generatedPhotos,
    modelUsed: String(data?.modelUsed || 'gemini-2.5-flash-image'),
  };
}

export async function startOrganicJobMobile(
  settings: AppSettings,
  params: {
    photos: MobilePhoto[];
    spaceId: string;
    removeBackground: boolean;
    steps: number;
  }
): Promise<{ jobId: string }> {
  const formData = new FormData();
  for (const p of params.photos) {
    appendPhotoToFormData(formData, 'photos', p);
  }
  formData.append('spaceId', params.spaceId);
  formData.append('removeBackground', String(params.removeBackground));
  formData.append('steps', String(params.steps));

  const res = await fetch(`${settings.serverUrl}/api/mobile/jobs/organic`, {
    method: 'POST',
    headers: buildHeaders(settings),
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Impossibile avviare la generazione 3D.');
  return { jobId: String(data.jobId) };
}

export async function pollOrganicJobMobile(
  settings: AppSettings,
  jobId: string
): Promise<OrganicJobStatus> {
  const res = await fetch(`${settings.serverUrl}/api/mobile/jobs/${jobId}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Impossibile leggere lo stato del job.');
  return data as OrganicJobStatus;
}

export async function generateOrRefineCadMobile(
  settings: AppSettings,
  params: {
    photos: MobilePhoto[];
    description: string;
    measurements: CadMeasurement[];
    history: Array<{ role: 'user' | 'assistant'; message: string }>;
    currentCode?: string;
    refinementPrompt?: string;
    qualityMode?: 'precision' | 'fast';
  }
): Promise<CadResponsePayload> {
  const formData = new FormData();
  for (const p of params.photos) {
    appendPhotoToFormData(formData, 'photos', p);
  }
  formData.append('description', params.description);
  formData.append('measurements', JSON.stringify(params.measurements));
  formData.append('history', JSON.stringify(params.history));
  if (params.qualityMode) formData.append('qualityMode', params.qualityMode);
  if (params.currentCode) formData.append('currentCode', params.currentCode);
  if (params.refinementPrompt) formData.append('refinementPrompt', params.refinementPrompt);

  const res = await fetch(`${settings.serverUrl}/api/gemini/cad`, {
    method: 'POST',
    headers: buildHeaders(settings),
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || 'Errore nella generazione CAD con Gemini.');
  return data as CadResponsePayload;
}
