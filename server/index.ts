import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { analyzePhotosFor3D, generateOrRefineCad, GEMINI_MODEL, type UploadedImageBuffer } from './geminiService.ts';
import { generateOrganic3D, inspectHfSpace } from './hfService.ts';

interface CachedMeshFile {
  buffer: Buffer;
  fileName: string;
  format: string;
  createdAt: number;
}

const generatedMeshCache = new Map<string, CachedMeshFile>();

function storeGeneratedMesh(buffer: Buffer, fileName: string, format: string): string {
  const now = Date.now();
  // Evict entries older than 10 minutes or keep max 6 cached meshes
  for (const [key, entry] of generatedMeshCache.entries()) {
    if (now - entry.createdAt > 10 * 60 * 1000) {
      generatedMeshCache.delete(key);
    }
  }
  while (generatedMeshCache.size >= 6) {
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

// 5. Technical / Parametric CAD generation & iterative refinement with Gemini
app.post('/api/gemini/cad', upload.array('photos', 4), async (req, res) => {
  try {
    const files = filesToUploadedBuffers(req.files as Express.Multer.File[]);
    const description = String(req.body?.description || '').trim();
    const currentCode = req.body?.currentCode ? String(req.body.currentCode) : undefined;
    const refinementPrompt = req.body?.refinementPrompt ? String(req.body.refinementPrompt).trim() : undefined;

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

    if (!currentCode && files.length === 0) {
      res.status(400).json({ error: 'Carica almeno 1 foto del pezzo tecnico da modellare.' });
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
      apiKeyOverride: geminiKeyOverride,
    });

    res.json(cadResult);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore durante la generazione CAD con Gemini.';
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
