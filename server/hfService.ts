import { Client } from '@gradio/client';
import type { UploadedImageBuffer } from './geminiService.ts';

export interface SpaceInspectionResult {
  spaceId: string;
  stage: string;
  hardware: string | null;
  online: boolean;
  detectedPipeline: 'hunyuan3d' | 'trellis' | 'trellis2' | 'generic' | 'unavailable';
  primaryEndpoint: string | null;
  supportsMultiView: boolean;
  supportsRembg: boolean;
  endpoints: string[];
  message: string;
}

interface GradioParamInfo {
  parameter_name?: string;
  parameter_default?: unknown;
  parameter_has_default?: boolean;
  component?: string;
  type?: { type?: string };
  python_type?: { type?: string };
}

interface GradioReturnInfo {
  label?: string;
  component?: string;
  python_type?: { type?: string };
}

interface GradioEndpointSchema {
  parameters?: GradioParamInfo[];
  returns?: GradioReturnInfo[];
}

function getCleanHfToken(): `hf_${string}` | undefined {
  const raw = process.env.HF_TOKEN?.trim();
  if (!raw) return undefined;
  if (raw.startsWith('hf_')) return raw as `hf_${string}`;
  return undefined;
}

async function fetchSpaceHubMetadata(spaceId: string, hfToken?: string) {
  const cleanId = spaceId.trim().replace(/^https?:\/\/huggingface\.co\/spaces\//i, '').replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  const res = await fetch(`https://huggingface.co/api/spaces/${cleanId}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404) {
    throw new Error(`Lo Space "${cleanId}" non esiste o è privato (HTTP 404). Verifica l'ID dello Space.`);
  }
  if (!res.ok) {
    throw new Error(`Impossibile interrogare Hugging Face per "${cleanId}" (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as {
    id: string;
    runtime?: {
      stage?: string;
      hardware?: { current?: string | null; requested?: string | null };
    };
  };

  return {
    id: data.id || cleanId,
    stage: data.runtime?.stage || 'UNKNOWN',
    hardware: data.runtime?.hardware?.current || data.runtime?.hardware?.requested || null,
  };
}

function classifyEndpoints(
  namedEndpoints: Record<string, GradioEndpointSchema>,
  spaceId: string
): {
  pipeline: 'hunyuan3d' | 'trellis' | 'trellis2' | 'generic' | 'unavailable';
  primaryEndpoint: string | null;
  supportsMultiView: boolean;
  supportsRembg: boolean;
} {
  const names = Object.keys(namedEndpoints);

  // 1. Hunyuan3D-2 / Hunyuan3D-2mv
  if (namedEndpoints['/shape_generation']) {
    const params = namedEndpoints['/shape_generation'].parameters || [];
    const hasMvParams = params.some((p) => p.parameter_name?.startsWith('mv_image_'));
    const isMvModel = spaceId.toLowerCase().includes('mv');
    const hasRembg = params.some((p) => p.parameter_name?.includes('rembg'));
    return {
      pipeline: 'hunyuan3d',
      primaryEndpoint: '/shape_generation',
      supportsMultiView: hasMvParams && isMvModel,
      supportsRembg: hasRembg,
    };
  }

  // 2. TRELLIS v1 (trellis-community/TRELLIS or forks)
  if (namedEndpoints['/generate_and_extract_glb']) {
    const params = namedEndpoints['/generate_and_extract_glb'].parameters || [];
    const hasMulti = params.some((p) => p.parameter_name === 'multiimages');
    return {
      pipeline: 'trellis',
      primaryEndpoint: '/generate_and_extract_glb',
      supportsMultiView: hasMulti,
      supportsRembg: Boolean(namedEndpoints['/preprocess_image']),
    };
  }

  // 3. TRELLIS.2 (microsoft/TRELLIS.2)
  if (namedEndpoints['/image_to_3d'] && namedEndpoints['/extract_glb']) {
    return {
      pipeline: 'trellis2',
      primaryEndpoint: '/image_to_3d → /extract_glb',
      supportsMultiView: false,
      supportsRembg: Boolean(namedEndpoints['/preprocess_image']),
    };
  }

  // 4. Generic Gradio Image-to-3D signature detection (e.g. TripoSR forks, InstantMesh, Unique3D, SF3D)
  for (const epName of names) {
    if (epName.startsWith('/lambda') || epName.startsWith('/on_')) continue;
    const ep = namedEndpoints[epName];
    const params = ep.parameters || [];
    const returns = ep.returns || [];

    const acceptsImage = params.some((p) => {
      const comp = (p.component || '').toLowerCase();
      const pname = (p.parameter_name || '').toLowerCase();
      return comp.includes('image') || pname.includes('image') || pname === 'input_image';
    });

    const returns3D = returns.some((r) => {
      const comp = (r.component || '').toLowerCase();
      const label = (r.label || '').toLowerCase();
      const ptype = (r.python_type?.type || '').toLowerCase();
      return (
        comp.includes('model3d') ||
        comp.includes('file') ||
        comp.includes('download') ||
        label.includes('glb') ||
        label.includes('obj') ||
        label.includes('mesh') ||
        label.includes('3d') ||
        ptype === 'filepath'
      );
    });

    if (acceptsImage && returns3D) {
      const hasRembg = params.some((p) => {
        const n = (p.parameter_name || '').toLowerCase();
        return n.includes('rembg') || n.includes('foreground') || n.includes('remove_bg') || n.includes('do_remove_background');
      });
      return {
        pipeline: 'generic',
        primaryEndpoint: epName,
        supportsMultiView: false,
        supportsRembg: hasRembg,
      };
    }
  }

  return {
    pipeline: 'unavailable',
    primaryEndpoint: null,
    supportsMultiView: false,
    supportsRembg: false,
  };
}

export async function inspectHfSpace(spaceId: string): Promise<SpaceInspectionResult> {
  const hfToken = getCleanHfToken();
  const cleanId = spaceId.trim().replace(/^https?:\/\/huggingface\.co\/spaces\//i, '').replace(/\/+$/, '');

  const hub = await fetchSpaceHubMetadata(cleanId, hfToken);

  const unhealthyStages = ['RUNTIME_ERROR', 'CONFIG_ERROR', 'BUILD_ERROR', 'PAUSED', 'STOPPED'];
  if (unhealthyStages.includes(hub.stage)) {
    return {
      spaceId: hub.id,
      stage: hub.stage,
      hardware: hub.hardware,
      online: false,
      detectedPipeline: 'unavailable',
      primaryEndpoint: null,
      supportsMultiView: false,
      supportsRembg: false,
      endpoints: [],
      message: `Lo Space "${hub.id}" è attualmente offline su Hugging Face (stato: ${hub.stage}). Seleziona un altro Space attivo.`,
    };
  }

  const client = await Promise.race([
    Client.connect(hub.id, {
      ...(hfToken ? { hf_token: hfToken } : {}),
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Timeout di connessione allo Space Gradio (15s). Lo Space potrebbe essere in fase di avvio (SLEEPING/BUILDING).')), 15000)
    ),
  ]);

  try {
    const apiInfo = (await client.view_api()) as {
      named_endpoints?: Record<string, GradioEndpointSchema>;
    };
    const namedEndpoints = apiInfo?.named_endpoints || {};
    const endpointList = Object.keys(namedEndpoints).filter((k) => !k.startsWith('/lambda'));
    const classification = classifyEndpoints(namedEndpoints, hub.id);

    if (classification.pipeline === 'unavailable') {
      return {
        spaceId: hub.id,
        stage: hub.stage,
        hardware: hub.hardware,
        online: false,
        detectedPipeline: 'unavailable',
        primaryEndpoint: null,
        supportsMultiView: false,
        supportsRembg: false,
        endpoints: endpointList,
        message: `Connesso a "${hub.id}", ma non è stato rilevato alcun endpoint Gradio compatibile Image-to-3D.`,
      };
    }

    return {
      spaceId: hub.id,
      stage: hub.stage,
      hardware: hub.hardware,
      online: true,
      detectedPipeline: classification.pipeline,
      primaryEndpoint: classification.primaryEndpoint,
      supportsMultiView: classification.supportsMultiView,
      supportsRembg: classification.supportsRembg,
      endpoints: endpointList,
      message: `Space "${hub.id}" attivo (${hub.hardware || 'CPU/GPU'}) — endpoint rilevato: ${classification.primaryEndpoint}`,
    };
  } finally {
    try {
      client.close();
    } catch {
      // ignore close errors
    }
  }
}

export interface Generate3DOptions {
  spaceId: string;
  images: UploadedImageBuffer[];
  removeBackground: boolean;
  steps?: number;
}

export interface ProgressNotification {
  stage: string;
  message: string;
  queuePosition?: number | null;
  queueSize?: number | null;
  etaSeconds?: number | null;
  progressPercent?: number | null;
}

function formatGradioError(err: unknown, spaceId: string, hasHfToken: boolean): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err);
  const lower = raw.toLowerCase();

  if (lower.includes('zerogpu') || lower.includes('gpu quota') || lower.includes('exceeded your') || lower.includes('daily quota')) {
    return hasHfToken
      ? `Quota ZeroGPU temporaneamente esaurita per il tuo account su "${spaceId}". Attendi qualche minuto oppure prova un altro Space preset.`
      : `Quota ZeroGPU anonima raggiunta sull'IP corrente per "${spaceId}". Aggiungi un HF_TOKEN gratuito nel file .env per ottenere molta più quota gratuita, oppure riprova tra qualche minuto.`;
  }
  if (lower.includes('queue') && lower.includes('full')) {
    return `La coda pubblica dello Space "${spaceId}" è piena in questo momento. Riprova tra 30 secondi o passa a un altro Space (es. trellis-community/TRELLIS o tencent/Hunyuan3D-2).`;
  }
  if (lower.includes('runtime_error') || lower.includes('config_error') || lower.includes('space is not running') || lower.includes('paused')) {
    return `Lo Space "${spaceId}" è attualmente offline o in errore su Hugging Face. Seleziona uno degli altri Space attivi dalla lista.`;
  }
  if (lower.includes('timeout') || lower.includes('aborted')) {
    return `Timeout durante l'attesa della generazione su "${spaceId}" (coda ZeroGPU molto lunga). Riprova o riduci il numero di step.`;
  }
  return `Errore dallo Space "${spaceId}": ${raw}`;
}

async function runGradioJob(
  client: Client,
  endpoint: string,
  payload: Record<string, unknown> | unknown[],
  stepLabel: string,
  onProgress: (info: ProgressNotification) => void,
  timeoutMs = 240000
): Promise<unknown[]> {
  const job = (
    client.submit as (
      ep: string,
      data: Record<string, unknown> | unknown[],
      event_data?: unknown,
      trigger_id?: number | null,
      all_events?: boolean
    ) => ReturnType<Client['submit']>
  )(endpoint, payload, null, null, true);

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      try {
        job.cancel();
      } catch {
        // ignore
      }
      reject(new Error(`Timeout dopo ${Math.round(timeoutMs / 1000)}s sull'endpoint ${endpoint}`));
    }, timeoutMs);
  });

  const iterate = async (): Promise<unknown[]> => {
    let finalData: unknown[] | null = null;
    let statusComplete = false;

    for await (const msg of job) {
      if (msg.type === 'data') {
        finalData = msg.data as unknown[];
        if (statusComplete) {
          break;
        }
      } else if (msg.type === 'status') {
        if (msg.stage === 'error') {
          const errDetail =
            typeof msg.message === 'string'
              ? msg.message
              : Array.isArray(msg.message)
              ? msg.message.map((m) => m.message).join('; ')
              : `Errore durante ${stepLabel}`;
          throw new Error(errDetail);
        }

        if (msg.stage === 'complete') {
          statusComplete = true;
          if (finalData !== null) {
            break;
          }
          continue;
        }

        const originalMsg = (msg as { original_msg?: string }).original_msg;

        if (msg.stage === 'pending' && originalMsg === 'process_starts') {
          onProgress({
            stage: 'generating',
            message: `${stepLabel} in corso su GPU...`,
          });
        } else if (msg.stage === 'pending') {
          const pos = typeof msg.position === 'number' ? msg.position + 1 : null;
          const size = typeof msg.size === 'number' ? msg.size : null;
          const eta = typeof msg.eta === 'number' ? Math.max(1, Math.round(msg.eta)) : null;
          const queueText =
            pos !== null
              ? `In coda ZeroGPU (${pos}${size ? `/${size}` : ''})${eta ? ` — avvio stimato ~${eta}s` : ''}`
              : `${stepLabel}: in attesa di allocazione GPU...`;
          onProgress({
            stage: 'queue',
            message: queueText,
            queuePosition: pos,
            queueSize: size,
            etaSeconds: eta,
          });
        } else if (msg.stage === 'generating' || msg.stage === 'streaming') {
          let pct: number | null = null;
          let detail = `${stepLabel} in corso su GPU...`;
          const pData = Array.isArray(msg.progress_data) ? msg.progress_data[0] : msg.progress_data;
          if (pData) {
            if (typeof pData.progress === 'number') {
              pct = Math.round(pData.progress * 100);
            } else if (typeof pData.index === 'number' && typeof pData.length === 'number' && pData.length > 0) {
              pct = Math.round((pData.index / pData.length) * 100);
            }
            if (pData.desc) {
              detail = `${stepLabel}: ${pData.desc}${pct !== null ? ` (${pct}%)` : ''}`;
            } else if (pct !== null) {
              detail = `${stepLabel} in corso (${pct}%)...`;
            }
          }
          onProgress({
            stage: 'generating',
            message: detail,
            progressPercent: pct,
          });
        }
      }
    }

    if (!finalData) {
      throw new Error(`Nessun dato restituito dallo Space per ${endpoint}.`);
    }
    return finalData;
  };

  try {
    return await Promise.race([iterate(), timeoutPromise]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

interface ExtractedFileRef {
  url?: string;
  path?: string;
  origName?: string;
}

function find3DFileReference(data: unknown): ExtractedFileRef | null {
  const validExts = ['.glb', '.gltf', '.stl', '.obj', '.ply'];

  const visit = (node: unknown): ExtractedFileRef | null => {
    if (!node) return null;

    if (typeof node === 'string') {
      const lower = node.toLowerCase().split('?')[0];
      if (validExts.some((ext) => lower.endsWith(ext))) {
        if (node.startsWith('http://') || node.startsWith('https://')) {
          return { url: node, origName: node.split('/').pop() };
        }
        return { path: node, origName: node.split('/').pop() };
      }
      return null;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = visit(item);
        if (found) return found;
      }
      return null;
    }

    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      // Check direct Gradio FileData object: { url, path, orig_name }
      const url = typeof obj.url === 'string' ? obj.url : undefined;
      const path = typeof obj.path === 'string' ? obj.path : typeof obj.name === 'string' ? obj.name : undefined;
      const origName = typeof obj.orig_name === 'string' ? obj.orig_name : undefined;

      const candidateNames = [origName, path, url].filter(Boolean).map((s) => String(s).toLowerCase().split('?')[0]);
      if (candidateNames.some((c) => validExts.some((ext) => c.endsWith(ext)))) {
        return { url, path, origName: origName || path?.split('/').pop() };
      }

      // Recurse into nested fields (except video previews)
      for (const [key, val] of Object.entries(obj)) {
        if (key === 'video' || key === 'subtitles') continue;
        const found = visit(val);
        if (found) return found;
      }
    }

    return null;
  };

  return visit(data);
}

async function downloadGradioFile(
  ref: ExtractedFileRef,
  client: Client,
  hfToken?: string
): Promise<{ buffer: Buffer; fileName: string; format: 'glb' | 'stl' | 'obj' | 'ply' }> {
  const rootUrl = client.config?.root?.replace(/\/+$/, '') || '';
  const apiPrefix = client.config?.api_prefix ? client.config.api_prefix.replace(/\/+$/, '') : '';

  const candidateUrls: string[] = [];
  if (ref.url && (ref.url.startsWith('http://') || ref.url.startsWith('https://'))) {
    candidateUrls.push(ref.url);
  }
  if (ref.path && rootUrl) {
    if (apiPrefix) {
      candidateUrls.push(`${rootUrl}${apiPrefix}/file=${ref.path}`);
    }
    candidateUrls.push(`${rootUrl}/gradio_api/file=${ref.path}`);
    candidateUrls.push(`${rootUrl}/file=${ref.path}`);
  }

  if (candidateUrls.length === 0) {
    throw new Error('Impossibile determinare l\'URL del file 3D generato dallo Space.');
  }

  const headers: Record<string, string> = {};
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  let downloadedBuffer: Buffer | null = null;
  let lastStatus = 0;

  for (const url of candidateUrls) {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(60000),
    });
    lastStatus = res.status;
    if (res.ok) {
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > 80) {
        downloadedBuffer = Buffer.from(arrayBuf);
        break;
      }
    }
  }

  if (!downloadedBuffer) {
    throw new Error(`Download del modello 3D fallito dallo Space (HTTP ${lastStatus}).`);
  }

  const rawName = (ref.origName || ref.path || ref.url || 'model.glb').split('?')[0];
  const lower = rawName.toLowerCase();
  let format: 'glb' | 'stl' | 'obj' | 'ply' = 'glb';
  if (lower.endsWith('.stl')) format = 'stl';
  else if (lower.endsWith('.obj')) format = 'obj';
  else if (lower.endsWith('.ply')) format = 'ply';
  else if (downloadedBuffer.subarray(0, 4).toString('ascii') === 'glTF') format = 'glb';

  const cleanFileName = rawName.split('/').pop() || `generated.${format}`;
  return { buffer: downloadedBuffer, fileName: cleanFileName, format };
}

export async function generateOrganic3D(
  options: Generate3DOptions,
  onProgress: (info: ProgressNotification) => void
) {
  const hfToken = getCleanHfToken();
  const cleanId = options.spaceId.trim().replace(/^https?:\/\/huggingface\.co\/spaces\//i, '').replace(/\/+$/, '');

  onProgress({
    stage: 'connecting',
    message: `Verifica stato Space "${cleanId}" su Hugging Face...`,
  });

  const hub = await fetchSpaceHubMetadata(cleanId, hfToken);
  const unhealthyStages = ['RUNTIME_ERROR', 'CONFIG_ERROR', 'BUILD_ERROR', 'PAUSED', 'STOPPED'];
  if (unhealthyStages.includes(hub.stage)) {
    throw new Error(
      `Lo Space "${hub.id}" non è operativo (stato attuale: ${hub.stage}). Seleziona un altro Space attivo come "tencent/Hunyuan3D-2" o "trellis-community/TRELLIS".`
    );
  }

  onProgress({
    stage: 'connecting',
    message: `Connessione al client Gradio di "${hub.id}" (${hub.hardware || 'GPU'})...`,
  });

  let client: Client | null = null;
  try {
    client = await Client.connect(hub.id, {
      ...(hfToken ? { hf_token: hfToken } : {}),
      events: ['data', 'status'],
    });

    const apiInfo = (await client.view_api()) as {
      named_endpoints?: Record<string, GradioEndpointSchema>;
    };
    const namedEndpoints = apiInfo?.named_endpoints || {};
    const classification = classifyEndpoints(namedEndpoints, hub.id);

    if (classification.pipeline === 'unavailable' || !classification.primaryEndpoint) {
      throw new Error(
        `Lo Space "${hub.id}" non espone un endpoint Gradio Image-to-3D compatibile. Endpoint trovati: ${Object.keys(namedEndpoints).join(', ') || 'nessuno'}.`
      );
    }

    const imageBlobs = options.images.map(
      (img) => new Blob([new Uint8Array(img.buffer)], { type: img.mimeType || 'image/png' })
    );

    let resultData: unknown[] = [];
    let endpointUsed = classification.primaryEndpoint;

    // PIPELINE A: Hunyuan3D-2 / Hunyuan3D-2mv (/shape_generation)
    if (classification.pipeline === 'hunyuan3d') {
      const schema = namedEndpoints['/shape_generation'];
      const payload: Record<string, unknown> = {};
      for (const p of schema.parameters || []) {
        if (p.parameter_name) {
          payload[p.parameter_name] = p.parameter_default ?? null;
        }
      }

      const isMvSpace = hub.id.toLowerCase().includes('mv') || (options.images.length > 1 && classification.supportsMultiView);
      if (isMvSpace && options.images.length > 1 && 'mv_image_front' in payload) {
        payload.image = imageBlobs[0];
        payload.mv_image_front = imageBlobs[0];
        if (imageBlobs[1] && 'mv_image_back' in payload) payload.mv_image_back = imageBlobs[1];
        if (imageBlobs[2] && 'mv_image_left' in payload) payload.mv_image_left = imageBlobs[2];
        if (imageBlobs[3] && 'mv_image_right' in payload) payload.mv_image_right = imageBlobs[3];
      } else {
        payload.image = imageBlobs[0];
        if (hub.id.toLowerCase().includes('mv') && 'mv_image_front' in payload) {
          payload.mv_image_front = imageBlobs[0];
        }
      }

      if ('check_box_rembg' in payload) {
        payload.check_box_rembg = options.removeBackground;
      }
      if (options.steps && 'steps' in payload) {
        payload.steps = options.steps;
      }
      if ('octree_resolution' in payload && !payload.octree_resolution) {
        payload.octree_resolution = 256;
      }

      onProgress({
        stage: 'submitting',
        message: `Invio ${options.images.length > 1 ? `${Math.min(options.images.length, 4)} viste` : 'foto'} a ${hub.id} (/shape_generation)...`,
      });

      resultData = await runGradioJob(client, '/shape_generation', payload, 'Generazione mesh 3D', onProgress);
    }

    // PIPELINE B: TRELLIS (trellis-community/TRELLIS)
    else if (classification.pipeline === 'trellis') {
      if (namedEndpoints['/start_session']) {
        await runGradioJob(client, '/start_session', {}, 'Inizializzazione sessione', onProgress, 30000).catch(() => {});
      }

      let preprocessedSingle: unknown = imageBlobs[0];
      let preprocessedMulti: unknown = [];

      if (options.images.length > 1 && namedEndpoints['/preprocess_images']) {
        onProgress({ stage: 'preprocessing', message: 'Pre-processing e scontorno multi-immagine su TRELLIS...' });
        const galleryInput = imageBlobs.map((b) => ({ image: b }));
        const prepRes = await runGradioJob(
          client,
          '/preprocess_images',
          { images: galleryInput },
          'Scontorno multi-vista',
          onProgress,
          90000
        );
        if (prepRes[0]) preprocessedMulti = prepRes[0];
      } else if (namedEndpoints['/preprocess_image']) {
        onProgress({ stage: 'preprocessing', message: 'Pre-processing e scontorno soggetto su TRELLIS...' });
        const prepRes = await runGradioJob(
          client,
          '/preprocess_image',
          { image: imageBlobs[0] },
          'Pre-processing immagine',
          onProgress,
          90000
        );
        if (prepRes[0]) preprocessedSingle = prepRes[0];
      }

      const genSchema = namedEndpoints['/generate_and_extract_glb'];
      const payload: Record<string, unknown> = {};
      for (const p of genSchema.parameters || []) {
        if (p.parameter_name) payload[p.parameter_name] = p.parameter_default;
      }

      if (options.images.length > 1 && Array.isArray(preprocessedMulti) && preprocessedMulti.length > 0) {
        payload.multiimages = preprocessedMulti;
        payload.image = imageBlobs[0];
      } else {
        payload.image = preprocessedSingle;
      }

      if (options.steps) {
        const clampedSteps = Math.max(8, Math.min(50, options.steps));
        if ('ss_sampling_steps' in payload) payload.ss_sampling_steps = clampedSteps;
        if ('slat_sampling_steps' in payload) payload.slat_sampling_steps = clampedSteps;
      }

      resultData = await runGradioJob(
        client,
        '/generate_and_extract_glb',
        payload,
        'Generazione ed estrazione GLB',
        onProgress
      );
    }

    // PIPELINE C: TRELLIS.2 (microsoft/TRELLIS.2)
    else if (classification.pipeline === 'trellis2') {
      if (namedEndpoints['/start_session']) {
        await runGradioJob(client, '/start_session', {}, 'Inizializzazione sessione', onProgress, 30000).catch(() => {});
      }

      let processedImg: unknown = imageBlobs[0];
      if (namedEndpoints['/preprocess_image']) {
        const prepParams = namedEndpoints['/preprocess_image'].parameters || [];
        const paramKey = prepParams[0]?.parameter_name || 'input';
        onProgress({ stage: 'preprocessing', message: 'Pre-processing immagine su TRELLIS.2...' });
        const prepRes = await runGradioJob(
          client,
          '/preprocess_image',
          { [paramKey]: imageBlobs[0] },
          'Pre-processing immagine',
          onProgress,
          90000
        );
        if (prepRes[0]) processedImg = prepRes[0];
      }

      const genSchema = namedEndpoints['/image_to_3d'];
      const genPayload: Record<string, unknown> = {};
      for (const p of genSchema.parameters || []) {
        if (p.parameter_name) genPayload[p.parameter_name] = p.parameter_default;
      }
      genPayload.image = processedImg;

      await runGradioJob(client, '/image_to_3d', genPayload, 'Ricostruzione volume 3D (TRELLIS.2)', onProgress);

      const extSchema = namedEndpoints['/extract_glb'];
      const extPayload: Record<string, unknown> = {};
      for (const p of extSchema.parameters || []) {
        if (p.parameter_name) extPayload[p.parameter_name] = p.parameter_default;
      }
      if ('decimation_target' in extPayload) extPayload.decimation_target = 150000;
      if ('texture_size' in extPayload) extPayload.texture_size = 1024;

      resultData = await runGradioJob(client, '/extract_glb', extPayload, 'Estrazione mesh GLB', onProgress);
      endpointUsed = '/image_to_3d + /extract_glb';
    }

    // PIPELINE D: Generic Gradio Space Resolver
    else {
      const epName = classification.primaryEndpoint;
      const schema = namedEndpoints[epName];
      const payload: Record<string, unknown> = {};
      let imageAssigned = false;

      for (const p of schema.parameters || []) {
        const pname = p.parameter_name;
        if (!pname) continue;
        const comp = (p.component || '').toLowerCase();
        const lowerName = pname.toLowerCase();

        if (!imageAssigned && (comp.includes('image') || lowerName.includes('image'))) {
          payload[pname] = imageBlobs[0];
          imageAssigned = true;
        } else if (lowerName.includes('rembg') || lowerName.includes('remove_bg') || lowerName.includes('do_remove_background')) {
          payload[pname] = options.removeBackground;
        } else if (options.steps && (lowerName === 'steps' || lowerName === 'sample_steps')) {
          payload[pname] = options.steps;
        } else {
          payload[pname] = p.parameter_default ?? null;
        }
      }

      resultData = await runGradioJob(client, epName, payload, `Generazione 3D (${epName})`, onProgress);
    }

    const fileRef = find3DFileReference(resultData);
    if (!fileRef) {
      throw new Error(
        `La generazione su "${hub.id}" è terminata ma non è stato trovato alcun file mesh (.glb/.obj/.stl/.ply) nell'output.`
      );
    }

    onProgress({
      stage: 'downloading',
      message: 'Download della mesh 3D generata dallo Space...',
      progressPercent: 95,
    });

    const downloaded = await downloadGradioFile(fileRef, client, hfToken);

    return {
      ...downloaded,
      spaceUsed: hub.id,
      endpointUsed,
    };
  } catch (err) {
    throw new Error(formatGradioError(err, cleanId, Boolean(hfToken)));
  } finally {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
  }
}
