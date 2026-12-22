import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {
  analyzePhotosFor3D,
  compileJscadMultiPartServerSide,
  generateMissingViewsWithGemini,
  generateOrRefineCad,
  optimizePrintSettingsWithGemini,
  visualCheckAndRefineCad,
  GEMINI_CAD_MODEL,
  GEMINI_MODEL,
  type CadQualityMode,
  type UploadedImageBuffer,
  type ViewAngleRole,
} from './geminiService.ts';
import { generateOrganic3D, inspectHfSpace } from './hfService.ts';

interface CachedMeshFile {
  buffer: Buffer;
  fileName: string;
  format: string;
  createdAt: number;
}

const generatedMeshCache = new Map<string, CachedMeshFile>();

interface AsyncOrganicJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'error';
  stage: string;
  message: string;
  progressPercent: number | null;
  downloadUrl?: string;
  fileName?: string;
  format?: string;
  fileSizeBytes?: number;
  spaceUsed?: string;
  error?: string;
  createdAt: number;
}

const organicJobs = new Map<string, AsyncOrganicJob>();

function cleanupOldJobs() {
  const now = Date.now();
  for (const [id, job] of organicJobs.entries()) {
    if (now - job.createdAt > 30 * 60 * 1000) {
      organicJobs.delete(id);
    }
  }
}

function storeGeneratedMesh(buffer: Buffer, fileName: string, format: string): string {
  const now = Date.now();
  // Evict entries older than 10 minutes or keep max 6 cached meshes
  for (const [key, entry] of generatedMeshCache.entries()) {
    if (now - entry.createdAt > 10 * 60 * 1000) {
      generatedMeshCache.delete(key);
    }
  }
  while (generatedMeshCache.size >= 16) {
    const oldestKey = generatedMeshCache.keys().next().value;
    if (oldestKey) generatedMeshCache.delete(oldestKey);
    else break;
  }
  const id = crypto.randomUUID();
  generatedMeshCache.set(id, { buffer, fileName, format, createdAt: now });
  return id;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB per file
    files: 8,
  },
});

function filesToUploadedBuffers(files: Express.Multer.File[] | undefined): UploadedImageBuffer[] {
  if (!files || files.length === 0) return [];
  return files.map((f) => ({
    buffer: f.buffer,
    mimeType: f.mimetype || 'image/jpeg',
    originalName: f.originalname || 'photo.jpg',
  }));
}

// 1. Health & API keys configuration status (never exposes keys)
app.get('/api/status', (_req, res) => {
  const rawGemini = process.env.GEMINI_API_KEY?.trim();
  const hasGeminiKey = Boolean(rawGemini && rawGemini !== 'inserisci_qui_la_tua_gemini_api_key');
  const hasHfToken = Boolean(process.env.HF_TOKEN?.trim()?.startsWith('hf_'));

  res.json({
    hasGeminiKey,
    hasHfToken,
    geminiModel: GEMINI_MODEL,
    geminiCadModel: GEMINI_CAD_MODEL,
  });
});

// 2. Gemini Pre-check for Organic Image-to-3D photos
app.post('/api/gemini/precheck', upload.array('photos', 8), async (req, res) => {
  try {
    const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
    if (files.length === 0) {
      res.status(400).json({ error: 'Carica almeno una foto da analizzare.' });
      return;
    }

    const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
    const analysis = await analyzePhotosFor3D(files, geminiKeyOverride);
    res.json(analysis);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore sconosciuto durante il pre-check Gemini.';
    res.status(500).json({ error: msg });
  }
});

// 2b. Gemini Multi-View Angle Generation from 1+ reference photo(s)
app.post('/api/gemini/generate-views', upload.array('photos', 4), async (req, res) => {
  try {
    const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
    if (files.length === 0) {
      res.status(400).json({ error: 'Carica almeno 1 foto di riferimento per generare le altre angolazioni.' });
      return;
    }

    let targetAngles: ViewAngleRole[] = ['back', 'left', 'right'];
    if (req.body?.targetAngles) {
      try {
        const parsed = JSON.parse(String(req.body.targetAngles));
        if (Array.isArray(parsed) && parsed.length > 0) {
          targetAngles = parsed.filter(
            (a): a is ViewAngleRole => a === 'back' || a === 'left' || a === 'right'
          );
        }
      } catch {
        // fallback to default
      }
    }

    const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
    const result = await generateMissingViewsWithGemini({
      images: files,
      targetAngles,
      apiKeyOverride: geminiKeyOverride,
    });
    res.json(result);
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Errore sconosciuto durante la generazione delle angolazioni con Gemini.';
    res.status(500).json({ error: msg });
  }
});

// 3. Inspect Hugging Face Space Gradio API signature & runtime status
app.post('/api/hf/inspect-space', async (req, res) => {
  try {
    const spaceId = String(req.body?.spaceId || '').trim();
    if (!spaceId) {
      res.status(400).json({ error: 'Inserisci un ID Space Hugging Face valido (es. tencent/Hunyuan3D-2).' });
      return;
    }
    const hfTokenOverride = req.header('x-hf-token') || undefined;
    const inspection = await inspectHfSpace(spaceId, hfTokenOverride);
    res.json(inspection);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Impossibile verificare lo Space Hugging Face.';
    res.status(500).json({ error: msg });
  }
});

// 4. Organic Image-to-3D generation via Hugging Face Gradio Space (NDJSON streaming progress)
app.post('/api/hf/generate-3d', upload.array('photos', 8), async (req, res) => {
  const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
  const spaceId = String(req.body?.spaceId || 'tencent/Hunyuan3D-2').trim();
  const removeBackground = req.body?.removeBackground !== 'false';
  const steps = req.body?.steps ? Number(req.body.steps) : undefined;

  if (files.length === 0) {
    res.status(400).json({ error: 'Carica almeno una foto per generare il modello 3D.' });
    return;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (payload: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(JSON.stringify(payload) + '\n');
    }
  };

  try {
    const hfTokenOverride = req.header('x-hf-token') || undefined;
    const generated = await generateOrganic3D(
      {
        spaceId,
        images: files,
        removeBackground,
        steps,
        hfTokenOverride,
      },
      (progress) => {
        sendEvent({
          type: 'progress',
          ...progress,
        });
      }
    );

    const meshId = storeGeneratedMesh(generated.buffer, generated.fileName, generated.format);

    sendEvent({
      type: 'result',
      downloadUrl: `/api/hf/file/${meshId}`,
      fileSizeBytes: generated.buffer.byteLength,
      fileName: generated.fileName,
      format: generated.format,
      spaceUsed: generated.spaceUsed,
      endpointUsed: generated.endpointUsed,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore durante la generazione 3D.';
    sendEvent({
      type: 'error',
      message: msg,
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// 4b. Direct binary download for generated 3D meshes (avoids multi-MB base64 JSON overhead)
app.get('/api/hf/file/:id', (req, res) => {
  const entry = generatedMeshCache.get(req.params.id);
  if (!entry) {
    res.status(404).json({ error: 'Modello scaduto o non trovato in cache.' });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${entry.fileName}"`);
  res.send(entry.buffer);
});

// 4c. Mobile-resilient Async Organic 3D Job API (survives screen lock / app switch!)
app.post('/api/mobile/jobs/organic', upload.array('photos', 8), (req, res) => {
  cleanupOldJobs();
  const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
  const spaceId = String(req.body?.spaceId || 'tencent/Hunyuan3D-2').trim();
  const removeBackground = req.body?.removeBackground !== 'false';
  const steps = req.body?.steps ? Number(req.body.steps) : undefined;
  const hfTokenOverride = req.header('x-hf-token') || undefined;

  if (files.length === 0) {
    res.status(400).json({ error: 'Carica almeno una foto per avviare la ricostruzione 3D.' });
    return;
  }

  const jobId = crypto.randomUUID();
  const job: AsyncOrganicJob = {
    id: jobId,
    status: 'queued',
    stage: 'queued',
    message: `Avvio generazione su ${spaceId}...`,
    progressPercent: 5,
    createdAt: Date.now(),
  };
  organicJobs.set(jobId, job);

  // Fire-and-forget background task so mobile clients can poll cleanly
  void (async () => {
    job.status = 'running';
    try {
      const generated = await generateOrganic3D(
        { spaceId, images: files, removeBackground, steps, hfTokenOverride },
        (progress) => {
          job.stage = progress.stage || 'running';
          if (progress.message) job.message = progress.message;
          if (typeof progress.progressPercent === 'number') {
            job.progressPercent = progress.progressPercent;
          }
        }
      );
      const meshId = storeGeneratedMesh(generated.buffer, generated.fileName, generated.format);
      job.status = 'completed';
      job.stage = 'done';
      job.message = 'Modello 3D pronto!';
      job.progressPercent = 100;
      job.downloadUrl = `/api/hf/file/${meshId}`;
      job.fileName = generated.fileName;
      job.format = generated.format;
      job.fileSizeBytes = generated.buffer.byteLength;
      job.spaceUsed = generated.spaceUsed;
    } catch (err) {
      job.status = 'error';
      job.stage = 'error';
      job.error = err instanceof Error ? err.message : 'Errore durante la generazione 3D.';
      job.message = job.error;
    }
  })();

  res.status(202).json({ jobId, status: job.status });
});

app.get('/api/mobile/jobs/:id', (req, res) => {
  const job = organicJobs.get(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Job non trovato o scaduto.' });
    return;
  }
  res.json(job);
});

// 5. Technical / Parametric CAD generation & iterative refinement with Gemini
app.post('/api/gemini/cad', upload.array('photos', 4), async (req, res) => {
  try {
    const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
    const description = String(req.body?.description || '').trim();
    const currentCode = req.body?.currentCode ? String(req.body.currentCode) : undefined;
    const refinementPrompt = req.body?.refinementPrompt ? String(req.body.refinementPrompt).trim() : undefined;
    const rawQuality = String(req.body?.qualityMode || 'precision').trim();
    const qualityMode: CadQualityMode = rawQuality === 'fast' ? 'fast' : 'precision';

    let measurements: Array<{ label: string; valueMm: number }> = [];
    if (req.body?.measurements) {
      const parsed = JSON.parse(String(req.body.measurements));
      if (Array.isArray(parsed)) {
        measurements = parsed
          .map((m) => ({
            label: String(m.label || '').trim(),
            valueMm: Number(String(m.valueMm).replace(',', '.')),
          }))
          .filter((m) => m.label && Number.isFinite(m.valueMm) && m.valueMm > 0);
      }
    }

    let history: Array<{ role: 'user' | 'assistant'; message: string }> = [];
    if (req.body?.history) {
      const parsed = JSON.parse(String(req.body.history));
      if (Array.isArray(parsed)) {
        history = parsed.slice(-8);
      }
    }

    if (!currentCode && files.length === 0 && !description) {
      res.status(400).json({
        error: 'Inserisci una descrizione tecnica quotata oppure carica almeno una foto/disegno.',
      });
      return;
    }

    const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
    const cadResult = await generateOrRefineCad({
      images: files,
      description,
      measurements,
      history,
      currentCode,
      refinementPrompt,
      qualityMode,
      apiKeyOverride: geminiKeyOverride,
    });

    // Compile binary STL(s) server-side (combined + individual parts for multi-part assemblies)
    let stlDownloadUrl: string | undefined;
    let stlFileName: string | undefined;
    let stlStats:
      | {
          triangles: number;
          widthMm: number;
          depthMm: number;
          heightMm: number;
          volumeCm3: number;
        }
      | undefined;
    let stlParts:
      | Array<{
          name: string;
          stlDownloadUrl: string;
          stlFileName: string;
          stlStats: {
            triangles: number;
            widthMm: number;
            depthMm: number;
            heightMm: number;
            volumeCm3: number;
          };
        }>
      | undefined;

    try {
      const compiled = compileJscadMultiPartServerSide(cadResult.code);
      const baseSlug =
        (files[0]?.originalName || 'pezzo_cad')
          .replace(/\.[^.]+$/, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '_') || 'pezzo_cad';
      stlFileName = `${baseSlug}_cad.stl`;
      const meshId = storeGeneratedMesh(compiled.combined.buffer, stlFileName, 'stl');
      stlDownloadUrl = `/api/hf/file/${meshId}`;
      stlStats = {
        triangles: compiled.combined.triangles,
        widthMm: compiled.combined.widthMm,
        depthMm: compiled.combined.depthMm,
        heightMm: compiled.combined.heightMm,
        volumeCm3: compiled.combined.volumeCm3,
      };
      stlParts = compiled.parts.map((part) => {
        const partSlug = part.name.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'parte';
        const partFile = `${partSlug}.stl`;
        const partId = storeGeneratedMesh(part.buffer, partFile, 'stl');
        return {
          name: part.name,
          stlDownloadUrl: `/api/hf/file/${partId}`,
          stlFileName: partFile,
          stlStats: {
            triangles: part.triangles,
            widthMm: part.widthMm,
            depthMm: part.depthMm,
            heightMm: part.heightMm,
            volumeCm3: part.volumeCm3,
          },
        };
      });
    } catch {
      // Keep web client compatibility even if binary STL helper fails
    }

    res.json({
      ...cadResult,
      stlDownloadUrl,
      stlFileName,
      stlStats,
      stlParts,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore durante la generazione CAD con Gemini.';
    res.status(500).json({ error: msg });
  }
});

// 5b. Visual Self-Check & Auto-Repair of rendered 3D CAD model with Gemini Vision
app.post('/api/gemini/cad-visual-check', upload.array('photos', 4), async (req, res) => {
  try {
    const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
    const snapshotBase64 = String(req.body?.snapshotBase64 || '').trim();
    const description = String(req.body?.description || '').trim();
    const currentCode = String(req.body?.currentCode || '').trim();
    const rawQuality = String(req.body?.qualityMode || 'precision').trim();
    const qualityMode: CadQualityMode = rawQuality === 'fast' ? 'fast' : 'precision';

    if (!snapshotBase64 || !currentCode) {
      res.status(400).json({ error: 'Screenshot 3D o codice CAD mancante per la verifica visiva.' });
      return;
    }

    let measurements: Array<{ label: string; valueMm: number }> = [];
    if (req.body?.measurements) {
      const parsed = JSON.parse(String(req.body.measurements));
      if (Array.isArray(parsed)) {
        measurements = parsed
          .map((m) => ({
            label: String(m.label || '').trim(),
            valueMm: Number(String(m.valueMm).replace(',', '.')),
          }))
          .filter((m) => m.label && Number.isFinite(m.valueMm) && m.valueMm > 0);
      }
    }

    const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
    const result = await visualCheckAndRefineCad({
      snapshotBase64,
      images: files,
      description,
      measurements,
      currentCode,
      qualityMode,
      apiKeyOverride: geminiKeyOverride,
    });

    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore durante la verifica visiva 3D con Gemini.';
    res.status(500).json({ error: msg });
  }
});

// 6. Gemini 3D Print Settings Optimizer for Bambu Studio .3MF
app.post('/api/gemini/optimize-print', async (req, res) => {
  try {
    const body = req.body ?? {};
    const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
    const result = await optimizePrintSettingsWithGemini({
      useCase: String(body.useCase || ''),
      printerName: String(body.printerName || 'Bambu Lab A1 mini'),
      printerEnclosed: Boolean(body.printerEnclosed),
      maxBedTempC: Number(body.maxBedTempC) || 80,
      nozzleMm: Number(body.nozzleMm) || 0.4,
      nozzleMaterial: String(body.nozzleMaterial || 'stainless_steel'),
      buildPlate: String(body.buildPlate || 'Textured PEI Plate'),
      amsSystem: String(body.amsSystem || 'ams_lite'),
      availableFilaments: Array.isArray(body.availableFilaments) ? body.availableFilaments : [],
      currentSlotFilaments: Array.isArray(body.currentSlotFilaments) ? body.currentSlotFilaments : [],
      geometryStats: body.geometryStats ?? null,
      snapshotBase64: typeof body.snapshotBase64 === 'string' ? body.snapshotBase64 : undefined,
      apiKeyOverride: geminiKeyOverride,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore durante l’ottimizzazione stampa con Gemini.';
    res.status(500).json({ error: msg });
  }
});

// Serve static frontend in production
if (process.env.NODE_ENV === 'production') {
  const distPath = path.resolve(__dirname, '../dist');
  app.use(express.static(distPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`[STL Workbench API] Server attivo su http://localhost:${PORT}`);
});
