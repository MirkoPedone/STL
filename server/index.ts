import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {
  AGENT_MODEL_FALLBACK,
  AGENT_MODEL_PRIMARY,
  runCadAgentTurn,
} from './agentOrchestrator.ts';
import {
  createProject,
  deleteProject,
  getProjectDir,
  getVersionDir,
  listProjects,
  loadProject,
  saveProject,
  saveReferenceModelInspection,
  saveUploadedReferenceImages,
  saveUploadedReferenceModels,
  type FilamentChoice,
} from './projectStore.ts';
import {
  checkPythonKernelHealth,
  executeAgentTool,
  inspectReference3dFile,
  type AgentRunContext,
} from './toolRegistry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.V2_PORT || 3002);

app.use(cors());
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 6,
  },
});

// 1. Health & capabilities status
app.get('/api/status', (_req, res) => {
  const rawGemini = process.env.GEMINI_API_KEY?.trim();
  const hasGeminiKey = Boolean(rawGemini && rawGemini !== 'inserisci_qui_la_tua_gemini_api_key');
  const pythonKernel = checkPythonKernelHealth();

  res.json({
    version: '2.0.0',
    hasGeminiKey,
    agentModel: AGENT_MODEL_PRIMARY,
    fallbackModel: AGENT_MODEL_FALLBACK,
    pythonKernelReady: pythonKernel.ready,
  });
});

// 2. List saved projects
app.get('/api/projects', (_req, res) => {
  res.json({ projects: listProjects() });
});

// 3. Get full project detail
app.get('/api/projects/:id', (req, res) => {
  const rec = loadProject(req.params.id);
  if (!rec) {
    res.status(404).json({ error: 'Progetto non trovato.' });
    return;
  }
  res.json(rec);
});

const VALID_FILAMENTS = new Set<FilamentChoice>([
  'auto',
  'PLA',
  'PETG',
  'ABS',
  'ASA',
  'TPU',
  'PETG-CF',
]);

function normalizeFilament(raw: unknown): FilamentChoice | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim() as FilamentChoice;
  return VALID_FILAMENTS.has(trimmed) ? trimmed : undefined;
}

// 3b. Update project title, target bed dimensions, or filament
app.patch('/api/projects/:id', (req, res) => {
  const rec = loadProject(req.params.id);
  if (!rec) {
    res.status(404).json({ error: 'Progetto non trovato.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    rec.title = req.body.title.trim().slice(0, 90);
  }
  if (
    req.body?.bedMm &&
    Number.isFinite(Number(req.body.bedMm.x)) &&
    Number.isFinite(Number(req.body.bedMm.y))
  ) {
    rec.bedMm = {
      x: Math.max(80, Math.min(1000, Number(req.body.bedMm.x))),
      y: Math.max(80, Math.min(1000, Number(req.body.bedMm.y))),
    };
  }
  const nextFil = normalizeFilament(req.body?.filament);
  if (nextFil) {
    rec.filament = nextFil;
  }
  saveProject(rec);
  res.json(rec);
});

// 4. Delete project
app.delete('/api/projects/:id', (req, res) => {
  const ok = deleteProject(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Progetto non trovato.' });
    return;
  }
  res.json({ ok: true });
});

// 5. Serve compiled STL, STEP, JSON, and 4-view PNG artifacts safely
app.get('/api/projects/:id/v:version/:fileName', (req, res) => {
  const versionNum = Number(req.params.version);
  if (!Number.isInteger(versionNum) || versionNum < 1) {
    res.status(400).json({ error: 'Versione non valida.' });
    return;
  }
  const safeFile = path.basename(req.params.fileName);
  const versionDir = path.resolve(getVersionDir(req.params.id, versionNum));
  const fullPath = path.resolve(versionDir, safeFile);
  if (!fullPath.startsWith(versionDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File non trovato.' });
    return;
  }

  const ext = path.extname(safeFile).toLowerCase();
  if (ext === '.png') {
    res.setHeader('Content-Type', 'image/png');
  } else if (ext === '.stl') {
    res.setHeader('Content-Type', 'model/stl');
    res.setHeader('Content-Disposition', `inline; filename="${safeFile}"`);
  } else if (ext === '.step' || ext === '.stp') {
    res.setHeader('Content-Type', 'application/step');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
  } else if (ext === '.py') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
  }

  res.sendFile(fullPath);
});

// 5b. Serve uploaded project reference images safely (for persistent chat thumbnails on refresh)
app.get('/api/projects/:id/refs/:fileName', (req, res) => {
  const safeFile = path.basename(req.params.fileName);
  const refsDir = path.resolve(getProjectDir(req.params.id), 'refs');
  const fullPath = path.resolve(refsDir, safeFile);
  if (!fullPath.startsWith(refsDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Immagine non trovata.' });
    return;
  }
  const ext = path.extname(safeFile).toLowerCase();
  res.setHeader(
    'Content-Type',
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  );
  res.sendFile(fullPath);
});

interface ActiveRunJob {
  projectId: string;
  abortCtrl: AbortController;
  events: unknown[];
  subscribers: Set<express.Response>;
  finished: boolean;
}

const activeRuns = new Map<string, ActiveRunJob>();

function broadcastJobEvent(job: ActiveRunJob, ev: unknown): void {
  job.events.push(ev);
  const line = JSON.stringify(ev) + '\n';
  for (const sub of Array.from(job.subscribers)) {
    if (!sub.writableEnded) {
      try {
        sub.write(line);
      } catch {
        job.subscribers.delete(sub);
      }
    } else {
      job.subscribers.delete(sub);
    }
  }
}

function finalizeJob(job: ActiveRunJob): void {
  job.finished = true;
  for (const sub of Array.from(job.subscribers)) {
    if (!sub.writableEnded) {
      try {
        sub.end();
      } catch {
        // ignore
      }
    }
  }
  job.subscribers.clear();
  setTimeout(() => {
    if (activeRuns.get(job.projectId) === job) {
      activeRuns.delete(job.projectId);
    }
  }, 15_000);
}

// 6a. Re-attach to an in-flight background agent run after a browser refresh (F5)
app.get('/api/agent/stream/:projectId', (req, res) => {
  const pid = String(req.params.projectId || '').trim();
  const job = activeRuns.get(pid);
  if (!job || job.finished) {
    res.status(204).end();
    return;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Replay buffered events so the refreshed UI immediately shows current step & progress
  for (const ev of job.events) {
    if (!res.writableEnded) {
      res.write(JSON.stringify(ev) + '\n');
    }
  }

  job.subscribers.add(res);
  res.on('close', () => {
    job.subscribers.delete(res);
  });
});

// 6b. Explicitly abort a running agent job (triggered only by the user's "Ferma" button)
app.post('/api/agent/abort/:projectId', (req, res) => {
  const pid = String(req.params.projectId || '').trim();
  const job = activeRuns.get(pid);
  if (!job || job.finished) {
    res.json({ ok: true, aborted: false });
    return;
  }
  job.abortCtrl.abort();
  broadcastJobEvent(job, { type: 'error', message: 'Operazione interrotta dall’utente.' });
  finalizeJob(job);
  res.json({ ok: true, aborted: true });
});

// 6. Run Agentic CAD Turn with NDJSON live event streaming (survives page refresh!)
app.post('/api/agent/run', upload.array('photos', 6), async (req, res) => {
  const message = String(req.body?.message || '').trim();
  const projectId = req.body?.projectId ? String(req.body.projectId).trim() : '';
  const bedX = Math.max(80, Math.min(1000, Number(req.body?.bedX) || 256));
  const bedY = Math.max(80, Math.min(1000, Number(req.body?.bedY) || 256));
  const filament = normalizeFilament(req.body?.filament);
  const maxSteps = Math.max(4, Math.min(10, Number(req.body?.maxSteps) || 8));
  const rawBaseVer = req.body?.baseVersion ? Number(req.body.baseVersion) : undefined;
  const baseVersion =
    rawBaseVer && Number.isInteger(rawBaseVer) && rawBaseVer > 0 ? rawBaseVer : undefined;

  const multerFiles = (req.files as Express.Multer.File[]) || [];
  const is3dRefFile = (f: Express.Multer.File) => /\.(3mf|stl)$/i.test(f.originalname || '');
  const uploadedModels = multerFiles
    .filter(is3dRefFile)
    .map((f) => ({ buffer: f.buffer, originalName: f.originalname || 'reference.3mf' }));
  const uploadedImages = multerFiles
    .filter((f) => !is3dRefFile(f))
    .map((f) => ({
      buffer: f.buffer,
      originalName: f.originalname || 'reference.jpg',
      mimeType: f.mimetype || 'image/jpeg',
    }));

  if (!message && uploadedImages.length === 0 && uploadedModels.length === 0) {
    res.status(400).json({ error: 'Scrivi una specifica tecnica oppure carica almeno una foto o file .3mf/.stl.' });
    return;
  }

  let project = projectId ? loadProject(projectId) : null;
  if (!project) {
    const titleGuess = message.split('\n')[0].slice(0, 52) || 'Nuovo progetto CAD';
    project = createProject(titleGuess, { x: bedX, y: bedY });
    if (filament) project.filament = filament;
  } else {
    project.bedMm = { x: bedX, y: bedY };
    if (filament) project.filament = filament;
  }

  let savedImageUrls: string[] = [];
  if (uploadedImages.length > 0) {
    const savedRefs = saveUploadedReferenceImages(project.id, uploadedImages);
    savedImageUrls = savedRefs.map((r) => r.url);
  }
  if (uploadedModels.length > 0) {
    const savedModels = saveUploadedReferenceModels(project.id, uploadedModels);
    for (const sm of savedModels) {
      const meta = await inspectReference3dFile(sm.filePath);
      if (meta) saveReferenceModelInspection(sm.filePath, meta);
    }
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const existingJob = activeRuns.get(project.id);
  if (existingJob && !existingJob.finished) {
    existingJob.abortCtrl.abort();
    finalizeJob(existingJob);
  }

  const job: ActiveRunJob = {
    projectId: project.id,
    abortCtrl: new AbortController(),
    events: [],
    subscribers: new Set([res]),
    finished: false,
  };
  activeRuns.set(project.id, job);

  // Page refresh closes the HTTP socket — detach subscriber ONLY, do NOT abort the background run!
  res.on('close', () => {
    job.subscribers.delete(res);
  });

  // Immediately emit projectId so even a brand-new project persists its ID before F5
  broadcastJobEvent(job, {
    type: 'status',
    projectId: project.id,
    message: 'Agente CAD avviato...',
  });

  const geminiKeyOverride = req.header('x-gemini-api-key') || undefined;
  void (async () => {
    try {
      await runCadAgentTurn({
        project,
        userMessage: message || 'Analizza le immagini allegate e modella il pezzo CAD in scala reale.',
        newImages: uploadedImages,
        newImageUrls: savedImageUrls,
        newModelNames: uploadedModels.map((m) => m.originalName),
        baseVersion,
        apiKeyOverride: geminiKeyOverride,
        maxSteps,
        signal: job.abortCtrl.signal,
        onEvent: (ev) => broadcastJobEvent(job, ev),
      });
    } catch (err) {
      if (!job.abortCtrl.signal.aborted) {
        const errMsg =
          err instanceof Error ? err.message : 'Errore durante l’esecuzione dell’agente CAD.';
        broadcastJobEvent(job, { type: 'error', message: errMsg });
      }
    } finally {
      finalizeJob(job);
    }
  })();
});

// 7. Manual build123d code recompile (edit parameters directly and re-export STL + STEP + 4-view render!)
app.post('/api/projects/:id/recompile', async (req, res) => {
  try {
    const project = loadProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Progetto non trovato.' });
      return;
    }
    const code = String(req.body?.code || '').trim();
    const rawBaseVer = req.body?.baseVersion ? Number(req.body.baseVersion) : undefined;
    if (!code) {
      res.status(400).json({ error: 'Codice build123d mancante.' });
      return;
    }

    const highestExisting = project.versions.reduce(
      (mx, v) => Math.max(mx, v.version),
      project.currentVersion
    );
    const nextVersion = highestExisting + 1;
    const ctx: AgentRunContext = {
      projectId: project.id,
      version: nextVersion,
      bedMm: project.bedMm,
      latestParts: [],
      hasCompiled: false,
      hasInspected: false,
      hasRendered: false,
      renderCounter: 0,
    };

    const comp = await executeAgentTool('compile_build123d', { code }, ctx);
    if (!comp.ok) {
      res.status(400).json({ error: String(comp.responsePayload.error || comp.summary), details: comp.responsePayload });
      return;
    }

    await executeAgentTool('inspect_printability_and_fit', {}, ctx);
    await executeAgentTool('render_inspection_sheet', {}, ctx);

    project.currentVersion = nextVersion;
    project.versions.push({
      version: nextVersion,
      parentVersion:
        rawBaseVer && Number.isInteger(rawBaseVer) && rawBaseVer > 0
          ? rawBaseVer
          : project.versions[project.versions.length - 1]?.version,
      note: 'Modifica manuale codice Python build123d',
      createdAt: Date.now(),
      code: ctx.latestCode || code,
      parts: ctx.latestParts,
      combinedStlUrl: ctx.latestCombinedStlUrl,
      combinedStepUrl: ctx.latestCombinedStepUrl,
      inspection: ctx.latestInspection ?? null,
      renderUrl: ctx.latestRenderUrl,
    });
    saveProject(project);

    res.json({ ok: true, project });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Errore ricompilazione manuale.' });
  }
});

// Serve static build in production
if (process.env.NODE_ENV === 'production') {
  const distPath = path.resolve(__dirname, '../dist');
  app.use(express.static(distPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`[FormaLab CAD API] Attivo su http://localhost:${PORT}`);
});
