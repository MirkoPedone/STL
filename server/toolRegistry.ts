import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Type, type FunctionDeclaration } from '@google/genai';
import {
  V2_ROOT,
  buildFileUrl,
  getVersionDir,
  loadProjectReferenceImages,
  type CadParameterItem,
  type CompiledPartMeta,
  type FilamentMaterial,
  type InspectionReport,
  type PrintProfileRecommendation,
} from './projectStore.ts';

const execFileAsync = promisify(execFile);

export const PYTHON_BIN = path.join(V2_ROOT, '.venv', 'bin', 'python');
const KERNEL_DIR = path.join(V2_ROOT, 'kernel');

export function checkPythonKernelHealth(): { ready: boolean; pythonPath: string } {
  return {
    ready: fs.existsSync(PYTHON_BIN),
    pythonPath: PYTHON_BIN,
  };
}

export async function inspectReference3dFile(
  filePath: string
): Promise<Record<string, unknown> | null> {
  const res = await runPythonTool('inspect_3mf_ref.py', ['--file', filePath], 15_000);
  return res.ok ? res.data : null;
}

async function runPythonTool(
  scriptName: string,
  args: string[],
  timeoutMs = 45_000
): Promise<{ ok: boolean; data: Record<string, unknown>; rawStderr: string }> {
  if (!fs.existsSync(PYTHON_BIN)) {
    return {
      ok: false,
      data: { ok: false, error: `Ambiente Python CAD non trovato in ${PYTHON_BIN}` },
      rawStderr: '',
    };
  }
  const scriptPath = path.join(KERNEL_DIR, scriptName);
  try {
    const { stdout, stderr } = await execFileAsync(PYTHON_BIN, [scriptPath, ...args], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        MPLBACKEND: 'Agg',
      },
    });
    const trimmed = stdout.trim();
    const lastLine = trimmed.split('\n').pop() || '{}';
    const parsed = JSON.parse(lastLine) as Record<string, unknown>;
    return { ok: Boolean(parsed.ok ?? true), data: parsed, rawStderr: stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const outText = (e.stdout || '').trim();
    if (outText) {
      try {
        const lastLine = outText.split('\n').pop() || '{}';
        const parsed = JSON.parse(lastLine) as Record<string, unknown>;
        return { ok: false, data: parsed, rawStderr: (e.stderr || '').trim() };
      } catch {
        // fall through
      }
    }
    return {
      ok: false,
      data: {
        ok: false,
        error: e.message || 'Errore sconosciuto nell’esecuzione del kernel Python CAD.',
        stderr: (e.stderr || '').slice(-1200),
      },
      rawStderr: (e.stderr || '').trim(),
    };
  }
}

export const AGENT_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'ask_user_clarification',
    description:
      'Chiede un chiarimento rapido all’utente e mette in pausa l’esecuzione. Usalo SOLO quando c’è un conflitto reale o un’ambiguità bloccante (es. due specifiche/varianti diverse incollate insieme, oppure misure critiche di accoppiamento mancanti e non deducibili dalle immagini).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: {
          type: Type.STRING,
          description: 'Domanda chiara e concisa in italiano rivolta all’utente.',
        },
        reason: {
          type: Type.STRING,
          description: 'Spiegazione breve del conflitto o dato mancante rilevato.',
        },
        options: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2–4 opzioni rapide cliccabili per rispondere con un click.',
        },
      },
      required: ['question', 'reason'],
    },
  },
  {
    name: 'lookup_standard_engineering',
    description:
      'Consulta la libreria tecnica locale per quote standard ISO/FDM: fori passanti/filettati/inserti termici M2–M8, cuscinetti 608/625/6000, giochi FDM (press/snug/sliding/loose), e dimensioni piatti Bambu Lab.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Parola chiave es. "M4", "608", "fdm_clearances", "bambu_build_plates" o vuoto per tutto.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'trace_image_to_3d',
    description:
      'Vettorializza fedelmente un’immagine 2D allegata dall’utente (silhouette, logo, sagoma, stencil, icona, disegno ad alto contrasto) tramite tracciamento vettoriale (potrace + Shapely + build123d) e la estrude in un solido 3D watertight (.STL + .STEP) pronto per la stampa FDM. USALO SEMPRE al posto di compile_build123d quando l’utente chiede di trasformare un’immagine/sagoma/logo in un modello 3D piatto o in rilievo!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        image_index: {
          type: Type.INTEGER,
          description:
            'Indice 1-based dell’immagine di riferimento allegata da tracciare per il fronte (es. 1 per Foto 1, 2 per Foto 2). Se omesso, usa l’immagine più recente.',
        },
        back_image_index: {
          type: Type.INTEGER,
          description:
            'Opzionale: indice 1-based della seconda immagine per il RETRO (segnalibri, targhette o medaglie fronte/retro, es. 2 per Foto 2).',
        },
        part_name: {
          type: Type.STRING,
          description: 'Nome pulito della parte esportata (es. "Moto_Naked", "Segnalibro_Frieren").',
        },
        width_mm: {
          type: Type.NUMBER,
          description:
            'Larghezza target X in mm (es. 165 per silhouette su piatto 180×180, oppure 50 per un segnalibro).',
        },
        max_depth_mm: {
          type: Type.NUMBER,
          description:
            'Altezza/profondità Y in mm (per base_shape="rect" definisce la lunghezza esatta del segnalibro/targa, es. 150 mm; altrimenti limita la profondità sul piatto).',
        },
        thickness_mm: {
          type: Type.NUMBER,
          description: 'Spessore totale lungo Z in mm (es. 2.0).',
        },
        mode: {
          type: Type.STRING,
          description:
            'Modalità stampa: "connected" (sagoma traforata in un unico pezzo con micro-ponticelli), "relief" (base + disegno in rilievo), oppure "raw" (isole separate).',
        },
        art_style: {
          type: Type.STRING,
          description:
            'Stile estrazione: "auto" (default: rileva automaticamente illustrazioni a colori/pastello -> "lineart" oppure sagome B/N -> "silhouette"), "silhouette" (Otsu), oppure "lineart" (estrazione contorni adattiva per disegni/anime/acquerelli).',
        },
        detail_level: {
          type: Type.STRING,
          description:
            'Livello dettaglio per stampa FDM: "normal" (default) oppure "simplified" (semplifica sfondi/texture complessi e ispessisce le linee per ugello 0.4 mm).',
        },
        base_shape: {
          type: Type.STRING,
          description:
            'Forma della base: "auto" (default), "none" (solo sagoma traforata), "contour" (base sagomata intorno al disegno), oppure "rect" (rettangolo arrotondato per segnalibri, portachiavi e targhette).',
        },
        double_sided_mode: {
          type: Type.STRING,
          description:
            'Solo quando back_image_index è impostato: "flush_inlay" (multicolore AMS a filo: esporta Base + Intarsio_Fronte + Intarsio_Retro allo stesso livello Z!), "two_halves" (2 metà piatte da incollare con rilievo su entrambi i lati), oppure "deboss_back" (pezzo unico con fronte in rilievo e retro inciso).',
        },
        corner_radius_mm: {
          type: Type.NUMBER,
          description: 'Solo per base_shape="rect": raggio smusso angoli in mm (default 5.0).',
        },
        border_width_mm: {
          type: Type.NUMBER,
          description: 'Solo per base_shape="rect": larghezza cornice perimetrale in mm (default 1.6; 0 per nessuna cornice).',
        },
        hole_diameter_mm: {
          type: Type.NUMBER,
          description: 'Solo per base_shape="rect": diametro foro superiore in mm per nastrino/portachiavi (es. 4.0; default 0 = nessun foro).',
        },
        base_thickness_mm: {
          type: Type.NUMBER,
          description: 'Solo per mode="relief": spessore della base piena in mm (default 0.8).',
        },
        bridge_width_mm: {
          type: Type.NUMBER,
          description:
            'Solo per mode="connected": larghezza in mm dei ponticelli strutturali per le isole interne (default 1.2).',
        },
        min_island_area_mm2: {
          type: Type.NUMBER,
          description:
            'Area minima in mm² per mantenere un’isola secondaria (default 2.5; aumenta se vuoi eliminare più micro-dettagli).',
        },
        threshold: {
          type: Type.INTEGER,
          description: 'Soglia manuale 1–254 per la binarizzazione (ometti per soglia Otsu automatica).',
        },
        invert: {
          type: Type.BOOLEAN,
          description:
            'Forza l’inversione bianco/nero (ometti per rilevamento automatico dallo sfondo).',
        },
      },
      required: ['part_name', 'width_mm', 'thickness_mm'],
    },
  },
  {
    name: 'compile_build123d',
    description:
      'Compila uno script Python build123d (kernel B-Rep OpenCASCADE) che definisce `def build_parts():` restituendo un dict `{ "NomeParte": part }` (o un solido). Esporta automaticamente per ogni parte sia .STL che .STEP B-Rep allineati su Z=0, più l’assieme affiancato su piatto, e restituisce le misure reali esatte in mm.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        code: {
          type: Type.STRING,
          description: 'Codice Python puro build123d contenente `from build123d import *` e `def build_parts(): ...`.',
        },
        change_note: {
          type: Type.STRING,
          description: 'Breve descrizione di cosa costruisce o corregge questa iterazione.',
        },
      },
      required: ['code'],
    },
  },
  {
    name: 'inspect_printability_and_fit',
    description:
      'Esegue metrologia trimesh sulle mesh STL appena compilate: verifica watertight/manifold, gusci disconnessi o fluttuanti a Z>0, area di appoggio sul piatto, percentuale sbalzi >45° e >60°, compatibilità col piatto della stampante e confronto dimensionale tra parti accoppiabili.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        bed_x_mm: {
          type: Type.NUMBER,
          description: 'Larghezza piatto stampante X in mm (opzionale, default dal progetto).',
        },
        bed_y_mm: {
          type: Type.NUMBER,
          description: 'Profondità piatto stampante Y in mm (opzionale, default dal progetto).',
        },
      },
    },
  },
  {
    name: 'render_inspection_sheet',
    description:
      'Renderizza una Scheda di Ispezione Ingegneristica a 4 viste in PNG (1. Isometrica 3D ombreggiata, 2. Pianta XY in mm, 3. Sezione Trasversale Centrale XZ tagliata al centro in mm, 4. Vista Laterale YZ con appoggio Z=0) e te la restituisce come immagine da esaminare visivamente.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        part_name: {
          type: Type.STRING,
          description: 'Opzionale: nome di una singola parte per zoom ravvicinato; lascia vuoto per l’intero assieme.',
        },
      },
    },
  },
  {
    name: 'finish_and_deliver',
    description:
      'Chiude il ciclo agentico e consegna il progetto verificato all’utente. Chiamalo SOLO dopo aver compilato con compile_build123d, verificato la stampabilità con inspect_printability_and_fit e ispezionato visivamente la scheda a 4 viste con render_inspection_sheet.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Titolo breve e tecnico del modello (es. "Tagliapalle Dango Cutter Ø24mm").',
        },
        summary: {
          type: Type.STRING,
          description: 'Riepilogo ingegneristico chiaro in italiano: geometria realizzata, quote verificate, accoppiamento tra parti ed esito dell’ispezione visiva.',
        },
        parameters: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              valueMm: { type: Type.NUMBER },
            },
            required: ['label', 'valueMm'],
          },
          description: 'Elenco parametri dimensionali chiave in mm.',
        },
        print_notes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2–4 consigli pratici per la stampa FDM (orientamento, materiale, riempimento, dimensioni piatto).',
        },
        print_profile: {
          type: Type.OBJECT,
          description: 'Profilo di stampa strutturato per Bambu Studio (verrà salvato come override per-oggetto nel .3MF).',
          properties: {
            recommended_filament: {
              type: Type.STRING,
              description: 'Uno tra: PLA, PETG, ABS, ASA, TPU, PETG-CF (scegli il più adatto all’uso del pezzo e alla stampante).',
            },
            filament_reason: {
              type: Type.STRING,
              description: 'Motivazione breve (1 frase in italiano) del perché consigli questo filamento o eventuali attenzioni rispetto alla stampante.',
            },
            layer_height_mm: {
              type: Type.NUMBER,
              description: 'Altezza layer consigliata in mm (es. 0.20 standard, 0.16 per dettagli/filetti, 0.24 per pezzi grandi robusti).',
            },
            wall_loops: {
              type: Type.INTEGER,
              description: 'Numero di pareti perimetrali consigliate (es. 2, 3, 4, 5).',
            },
            infill_percent: {
              type: Type.INTEGER,
              description: 'Percentuale riempimento consigliata (es. 15, 20, 25, 35).',
            },
            infill_pattern: {
              type: Type.STRING,
              description: 'Pattern riempimento: gyroid, cubic, grid oppure triangles.',
            },
            enable_support: {
              type: Type.BOOLEAN,
              description: 'true solo se ci sono sbalzi critici >55-60° non autoportanti, altrimenti false.',
            },
            brim_type: {
              type: Type.STRING,
              description: 'no_brim oppure outer_only (usa outer_only per pezzi alti/stretti o larghi in ABS/ASA).',
            },
          },
        },
      },
      required: ['title', 'summary', 'parameters', 'print_notes', 'print_profile'],
    },
  },
];

export interface AgentRunContext {
  projectId: string;
  version: number;
  bedMm: { x: number; y: number };
  latestCode?: string;
  latestManifestPath?: string;
  latestParts: CompiledPartMeta[];
  latestCombinedStlUrl?: string;
  latestCombinedStepUrl?: string;
  latestInspection?: InspectionReport | null;
  latestRenderUrl?: string;
  hasCompiled: boolean;
  hasInspected: boolean;
  hasRendered: boolean;
  renderCounter: number;
}

export interface ToolExecResult {
  ok: boolean;
  summary: string;
  responsePayload: Record<string, unknown>;
  injectedImageBase64?: string;
  renderUrl?: string;
  stopReason?: 'clarification' | 'delivered';
  clarification?: { question: string; reason: string; options?: string[] };
  delivery?: {
    title: string;
    summary: string;
    parameters: CadParameterItem[];
    printNotes: string[];
    printProfile?: PrintProfileRecommendation;
  };
}

export async function executeAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: AgentRunContext
): Promise<ToolExecResult> {
  if (toolName === 'ask_user_clarification') {
    const question = String(args.question || 'Puoi chiarire quale variante preferisci?').trim();
    const reason = String(args.reason || '').trim();
    const options = Array.isArray(args.options)
      ? args.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
      : undefined;

    return {
      ok: true,
      summary: `Chiarimento richiesto: ${question}`,
      responsePayload: { ok: true, pausedForUser: true },
      stopReason: 'clarification',
      clarification: { question, reason, options },
    };
  }

  if (toolName === 'lookup_standard_engineering') {
    const query = String(args.query || '');
    const res = await runPythonTool('standard_parts.py', ['--query', query], 10_000);
    return {
      ok: res.ok,
      summary: `Consultati standard meccanici/FDM per "${query || 'generale'}"`,
      responsePayload: res.data,
    };
  }

  if (toolName === 'trace_image_to_3d') {
    const refImages = loadProjectReferenceImages(ctx.projectId);
    if (refImages.length === 0) {
      return {
        ok: false,
        summary: 'Nessuna immagine di riferimento allegata nel progetto',
        responsePayload: {
          ok: false,
          error: 'Nessuna immagine allegata trovata nel progetto. Chiedi all’utente di allegare un’immagine.',
        },
      };
    }

    const rawIdx = Number(args.image_index);
    const chosenIdx =
      Number.isFinite(rawIdx) && rawIdx >= 1 && rawIdx <= refImages.length
        ? Math.floor(rawIdx) - 1
        : refImages.length - 1;
    const chosenImg = refImages[chosenIdx];

    const partName = String(args.part_name || 'Silhouette').trim() || 'Silhouette';
    const widthMm = Math.max(10, Math.min(800, Number(args.width_mm) || Math.max(80, ctx.bedMm.x - 15)));
    const thicknessMm = Math.max(0.4, Math.min(100, Number(args.thickness_mm) || 2.0));
    const rawMode = String(args.mode || 'connected').toLowerCase().trim();
    const mode = ['connected', 'relief', 'raw'].includes(rawMode) ? rawMode : 'connected';

    const versionDir = getVersionDir(ctx.projectId, ctx.version);
    fs.mkdirSync(versionDir, { recursive: true });

    const cliArgs = [
      '--image',
      chosenImg.filePath,
      '--out-dir',
      versionDir,
      '--name',
      partName,
      '--width-mm',
      String(widthMm),
      '--thickness-mm',
      String(thicknessMm),
      '--mode',
      mode,
    ];

    if (Number.isFinite(Number(args.back_image_index))) {
      const bIdx = Math.floor(Number(args.back_image_index)) - 1;
      if (bIdx >= 0 && bIdx < refImages.length) {
        cliArgs.push('--back-image', refImages[bIdx].filePath);
      }
    }
    if (typeof args.art_style === 'string' && ['auto', 'silhouette', 'lineart'].includes(args.art_style.trim())) {
      cliArgs.push('--art-style', args.art_style.trim());
    }
    if (typeof args.detail_level === 'string' && ['normal', 'simplified'].includes(args.detail_level.trim())) {
      cliArgs.push('--detail-level', args.detail_level.trim());
    }
    if (typeof args.base_shape === 'string' && ['auto', 'none', 'contour', 'rect'].includes(args.base_shape.trim())) {
      cliArgs.push('--base-shape', args.base_shape.trim());
    }
    if (
      typeof args.double_sided_mode === 'string' &&
      ['flush_inlay', 'two_halves', 'deboss_back'].includes(args.double_sided_mode.trim())
    ) {
      cliArgs.push('--double-sided-mode', args.double_sided_mode.trim());
    }
    if (Number.isFinite(Number(args.corner_radius_mm)) && Number(args.corner_radius_mm) >= 0) {
      cliArgs.push('--corner-radius-mm', String(Number(args.corner_radius_mm)));
    }
    if (Number.isFinite(Number(args.border_width_mm)) && Number(args.border_width_mm) >= 0) {
      cliArgs.push('--border-width-mm', String(Number(args.border_width_mm)));
    }
    if (Number.isFinite(Number(args.hole_diameter_mm)) && Number(args.hole_diameter_mm) >= 0) {
      cliArgs.push('--hole-diameter-mm', String(Number(args.hole_diameter_mm)));
    }
    if (Number.isFinite(Number(args.max_depth_mm)) && Number(args.max_depth_mm) > 0) {
      cliArgs.push('--height-mm', String(Number(args.max_depth_mm)));
    }
    if (Number.isFinite(Number(args.base_thickness_mm)) && Number(args.base_thickness_mm) > 0) {
      cliArgs.push('--base-thickness-mm', String(Number(args.base_thickness_mm)));
    }
    if (Number.isFinite(Number(args.bridge_width_mm)) && Number(args.bridge_width_mm) > 0) {
      cliArgs.push('--bridge-width-mm', String(Number(args.bridge_width_mm)));
    }
    if (Number.isFinite(Number(args.min_island_area_mm2)) && Number(args.min_island_area_mm2) >= 0) {
      cliArgs.push('--min-island-area-mm2', String(Number(args.min_island_area_mm2)));
    }
    if (Number.isFinite(Number(args.threshold)) && Number(args.threshold) >= 1 && Number(args.threshold) <= 254) {
      cliArgs.push('--threshold', String(Math.round(Number(args.threshold))));
    }
    if (typeof args.invert === 'boolean') {
      cliArgs.push(args.invert ? '--invert' : '--no-invert');
    }

    const res = await runPythonTool('image_to_stl.py', cliArgs, 60_000);
    if (!res.ok || !res.data.ok) {
      return {
        ok: false,
        summary: `Errore vettorializzazione immagine: ${String(res.data.error || 'errore sconosciuto').slice(0, 140)}`,
        responsePayload: res.data,
      };
    }

    const rawParts = Array.isArray(res.data.parts)
      ? (res.data.parts as Array<Record<string, unknown>>)
      : [];

    const mappedParts: CompiledPartMeta[] = rawParts.map((p) => ({
      name: String(p.name || partName),
      stlFile: String(p.stlFile || ''),
      stepFile: String(p.stepFile || ''),
      stlUrl: buildFileUrl(ctx.projectId, ctx.version, String(p.stlFile || '')),
      stepUrl: buildFileUrl(ctx.projectId, ctx.version, String(p.stepFile || '')),
      widthMm: Number(p.widthMm || 0),
      depthMm: Number(p.depthMm || 0),
      heightMm: Number(p.heightMm || 0),
      minZ: Number(p.minZ || 0),
      maxZ: Number(p.maxZ || 0),
      volumeCm3: Number(p.volumeCm3 || 0),
      facesCount: Number(p.facesCount || 0),
      solidsCount: Number(p.solidsCount || 1),
      isValidBrep: Boolean(p.isValidBrep ?? true),
      plateOffsetY: Number(p.plateOffsetY || 0),
    }));

    const combined = (res.data.combined || {}) as Record<string, unknown>;
    const backIdxRaw = Number(args.back_image_index);
    const backImgInfo =
      Number.isFinite(backIdxRaw) && backIdxRaw >= 1 && backIdxRaw <= refImages.length
        ? `[${Math.floor(backIdxRaw)}] ${refImages[Math.floor(backIdxRaw) - 1].originalName}`
        : 'nessuna';
    const fullArgsJson = JSON.stringify({
      image_index: chosenIdx + 1,
      ...(Number.isFinite(backIdxRaw) ? { back_image_index: Math.floor(backIdxRaw) } : {}),
      part_name: partName,
      width_mm: widthMm,
      ...(args.max_depth_mm ? { max_depth_mm: Number(args.max_depth_mm) } : {}),
      thickness_mm: thicknessMm,
      mode,
      ...(args.art_style ? { art_style: args.art_style } : {}),
      ...(args.detail_level ? { detail_level: args.detail_level } : {}),
      ...(args.base_shape ? { base_shape: args.base_shape } : {}),
      ...(args.double_sided_mode ? { double_sided_mode: args.double_sided_mode } : {}),
      ...(args.corner_radius_mm !== undefined ? { corner_radius_mm: Number(args.corner_radius_mm) } : {}),
      ...(args.border_width_mm !== undefined ? { border_width_mm: Number(args.border_width_mm) } : {}),
      ...(args.hole_diameter_mm !== undefined ? { hole_diameter_mm: Number(args.hole_diameter_mm) } : {}),
    });
    const recipeSummary = [
      `# Generato automaticamente tramite trace_image_to_3d`,
      `# Immagine fronte: [${chosenIdx + 1}] ${chosenImg.originalName} | Immagine retro: ${backImgInfo}`,
      `# Parametri completi: ${fullArgsJson}`,
      `# Per modifiche o riferimenti a questa versione, richiama trace_image_to_3d partendo da questi parametri.`,
    ].join('\n');

    ctx.latestCode = recipeSummary;
    ctx.latestManifestPath = path.join(versionDir, 'build_manifest.json');
    ctx.latestParts = mappedParts;
    ctx.latestCombinedStlUrl = buildFileUrl(
      ctx.projectId,
      ctx.version,
      String(combined.stlFile || 'assembly_plate.stl')
    );
    ctx.latestCombinedStepUrl = buildFileUrl(
      ctx.projectId,
      ctx.version,
      String(combined.stepFile || 'assembly_plate.step')
    );
    ctx.hasCompiled = true;
    ctx.hasInspected = false;
    ctx.hasRendered = false;

    const dimsSummary = mappedParts
      .map((p) => `${p.name}: ${p.widthMm}×${p.depthMm}×${p.heightMm} mm`)
      .join(' | ');
    const traceStats = (res.data.traceStats || {}) as Record<string, unknown>;

    return {
      ok: true,
      summary: `Vettorializzato da immagine (${String(traceStats.tracer || 'vector')}, mode=${mode}): ${dimsSummary}`,
      responsePayload: {
        ok: true,
        sourceImageIndex: chosenIdx + 1,
        sourceImageName: chosenImg.originalName,
        partCount: mappedParts.length,
        parts: mappedParts.map((p) => ({
          name: p.name,
          widthMm: p.widthMm,
          depthMm: p.depthMm,
          heightMm: p.heightMm,
          volumeCm3: p.volumeCm3,
          facesCount: p.facesCount,
          solidsCount: p.solidsCount,
          isValidBrep: p.isValidBrep,
        })),
        traceStats,
      },
    };
  }

  if (toolName === 'compile_build123d') {
    const rawCode = String(args.code || '')
      .replace(/^```(?:python|py)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!rawCode) {
      return {
        ok: false,
        summary: 'Codice Python vuoto',
        responsePayload: { ok: false, error: 'Parametro code mancante o vuoto.' },
      };
    }

    const versionDir = getVersionDir(ctx.projectId, ctx.version);
    fs.mkdirSync(versionDir, { recursive: true });
    const scriptPath = path.join(versionDir, 'model.py');
    fs.writeFileSync(scriptPath, rawCode, 'utf-8');

    const res = await runPythonTool(
      'cad_runner.py',
      ['--script', scriptPath, '--out-dir', versionDir],
      45_000
    );

    if (!res.ok || !res.data.ok) {
      return {
        ok: false,
        summary: `Errore compilazione build123d: ${String(res.data.error || 'errore sconosciuto').slice(0, 140)}`,
        responsePayload: res.data,
      };
    }

    const rawParts = Array.isArray(res.data.parts)
      ? (res.data.parts as Array<Record<string, unknown>>)
      : [];

    const mappedParts: CompiledPartMeta[] = rawParts.map((p) => ({
      name: String(p.name || 'Parte'),
      stlFile: String(p.stlFile || ''),
      stepFile: String(p.stepFile || ''),
      stlUrl: buildFileUrl(ctx.projectId, ctx.version, String(p.stlFile || '')),
      stepUrl: buildFileUrl(ctx.projectId, ctx.version, String(p.stepFile || '')),
      widthMm: Number(p.widthMm || 0),
      depthMm: Number(p.depthMm || 0),
      heightMm: Number(p.heightMm || 0),
      minZ: Number(p.minZ || 0),
      maxZ: Number(p.maxZ || 0),
      volumeCm3: Number(p.volumeCm3 || 0),
      facesCount: Number(p.facesCount || 0),
      solidsCount: Number(p.solidsCount || 1),
      isValidBrep: Boolean(p.isValidBrep ?? true),
      plateOffsetY: Number(p.plateOffsetY || 0),
    }));

    const combined = (res.data.combined || {}) as Record<string, unknown>;
    ctx.latestCode = rawCode;
    ctx.latestManifestPath = path.join(versionDir, 'build_manifest.json');
    ctx.latestParts = mappedParts;
    ctx.latestCombinedStlUrl = buildFileUrl(
      ctx.projectId,
      ctx.version,
      String(combined.stlFile || 'assembly_plate.stl')
    );
    ctx.latestCombinedStepUrl = buildFileUrl(
      ctx.projectId,
      ctx.version,
      String(combined.stepFile || 'assembly_plate.step')
    );
    ctx.hasCompiled = true;
    // Reset inspection/render flags whenever code changes so the agent MUST verify the latest code!
    ctx.hasInspected = false;
    ctx.hasRendered = false;

    const dimsSummary = mappedParts
      .map((p) => `${p.name}: ${p.widthMm}×${p.depthMm}×${p.heightMm} mm`)
      .join(' | ');

    return {
      ok: true,
      summary: `Compilato B-Rep (${mappedParts.length} ${mappedParts.length === 1 ? 'parte' : 'parti'}): ${dimsSummary}`,
      responsePayload: {
        ok: true,
        partCount: mappedParts.length,
        parts: mappedParts.map((p) => ({
          name: p.name,
          widthMm: p.widthMm,
          depthMm: p.depthMm,
          heightMm: p.heightMm,
          volumeCm3: p.volumeCm3,
          facesCount: p.facesCount,
          solidsCount: p.solidsCount,
          isValidBrep: p.isValidBrep,
        })),
        combined: {
          widthMm: combined.widthMm,
          depthMm: combined.depthMm,
          heightMm: combined.heightMm,
        },
      },
    };
  }

  if (toolName === 'inspect_printability_and_fit') {
    if (!ctx.latestManifestPath || !fs.existsSync(ctx.latestManifestPath)) {
      return {
        ok: false,
        summary: 'Nessun modello compilato da ispezionare',
        responsePayload: { ok: false, error: 'Chiama prima compile_build123d.' },
      };
    }

    const bedX = Number(args.bed_x_mm) || ctx.bedMm.x;
    const bedY = Number(args.bed_y_mm) || ctx.bedMm.y;
    const res = await runPythonTool(
      'mesh_inspect.py',
      ['--manifest', ctx.latestManifestPath, '--bed-x', String(bedX), '--bed-y', String(bedY)],
      30_000
    );

    if (!res.ok) {
      return {
        ok: false,
        summary: `Ispezione fallita: ${String(res.data.error || 'errore')}`,
        responsePayload: res.data,
      };
    }

    const report = res.data as unknown as InspectionReport;
    ctx.latestInspection = report;
    ctx.hasInspected = true;

    const issuesCount = report.issues?.length ?? 0;
    const warnCount = report.warnings?.length ?? 0;
    const watertightAll = report.parts.every((p) => p.isWatertight);

    return {
      ok: report.ok,
      summary:
        issuesCount > 0
          ? `Metrologia: ${issuesCount} problemi critici rilevati`
          : `Metrologia OK · ${watertightAll ? 'Watertight' : 'Check mesh'} · ${warnCount} avvisi`,
      responsePayload: res.data,
    };
  }

  if (toolName === 'render_inspection_sheet') {
    if (!ctx.latestManifestPath || !fs.existsSync(ctx.latestManifestPath)) {
      return {
        ok: false,
        summary: 'Nessun modello compilato da renderizzare',
        responsePayload: { ok: false, error: 'Chiama prima compile_build123d.' },
      };
    }

    const partName = String(args.part_name || '').trim();
    ctx.renderCounter += 1;
    const versionDir = getVersionDir(ctx.projectId, ctx.version);
    const pngName = partName
      ? `render_${partName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${ctx.renderCounter}.png`
      : `inspection_sheet_${ctx.renderCounter}.png`;
    const pngPath = path.join(versionDir, pngName);

    const cliArgs = ['--manifest', ctx.latestManifestPath, '--out', pngPath];
    if (partName) {
      cliArgs.push('--part', partName);
    }

    const res = await runPythonTool('render_views.py', cliArgs, 35_000);
    if (!res.ok || !fs.existsSync(pngPath)) {
      return {
        ok: false,
        summary: `Render fallito: ${String(res.data.error || 'errore')}`,
        responsePayload: res.data,
      };
    }

    const imageBase64 = fs.readFileSync(pngPath).toString('base64');
    const renderUrl = buildFileUrl(ctx.projectId, ctx.version, pngName);
    ctx.latestRenderUrl = renderUrl;
    ctx.hasRendered = true;

    return {
      ok: true,
      summary: partName
        ? `Render 4 viste generato per "${partName}"`
        : `Scheda di ispezione a 4 viste generata (${ctx.latestParts.length} parti)`,
      responsePayload: {
        ok: true,
        partsRendered: res.data.partsRendered,
        note: 'L’immagine PNG a 4 viste (1. Isometrica 3D, 2. Pianta XY, 3. Sezione Trasversale XZ, 4. Vista Laterale YZ) è allegata qui sotto: ispezionala attentamente prima di consegnare!',
      },
      injectedImageBase64: imageBase64,
      renderUrl,
    };
  }

  if (toolName === 'finish_and_deliver') {
    if (!ctx.hasCompiled || ctx.latestParts.length === 0) {
      return {
        ok: false,
        summary: 'Consegna bloccata: nessun modello compilato',
        responsePayload: {
          ok: false,
          error: 'Devi prima generare e compilare un solido valido con compile_build123d!',
        },
      };
    }
    if (!ctx.hasInspected) {
      return {
        ok: false,
        summary: 'Consegna bloccata: manca ispezione metrologica',
        responsePayload: {
          ok: false,
          error: 'Prima di consegnare devi chiamare inspect_printability_and_fit per verificare watertight, quote e sbalzi!',
        },
      };
    }
    if (!ctx.hasRendered) {
      return {
        ok: false,
        summary: 'Consegna bloccata: manca verifica visiva 4 viste',
        responsePayload: {
          ok: false,
          error: 'Prima di consegnare devi chiamare render_inspection_sheet e verificare visivamente le 4 viste ortografiche/sezioni!',
        },
      };
    }

    const rawParams = Array.isArray(args.parameters) ? args.parameters : [];
    const parameters: CadParameterItem[] = rawParams
      .map((p) => {
        const obj = p as Record<string, unknown>;
        return {
          label: String(obj.label || '').trim(),
          valueMm: Number(obj.valueMm),
        };
      })
      .filter((p) => p.label && Number.isFinite(p.valueMm));

    const printNotes = Array.isArray(args.print_notes)
      ? args.print_notes.map((n) => String(n).trim()).filter(Boolean)
      : [];

    let printProfile: PrintProfileRecommendation | undefined;
    if (args.print_profile && typeof args.print_profile === 'object') {
      const pp = args.print_profile as Record<string, unknown>;
      const allowedMats: FilamentMaterial[] = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PETG-CF'];
      const rawMat = String(pp.recommended_filament || 'PLA').toUpperCase().trim() as FilamentMaterial;
      const recommendedFilament: FilamentMaterial = allowedMats.includes(rawMat) ? rawMat : 'PLA';
      const rawPattern = String(pp.infill_pattern || 'gyroid').toLowerCase().trim();
      const infillPattern = (['gyroid', 'cubic', 'grid', 'triangles'].includes(rawPattern)
        ? rawPattern
        : 'gyroid') as PrintProfileRecommendation['infillPattern'];
      const layerHeightMm = Math.min(0.32, Math.max(0.08, Number(pp.layer_height_mm) || 0.2));
      const wallLoops = Math.min(8, Math.max(2, Math.round(Number(pp.wall_loops) || 3)));
      const infillPercent = Math.min(100, Math.max(5, Math.round(Number(pp.infill_percent) || 20)));
      const brimType: 'no_brim' | 'outer_only' =
        String(pp.brim_type || '').toLowerCase() === 'outer_only' ? 'outer_only' : 'no_brim';

      printProfile = {
        recommendedFilament,
        filamentReason: String(pp.filament_reason || '').trim(),
        layerHeightMm: Number(layerHeightMm.toFixed(2)),
        wallLoops,
        infillPercent,
        infillPattern,
        enableSupport: Boolean(pp.enable_support),
        brimType,
      };
    }

    return {
      ok: true,
      summary: 'Progetto verificato e consegnato',
      responsePayload: { ok: true, delivered: true },
      stopReason: 'delivered',
      delivery: {
        title: String(args.title || 'Modello CAD').trim(),
        summary: String(args.summary || 'Modello CAD generato e verificato.').trim(),
        parameters,
        printNotes,
        printProfile,
      },
    };
  }

  return {
    ok: false,
    summary: `Tool sconosciuto: ${toolName}`,
    responsePayload: { ok: false, error: `Tool sconosciuto: ${toolName}` },
  };
}
