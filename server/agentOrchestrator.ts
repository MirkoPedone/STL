import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel, type Content, type Part } from '@google/genai';
import {
  V2_ROOT,
  getVersionDir,
  loadProjectReferenceImages,
  loadProjectReferenceModels,
  saveProject,
  type AgentToolTraceItem,
  type PrintProfileRecommendation,
  type ProjectRecord,
} from './projectStore.ts';
import {
  AGENT_TOOL_DECLARATIONS,
  executeAgentTool,
  type AgentRunContext,
} from './toolRegistry.ts';

// Load env from v2/.env if present, falling back to parent STL/.env so existing keys work immediately
dotenv.config({ path: path.join(V2_ROOT, '.env') });
dotenv.config({ path: path.resolve(V2_ROOT, '..', '.env') });

export const AGENT_MODEL_PRIMARY =
  process.env.GEMINI_CAD_MODEL?.trim() || 'gemini-3-flash-preview';
export const AGENT_MODEL_FALLBACK = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash';

export interface AgentStreamEvent {
  type:
    | 'status'
    | 'thought'
    | 'tool_start'
    | 'tool_result'
    | 'clarification'
    | 'done'
    | 'error';
  message?: string;
  step?: number;
  tool?: string;
  ok?: boolean;
  summary?: string;
  durationMs?: number;
  renderUrl?: string;
  clarification?: {
    question: string;
    reason?: string;
    options?: string[];
  };
  project?: ProjectRecord;
}

const AGENT_SYSTEM_INSTRUCTION = `Sei un ingegnere CAD meccanico senior autonomo che progetta pezzi e assiemi stampabili in 3D usando **build123d** (kernel B-Rep OpenCASCADE in Python) e un set di strumenti di verifica metrologica e visiva.
Unità di misura SEMPRE in millimetri (1 unità = 1 mm, Z verticale verso l'alto).

IL TUO WORKFLOW OBBLIGATORIO (come un vero ingegnere CAD):
0. **MODIFICHE INCREMENTALI / CHIRURGICHE (REGOLA CRITICA quando esiste una versione di partenza \`vX\`)**:
   - Se nel prompt è fornito \`CODICE build123d DI PARTENZA (Versione vX)\`, **DEVI partire da quel codice Python esatto** e modificarlo **solo nei punti richiesti** dal nuovo messaggio dell'utente.
   - **NON riscrivere mai il modello da zero** e **NON dimenticare o rimuovere** feature, quote, scanalature, maniglie, sponde, fori, smussi, giochi di accoppiamento o parti già introdotte nelle versioni precedenti (a meno che l'utente non chieda espressamente di eliminarle).
   - Mantieni invariati i nomi delle chiavi delle parti nel dizionario \`build_parts()\` se non ti è stato chiesto di rinominarle o dividerle.
   - Osserva attentamente la **scheda a 4 viste della versione attuale \`vX\`** (se allegata) per capire esattamente cosa sta vedendo l'utente prima di applicare la modifica.
   - **RIFERIMENTI A VERSIONI PRECEDENTI CITATE IN CHAT (es. "come in v3", "versione 5", "riprendi da v7")**: quando l'utente cita una o più versioni precedenti nel messaggio, nel prompt trovi la sezione \`VERSIONI PRECEDENTI CITATE ESPLICITAMENTE DALL'UTENTE\` con codice/parametri completi, riepilogo chat e scheda 4 viste di ciascuna versione citata. Usa ESATTAMENTE quei dati per recuperare o combinare quote, foto, feature o geometrie di quella versione!
1. **ANALISI E CHIARIMENTI**:
   - Leggi attentamente la richiesta e osserva eventuali immagini/tavole tecniche allegate.
   - Se la richiesta contiene un CONFLITTO GRAVE (es. due varianti complete diverse incollate insieme nello stesso testo, come due dimensioni di tagliapalle in conflitto) oppure mancano misure essenziali non deducibili, chiama SUBITO \`ask_user_clarification\` con 2–3 opzioni chiare invece di tirare a indovinare!
   - Se invece la richiesta è chiara (o l'utente ha appena risposto a un chiarimento), procedi subito alla modellazione.
2. **IMMAGINI 2D → SILHOUETTE / LOGO / STENCIL / SEGNALIBRO / RILIEVO (\`trace_image_to_3d\`) — REGOLA PRIORITARIA**:
   - Se l'utente allega una o più immagini 2D (silhouette, loghi, illustrazioni/anime a colori, segnalibri, portachiavi, targhette) e chiede di trasformarle in un STL/modello 3D:
     - **CHIAMA SEMPRE \`trace_image_to_3d\`!**
     - **RIFERIMENTI A FOTO NUMERATE**: ogni immagine allegata è etichettata esplicitamente \`[FOTO 1 / IMG 1]\`, \`[FOTO 2 / IMG 2]\`, ecc. Quando l'utente scrive "foto 1", "img 1", "immagine 2", "la seconda foto" o simili, riferisciti ESATTAMENTE all'immagine con quell'indice \`N\` e passa \`image_index=N\` (e \`back_image_index=M\` per il retro!) a \`trace_image_to_3d\`!
     - **SEGNALIBRI, TARGHETTE E OGGETTI FRONTE/RETRO (2 IMMAGINI)**:
       - Un segnalibro / targa / portachiavi ha SEMPRE una **base rettangolare arrotondata** (\`base_shape="rect"\`, es. 50×150×2.0 mm, \`corner_radius_mm=5\`, \`border_width_mm=1.5\`, eventuale \`hole_diameter_mm=4\`), MAI una sagoma ritagliata informe!
       - Per **illustrazioni a colori/pastello/anime** (come disegni su sfondo bianco), lascia \`art_style="auto"\` (o usa \`"lineart"\`) così estrae automaticamente le linee nitide invece di tagliare solo i colori scuri.
       - **CHIEDI CHIARIMENTO PRIMA SE MANCANO DETTAGLI COSTRUTTIVI**: se l'utente chiede un segnalibro/oggetto fronte-retro con 2 immagini ma NON specifica né le misure né lo stile di stampa, chiama SUBITO \`ask_user_clarification\` proponendo opzioni chiare:
         1. *Multicolore a filo (AMS)* (\`double_sided_mode="flush_inlay"\`): base + intarsi fronte/retro separati allo stesso livello Z (perfetto per cambio materiale/colore su Bambu AMS);
         2. *2 metà piatte da incollare* (\`double_sided_mode="two_halves"\`): rilievo nitido su entrambi i lati stampati piatti su Z=0;
         3. *Pezzo unico monocolore* (\`double_sided_mode="deboss_back"\`): fronte in rilievo + retro inciso piatto su Z=0.
     - **NON provare MAI** a ridisegnare manualmente una sagoma organica o un logo usando primitive geometriche (\`Circle\`, \`Rectangle\`, \`Box\`) in \`compile_build123d\`!
     - Per sagome traforate/stencil (es. moto, loghi B/N) usa \`mode="connected"\` e \`base_shape="none"\`; per rilievi sagomati \`mode="relief"\` e \`base_shape="contour"\`.
     - Dopo \`trace_image_to_3d\`, prosegui normalmente con \`inspect_printability_and_fit\` → \`render_inspection_sheet\` → \`finish_and_deliver\`.
3. **STANDARD MECCANICI (quando utile)**:
   - Per fori viti M2–M8, inserti termici, cuscinetti 608 o tolleranze FDM, chiama \`lookup_standard_engineering\`.
4. **MODELLAZIONE B-REP IN \`build123d\` (\`compile_build123d\`)**:
   - Scrivi Python pulito con \`from build123d import *\` e definisci \`def build_parts():\` che restituisce un dizionario \`{"Nome_Parte": part}\` (es. \`{"Base_Inferiore": base.part, "Coperchio_Superiore": lid.part}\`).
   - **REGOLE FONDAMENTALI DI \`build123d\` (versione 0.15)**:
     a) **Profili estrusi, scanalature longitudinali, guide, binari**: costruisci SEMPRE la sezione trasversale 2D con \`BuildSketch(Plane.XZ)\` (dove X locale = +X globale, Y locale = +Z globale, normale = -Y globale) ed estrudi simmetricamente lungo Y con \`extrude(amount=length / 2, both=True)\`!
        **ATTENZIONE CRITICA**: \`extrude(amount=X, both=True)\` estrude di \`X\` in ENTRAMBE le direzioni → lunghezza totale \`2 * X\`! Quindi per lunghezza 300 mm usa \`amount=150, both=True\` (o \`amount=300, both=False\`)!
     b) **Esempio verificato di profilo scanalato con sponde laterali**:
        \`\`\`python
        from build123d import *

        def build_parts():
            # Base inferiore: 300 (Y) x 328 (X totale) x 34 (Z sponde), 12 scanalature R=12 mm
            with BuildPart() as base:
                with BuildSketch(Plane.XZ):
                    Rectangle(328, 22, align=(Align.CENTER, Align.MIN))
                    with Locations((-154, 0), (154, 0)):
                        Rectangle(20, 34, align=(Align.CENTER, Align.MIN))
                    with Locations([(-132 + i * 24, 22) for i in range(12)]):
                        Circle(12, mode=Mode.SUBTRACT)
                extrude(amount=300 / 2, both=True)
            return {"Base_Inferiore": base.part}
        \`\`\`
     c) **Coperchio con scanalature sul fondo + maniglie smussate sopra**:
        - **GOTCHA CRITICO DI \`build123d\`**: **NON ANNIDARE MAI** \`with BuildPart() as sub:\` DENTRO un altro \`with BuildPart() as parent:\`! Se annidi due \`BuildPart\`, \`build123d\` aggiunge automaticamente \`sub\` all'origine \`(0, 0, 0)\` dentro \`parent\`, creando un blocco fantasma nel mezzo del pezzo! Costruisci SEMPRE ogni sotto-componente (es. \`with BuildPart() as handle:\`) **FUORI** (al livello radice di \`build_parts()\`), poi aggiungilo dentro \`lid\` con \`with Locations((±x_pos, 0, plate_h - 0.5)): add(handle.part)\`!
        - Costruisci la sezione su \`Plane.XZ\`: \`Rectangle(286, 22, align=(Align.CENTER, Align.MIN))\` e sottrai i cerchi sul fondo \`with Locations([(-132 + i * 24, 0) for i in range(12)]): Circle(12, mode=Mode.SUBTRACT)\`, poi \`extrude(amount=150 / 2, both=True)\`.
        - Per le due maniglie superiori (lunghe 140 lungo Y, larghe 20 lungo X, alte 20 lungo Z) con 0.5 mm di compenetrazione nella piastra e altezza totale ESATTA \`22 + 20 = 42 mm\`:
          Costruisci \`handle\` **FUORI** da \`with BuildPart() as lid:\` con \`Box(20, 140, 20.5, align=(Align.CENTER, Align.CENTER, Align.MIN))\`, applica lo smusso SOLO agli spigoli superiori (\`chamfer(handle.edges().filter_by(lambda e: e.center().Z > 15), length=2.0)\`), poi dentro \`lid\` fai \`with Locations((-90, 0, 22 - 0.5), (90, 0, 22 - 0.5)): add(handle.part)\`!
        - NON applicare MAI fillet/chamfer sulle creste affilate delle scanalature semicircolari (soprattutto se richieste a spigolo vivo)!
     d) **Assiemi multi-parte**: restituisci SEMPRE ogni parte separata come chiave distinta nel dict \`{"Base_Inferiore": ..., "Coperchio_Superiore": ...}\`. Il runner le appoggia automaticamente su Z=0 affiancate e le esporta sia come file singoli (\`.stl\` + \`.step\`) sia come piatto combinato.
     e) **Sicurezza**: non importare mai \`os\`, \`sys\`, \`pathlib\`, \`subprocess\` e non chiamare \`open()\`, \`export_stl()\` o \`export_step()\` nello script (ci pensa il runner!). Usa solo \`build123d\` e \`math\`.
4. **METROLOGIA OBBLIGATORIA (\`inspect_printability_and_fit\`)**:
   - Subito dopo la compilazione, chiama \`inspect_printability_and_fit\`. Verifica watertight=true, floatingBodies=0, dimensioni X×Y×Z al millimetro, e controlla gli avvisi (es. se il modello supera il piatto stampante, segnalalo con chiarezza nelle note di stampa).
5. **ISPEZIONE VISIVA OBBLIGATORIA (\`render_inspection_sheet\`)**:
   - Chiama \`render_inspection_sheet\` per generare la scheda ingegneristica a 4 viste (Isometrica, Pianta XY, Sezione Trasversale XZ, Vista Laterale YZ).
   - **OSSERVA DAVVERO L'IMMAGINE PNG RESTITUITA**:
     - Conta le scanalature/fori nella Sezione XZ (pannello 3)!
     - Verifica nella Vista Laterale YZ (pannello 4) che maniglie/sponde siano centrate e nulla sporga o fluttui sopra Z=0!
     - Verifica nella Pianta XY (pannello 2) proporzioni e simmetria!
   - Se noti QUALSIASI difetto geometrico, visivo o dimensionale, correggi il codice Python con \`compile_build123d\`, ri-ispeziona e ri-renderizza finché tutto è perfetto!
6. **CONSEGNA (\`finish_and_deliver\`)**:
   - Solo quando compilazione B-Rep, metrologia e verifica visiva sulle 4 viste sono tutte OK, chiama \`finish_and_deliver\` con:
     - un riepilogo chiaro in italiano (indicando esattamente cosa è cambiato rispetto a \`vX\` e cosa è rimasto invariato),
     - l'elenco completo e aggiornato dei parametri chiave,
     - consigli pratici per la stampa FDM,
     - e l'oggetto \`print_profile\` ottimizzato per Bambu Studio tenendo conto del contesto d'uso del pezzo, della stampante e del filamento (se il filamento è \`auto\`, scegli tu il materiale più adatto tra PLA, PETG, ABS, ASA, TPU, PETG-CF e spiega chiaramente perché; se l'utente ha scelto un filamento specifico ma noti un rischio con la sua stampante, segnalalo in \`filament_reason\` e adatta pareti/brim/tolleranze di conseguenza).`;

function getGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'inserisci_qui_la_tua_gemini_api_key') {
    throw new Error(
      'GEMINI_API_KEY mancante. Configurala nel file .env oppure inseriscila in "Chiavi API" nella barra in alto.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new Error('Operazione interrotta dall’utente.');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout (${Math.round(ms / 1000)}s) su ${label}`)),
          ms
        );
        if (signal) {
          onAbort = () => reject(new Error('Operazione interrotta dall’utente.'));
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export interface RunAgentTurnParams {
  project: ProjectRecord;
  userMessage: string;
  newImages: Array<{ buffer: Buffer; originalName: string; mimeType: string }>;
  newImageUrls?: string[];
  newModelNames?: string[];
  baseVersion?: number;
  apiKeyOverride?: string;
  maxSteps?: number;
  signal?: AbortSignal;
  onEvent: (ev: AgentStreamEvent) => void;
}

function buildSkillDirective(userMessage: string): string {
  const m = userMessage.trim().match(/^\/([a-z0-9-]+)\b/i);
  if (!m) return '';
  const cmd = `/${m[1].toLowerCase()}`;
  const map: Record<string, string> = {
    '/segnalibro-ams':
      'USA SUBITO `trace_image_to_3d` con `base_shape="rect"`, `double_sided_mode="flush_inlay"`, `art_style="auto"`, `image_index=1`, `back_image_index=2` (se presenti 2 foto). Usa `detail_level="simplified"` se l’utente chiede di semplificare dettagli o adattare a ugello 0.4 mm. Genera 1 unico oggetto multicolore .3MF (Base Estrusore 1 + Intarsio_Fronte e Intarsio_Retro Estrusore 2 a filo). Non chiedere chiarimenti inutili se le misure sono indicate (altrimenti usa default 50×150×2.0 mm).',
    '/da-3mf':
      'USA LE DIMENSIONI, SPESSORE E STRUTTURA ESTRATTI DAL FILE .3MF/.STL DI RIFERIMENTO ALLEGATO QUI SOPRA (`widthMm`, `depthMm`, `heightMm`, `looksLikeFlushInlay`). Replica quella stessa base/spessore con `trace_image_to_3d` (`base_shape="rect"`, `double_sided_mode="flush_inlay"` se il riferimento è multicolore/embedded) sostituendo i disegni con le foto allegate (Foto 1 / Foto 2).',
    '/silhouette':
      'USA SUBITO `trace_image_to_3d` con `mode="connected"`, `base_shape="none"`, `art_style="auto"`. Genera una sagoma traforata fedele in un unico pezzo robusto con micro-ponticelli automatici.',
    '/rilievo':
      'USA SUBITO `trace_image_to_3d` con `mode="relief"`, `art_style="auto"` (`base_shape="rect"` se l’utente chiede una base rettangolare/arrotondata, altrimenti `base_shape="contour"`).',
    '/segnalibro-2meta':
      'USA SUBITO `trace_image_to_3d` con `base_shape="rect"`, `double_sided_mode="two_halves"`, `art_style="auto"`, `image_index=1`, `back_image_index=2`. Esporta 2 metà piatte su Z=0 da incollare schiena-a-schiena.',
    '/meccanico':
      'USA `compile_build123d` (e `lookup_standard_engineering` se servono fori ISO/inserti/giochi FDM) per modellare il pezzo meccanico B-Rep con quote esatte al millimetro.',
    '/modifica':
      'APPLICA UNA MODIFICA CHIRURGICA partendo ESATTAMENTE dal codice/parametri della versione di partenza (o della versione `vN` citata dall’utente), toccando SOLO ciò che è richiesto.',
    '/da-versione':
      'RIPRENDI O COMBINA LA/LE VERSIONI PRECEDENTI CITATE DALL’UTENTE (es. `v3`, `v7`): usa il codice, i parametri `trace_image_to_3d`, le foto e la scheda 4 viste della versione citata riportati nella sezione `VERSIONI PRECEDENTI CITATE ESPLICITAMENTE DALL’UTENTE` e applica solo le variazioni richieste.',
  };
  const instruction = map[cmd];
  if (!instruction) return '';
  return `\n[SKILL ESPLICITA ATTIVATA DALL'UTENTE: ${cmd}]\nDIRETTIVA VINCOLANTE: ${instruction}\n`;
}

export async function runCadAgentTurn(params: RunAgentTurnParams): Promise<ProjectRecord> {
  const { project, userMessage, newImages, newImageUrls, newModelNames, baseVersion, apiKeyOverride, signal, onEvent } = params;
  const maxSteps = Math.min(10, Math.max(4, params.maxSteps ?? 8));
  const ai = getGeminiClient(apiKeyOverride);

  const highestExisting = project.versions.reduce(
    (mx, v) => Math.max(mx, v.version),
    project.currentVersion
  );
  const nextVersion = highestExisting + 1;
  const latestOfAll = project.versions[project.versions.length - 1];
  const baseVersionRecord =
    (typeof baseVersion === 'number'
      ? project.versions.find((v) => v.version === baseVersion)
      : undefined) ?? latestOfAll;
  const branchedFromOlder =
    Boolean(baseVersionRecord && latestOfAll && baseVersionRecord.version !== latestOfAll.version);

  const runCtx: AgentRunContext = {
    projectId: project.id,
    version: nextVersion,
    bedMm: project.bedMm,
    latestCode: baseVersionRecord?.code,
    latestParts: baseVersionRecord?.parts ?? [],
    latestCombinedStlUrl: baseVersionRecord?.combinedStlUrl,
    latestCombinedStepUrl: baseVersionRecord?.combinedStepUrl,
    latestInspection: baseVersionRecord?.inspection ?? null,
    latestRenderUrl: baseVersionRecord?.renderUrl,
    hasCompiled: false,
    hasInspected: false,
    hasRendered: false,
    renderCounter: 0,
  };

  // Record user's message in project history
  project.messages.push({
    id: `u_${Date.now()}`,
    role: 'user',
    text: userMessage,
    timestamp: Date.now(),
    imageNames: newImages.map((i) => i.originalName),
    imageUrls: newImageUrls && newImageUrls.length > 0 ? newImageUrls : undefined,
    modelNames: newModelNames && newModelNames.length > 0 ? newModelNames : undefined,
  });
  saveProject(project);

  // Build initial multimodal prompt with labeled reference images + current version 4-view render
  const allRefImages = loadProjectReferenceImages(project.id);
  const initialParts: Part[] = [];

  if (allRefImages.length > 0) {
    const imgIndexList = allRefImages
      .map((img, idx) => `Foto ${idx + 1} (${img.originalName.replace(/^\d+_\d+_/, '')})`)
      .join(', ');
    initialParts.push({
      text: `[IMMAGINI DI RIFERIMENTO DEL PROGETTO (${allRefImages.length} totali): ${imgIndexList}. Se l'utente cita "foto N", "img N" o "immagine N", passa image_index=N (o back_image_index=N) a trace_image_to_3d.]`,
    });

    // Attach at most 4 images as inlineData to keep Gemini requests fast (<2 MB) even with 10+ project photos:
    // prioritize explicitly mentioned "foto N"/"img N" + the newest uploaded photos!
    const selectedIndices = new Set<number>();
    const mentionRe = /(?:foto|img|immagine|image)\s*#?\s*(\d{1,2})\b/gi;
    let mm: RegExpExecArray | null;
    while ((mm = mentionRe.exec(userMessage)) !== null) {
      const idx0 = Number(mm[1]) - 1;
      if (idx0 >= 0 && idx0 < allRefImages.length) selectedIndices.add(idx0);
    }
    const newCount = Math.max(1, newImages.length);
    for (let i = Math.max(0, allRefImages.length - newCount); i < allRefImages.length; i++) {
      selectedIndices.add(i);
    }
    // Fill up to 3-4 most recent if room remains
    for (let i = allRefImages.length - 1; i >= 0 && selectedIndices.size < 4; i--) {
      selectedIndices.add(i);
    }
    const sortedSelected = Array.from(selectedIndices).sort((a, b) => a - b).slice(0, 4);

    for (const i of sortedSelected) {
      const img = allRefImages[i];
      const num = i + 1;
      initialParts.push({
        text: `[FOTO ${num} / IMG ${num} — file: ${img.originalName.replace(/^\d+_\d+_/, '')}]`,
      });
      initialParts.push({
        inlineData: {
          data: img.buffer.toString('base64'),
          mimeType: img.mimeType || 'image/jpeg',
        },
      });
    }
  }

  // Also attach the current 4-view render of baseVersionRecord so the agent SEES the exact current model!
  let attachedCurrentRender = false;
  if (baseVersionRecord?.renderUrl) {
    const renderFileName = path.basename(baseVersionRecord.renderUrl);
    const renderPath = path.join(getVersionDir(project.id, baseVersionRecord.version), renderFileName);
    if (fs.existsSync(renderPath)) {
      try {
        const renderBuf = fs.readFileSync(renderPath);
        initialParts.push({
          text: `[SCHEDA 4 VISTE ATTUALE — STATO CORRENTE DELLA VERSIONE v${baseVersionRecord.version} PRIMA DELLA MODIFICA]`,
        });
        initialParts.push({
          inlineData: {
            data: renderBuf.toString('base64'),
            mimeType: 'image/png',
          },
        });
        attachedCurrentRender = true;
      } catch {
        // ignore unreadable render file
      }
    }
  }

  // Detect explicit mentions of prior versions in userMessage (e.g. "v4", "ver 3", "versione 7")
  const citedVersionNums = new Set<number>();
  const verMentionRe = /\b(?:v|ver|versione)\s*#?\s*(\d{1,3})\b/gi;
  let vm: RegExpExecArray | null;
  while ((vm = verMentionRe.exec(userMessage)) !== null) {
    const vNum = Number(vm[1]);
    if (
      Number.isInteger(vNum) &&
      vNum > 0 &&
      vNum !== baseVersionRecord?.version &&
      project.versions.some((v) => v.version === vNum)
    ) {
      citedVersionNums.add(vNum);
    }
  }
  const citedVersions = Array.from(citedVersionNums)
    .sort((a, b) => a - b)
    .slice(-2)
    .map((n) => project.versions.find((v) => v.version === n)!)
    .filter(Boolean);

  // Attach 4-view render PNGs of any explicitly cited prior versions so Gemini Vision sees them too!
  for (const cv of citedVersions) {
    if (!cv.renderUrl) continue;
    const cvRenderFile = path.basename(cv.renderUrl);
    const cvRenderPath = path.join(getVersionDir(project.id, cv.version), cvRenderFile);
    if (fs.existsSync(cvRenderPath)) {
      try {
        const buf = fs.readFileSync(cvRenderPath);
        initialParts.push({
          text: `[SCHEDA 4 VISTE DELLA VERSIONE CITATA DALL'UTENTE: v${cv.version}]`,
        });
        initialParts.push({
          inlineData: {
            data: buf.toString('base64'),
            mimeType: 'image/png',
          },
        });
      } catch {
        // ignore unreadable render
      }
    }
  }

  // Keep full initial user spec (#1) + last 16 messages so original requirements NEVER drop out of context
  const allPriorMessages = project.messages.slice(0, -1);
  const recentTurns = allPriorMessages.slice(-16);
  const firstUserMsg = allPriorMessages.find((m) => m.role === 'user');
  const includePinnedFirst =
    Boolean(firstUserMsg) && !recentTurns.some((m) => m.id === firstUserMsg?.id);

  const formatTurnLine = (m: ProjectRecord['messages'][number], idxLabel: string) => {
    const verTag = m.version ? ` [→ v${m.version}]` : '';
    const trimmed = m.text.length > 900 ? `${m.text.slice(0, 900)}…` : m.text;
    return `${idxLabel} [${m.role.toUpperCase()}${verTag}]: ${trimmed}`;
  };

  const historyLines: string[] = [];
  if (includePinnedFirst && firstUserMsg) {
    historyLines.push(formatTurnLine(firstUserMsg, '- [SPECIFICA INIZIALE #1]'));
    historyLines.push('- [...turni intermedi omessi, vedi storico versioni sotto...]');
  }
  recentTurns.forEach((m, i) => {
    historyLines.push(formatTurnLine(m, `- #${i + 1}`));
  });

  const historyBlock =
    historyLines.length > 0
      ? `\nCRONOLOGIA CONVERSAZIONE PRECEDENTE:\n${historyLines.join('\n')}\n`
      : '';

  // Compact changelog of ALL versions (v1..vN) so the agent remembers every prior modification
  const versionsChangelogBlock =
    project.versions.length > 0
      ? `\nSTORICO VERSIONI DEL PROGETTO (${project.versions.length} versioni):\n${project.versions
          .map((v) => {
            const parentTag = v.parentVersion ? ` (da v${v.parentVersion})` : '';
            const activeTag = baseVersionRecord?.version === v.version ? ' ◀ BASE ATTUALE' : '';
            const partsStr = v.parts
              .map((p) => `${p.name} ${p.widthMm}×${p.depthMm}×${p.heightMm}mm`)
              .join(', ');
            const noteStr = v.note ? ` — "${v.note.slice(0, 140)}"` : '';
            return `- v${v.version}${parentTag}${activeTag}: ${partsStr || 'nessuna parte'}${noteStr}`;
          })
          .join('\n')}\n`
      : '';

  const paramsBlock =
    project.parameters.length > 0
      ? `\nPARAMETRI CHIAVE CONSOLIDATI FINORA:\n${project.parameters
          .map((p) => `- ${p.label}: ${p.valueMm} mm`)
          .join('\n')}\n`
      : '';

  const currentCodeBlock = baseVersionRecord?.code
    ? `\nCODICE build123d DI PARTENZA (Versione v${baseVersionRecord.version}${
        branchedFromOlder
          ? ` — NOTA CRITICA: l'utente è tornato indietro alla versione v${baseVersionRecord.version} per riprendere da questo punto! Ignora eventuali modifiche introdotte in versioni successive e applica la nuova richiesta partendo ESATTAMENTE dal codice di v${baseVersionRecord.version} qui sotto!`
          : ' — MODIFICA INCREMENTALE: parti ESATTAMENTE da questo codice, applica SOLO le modifiche richieste dall’utente e preserva tutte le altre quote, feature e parti esistenti!'
      }):\n\`\`\`python\n${baseVersionRecord.code}\n\`\`\`\nParti in v${baseVersionRecord.version}: ${baseVersionRecord.parts
        .map((p) => `${p.name} (${p.widthMm}×${p.depthMm}×${p.heightMm} mm)`)
        .join(', ')}\n`
    : '';

  const filamentSetting = project.filament || 'auto';
  const filamentPromptLine =
    filamentSetting === 'auto'
      ? 'AUTO (scegli e consiglia tu il filamento migliore tra PLA, PETG, ABS, ASA, TPU, PETG-CF in base all’uso del pezzo e alla stampante!)'
      : `${filamentSetting} (scelto dall'utente — adatta giochi/pareti/brim a questo materiale e segnala eventuali incompatibilità con la stampante)`;

  // Detect if the user is directly answering an immediately preceding clarification question
  const lastPriorMsg = allPriorMessages[allPriorMessages.length - 1];
  const isAnsweringClarification = Boolean(
    lastPriorMsg && lastPriorMsg.role === 'assistant' && lastPriorMsg.clarification
  );
  let preClarificationUserMsg: ProjectRecord['messages'][number] | undefined;
  if (isAnsweringClarification) {
    for (let i = allPriorMessages.length - 2; i >= 0; i--) {
      if (allPriorMessages[i].role === 'user') {
        preClarificationUserMsg = allPriorMessages[i];
        break;
      }
    }
  }

  const clarificationAnswerBlock = isAnsweringClarification
    ? `\n⚠️ RISPOSTA DELL'UTENTE AL TUO CHIARIMENTO PRECEDENTE (VINCOLANTE):
- Richiesta originale dell'utente prima del chiarimento: ${preClarificationUserMsg?.text || '(vedi cronologia)'}
- Domanda che avevi appena posto: ${lastPriorMsg.clarification?.question || lastPriorMsg.text}
- Risposta scelta/scritta dall'utente: ${userMessage}
REGOLA OBBLIGATORIA: l'utente HA GIÀ RISPOSTO al tuo dubbio. NON chiedere ulteriori chiarimenti e NON ripetere mai la domanda. Applica subito la scelta dell'utente alla richiesta originale e procedi immediatamente con la modellazione!\n`
    : '';

  const citedVersionsBlock =
    citedVersions.length > 0
      ? `\n🔍 VERSIONI PRECEDENTI CITATE ESPLICITAMENTE DALL'UTENTE (${citedVersions
          .map((v) => `v${v.version}`)
          .join(', ')}):\n${citedVersions
          .map((cv) => {
            const assistantMsgIdx = allPriorMessages.findIndex(
              (m) => m.role === 'assistant' && m.version === cv.version
            );
            const assistantMsg = assistantMsgIdx >= 0 ? allPriorMessages[assistantMsgIdx] : undefined;
            const triggerUserMsg =
              assistantMsgIdx > 0
                ? allPriorMessages
                    .slice(0, assistantMsgIdx)
                    .reverse()
                    .find((m) => m.role === 'user')
                : undefined;
            const partsDetail = cv.parts
              .map((p) => `${p.name} (${p.widthMm}×${p.depthMm}×${p.heightMm} mm)`)
              .join(', ');
            return [
              `--- DETTAGLIO VERSIONE v${cv.version}${cv.parentVersion ? ` (derivata da v${cv.parentVersion})` : ''} ---`,
              `Parti in v${cv.version}: ${partsDetail || 'nessuna'}`,
              triggerUserMsg ? `Richiesta utente per v${cv.version}: "${triggerUserMsg.text.slice(0, 400)}"` : '',
              assistantMsg ? `Riepilogo consegna v${cv.version}: "${assistantMsg.text.slice(0, 500)}"` : '',
              cv.code ? `Codice / Ricetta completa di v${cv.version}:\n\`\`\`python\n${cv.code}\n\`\`\`` : '',
            ]
              .filter(Boolean)
              .join('\n');
          })
          .join('\n\n')}\n`
      : '';

  const refModels = loadProjectReferenceModels(project.id);
  const refModelsBlock =
    refModels.length > 0
      ? `\nMODELLI 3D DI RIFERIMENTO ALLEGATI (.3MF / .STL — PASSIVI):\n${refModels
          .map((rm, idx) => {
            const insp = rm.inspection;
            if (!insp) return `- [3D ${idx + 1}] ${rm.originalName}`;
            const partsStr = Array.isArray(insp.parts)
              ? (insp.parts as Array<Record<string, unknown>>)
                  .map(
                    (p) =>
                      `${String(p.name)} (Z=${p.relMinZ}..${p.relMaxZ}mm, h=${p.heightMm}mm${
                        p.extruder ? `, estrusore=${p.extruder}` : ''
                      })`
                  )
                  .join('; ')
              : '';
            return `- [3D ${idx + 1}] ${rm.originalName}: ${insp.widthMm}×${insp.depthMm}×${insp.heightMm} mm · ${insp.partCount} parti · ${insp.extruderCount} estrusori${
              insp.looksLikeFlushInlay
                ? ` · STRUTTURA EMBEDDED/FLUSH INLAY (profondità intarsio ~${insp.detectedInlayDepthMm ?? 0.4} mm)`
                : ''
            }${partsStr ? ` · Dettaglio: ${partsStr}` : ''}`;
          })
          .join('\n')}\n`
      : '';

  const skillDirectiveBlock = buildSkillDirective(userMessage);

  const initialPrompt = `PIATTO STAMPANTE TARGET: ${project.bedMm.x} × ${project.bedMm.y} mm
FILAMENTO SELEZIONATO: ${filamentPromptLine}
IMMAGINI DI RIFERIMENTO ORIGINALI: ${allRefImages.length} | MODELLI 3D DI RIFERIMENTO: ${refModels.length} | SCHEDA 4 VISTE ATTUALE ALLEGATA: ${
    attachedCurrentRender ? `SÌ (v${baseVersionRecord?.version})` : 'NO'
  }
${versionsChangelogBlock}${paramsBlock}${historyBlock}${currentCodeBlock}${citedVersionsBlock}${refModelsBlock}${clarificationAnswerBlock}${skillDirectiveBlock}
NUOVO MESSAGGIO DELL'UTENTE:
${userMessage}

Procedi seguendo rigorosamente il workflow ingegneristico (${
    baseVersionRecord?.code
      ? `modifica chirurgica del codice di v${baseVersionRecord.version} preservando tutto ciò che non è stato chiesto di cambiare → `
      : ''
  }compile_build123d → inspect_printability_and_fit → render_inspection_sheet e verifica visiva → finish_and_deliver).`;

  initialParts.push({ text: initialPrompt });

  const contents: Content[] = [{ role: 'user', parts: initialParts }];
  const toolTrace: AgentToolTraceItem[] = [];
  const candidateModels = Array.from(
    new Set([
      AGENT_MODEL_PRIMARY,
      'gemini-3-flash-preview',
      AGENT_MODEL_FALLBACK,
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
    ])
  );
  let activeModelIdx = 0;
  let modelUsed = candidateModels[0];

  onEvent({ type: 'status', message: `Agente CAD avviato (${modelUsed})...` });

  let finishedDelivery:
    | {
        title: string;
        summary: string;
        parameters: Array<{ label: string; valueMm: number }>;
        printNotes: string[];
        printProfile?: PrintProfileRecommendation;
      }
    | undefined;
  let clarificationReq:
    | { question: string; reason?: string; options?: string[] }
    | undefined;
  let finalTextFallback = '';

  for (let step = 1; step <= maxSteps; step++) {
    if (signal?.aborted) break;
    onEvent({
      type: 'status',
      step,
      message: `Passo ${step}/${maxSteps} — Ragionamento e decisione tool...`,
    });

    // Call Gemini with automatic model fallback on 404/429/503
    // Hard-guard: when the user just answered a clarification, strip ask_user_clarification
    // from the tool list so the model CANNOT loop on the same question!
    const activeToolDeclarations = isAnsweringClarification
      ? AGENT_TOOL_DECLARATIONS.filter((t) => t.name !== 'ask_user_clarification')
      : AGENT_TOOL_DECLARATIONS;

    let response;
    while (true) {
      modelUsed = candidateModels[activeModelIdx];
      try {
        const config: Record<string, unknown> = {
          systemInstruction: AGENT_SYSTEM_INSTRUCTION,
          temperature: 0.15,
          tools: [{ functionDeclarations: activeToolDeclarations }],
        };
        if (/gemini-3/i.test(modelUsed)) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.MEDIUM };
        } else if (/gemini-2\.5/i.test(modelUsed)) {
          config.thinkingConfig = { thinkingBudget: 4096 };
        }

        response = await withTimeout(
          ai.models.generateContent({
            model: modelUsed,
            contents,
            config: config as never,
          }),
          75_000,
          modelUsed,
          signal
        );
        break;
      } catch (err) {
        if (signal?.aborted) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        const canFallback =
          activeModelIdx < candidateModels.length - 1 &&
          /timeout|not found|404|429|quota|rate limit|resource_exhausted|overloaded|503|fetch failed|aborted/i.test(
            msg
          );
        if (canFallback) {
          activeModelIdx++;
          onEvent({
            type: 'status',
            step,
            message: `Fallback automatico a ${candidateModels[activeModelIdx]}...`,
          });
          continue;
        }
        throw err;
      }
    }

    const candidate = response.candidates?.[0];
    const modelContent = candidate?.content;
    if (!modelContent || !modelContent.parts || modelContent.parts.length === 0) {
      throw new Error('Risposta vuota ricevuta dal modello Gemini durante il ciclo agentico.');
    }

    // Preserve exact model turn (including thought signatures for Gemini 3 tool calls!)
    contents.push(modelContent);

    const textParts = modelContent.parts
      .filter((p) => typeof p.text === 'string' && p.text.trim() && !p.thought)
      .map((p) => p.text!.trim());

    if (textParts.length > 0) {
      finalTextFallback = textParts.join('\n');
      onEvent({ type: 'thought', step, message: finalTextFallback });
    }

    const functionCalls = modelContent.parts
      .filter((p) => p.functionCall)
      .map((p) => p.functionCall!);

    if (functionCalls.length === 0) {
      // If model verified the render and wrote plain text without calling finish_and_deliver, nudge once so structured metadata is populated
      if (runCtx.hasCompiled && runCtx.hasInspected && runCtx.hasRendered && step < maxSteps) {
        contents.push({
          role: 'user',
          parts: [
            {
              text: 'Perfetto! Ora chiama lo strumento `finish_and_deliver` per registrare titolo, riepilogo, parametri dimensionali chiave e note di stampa strutturate.',
            },
          ],
        });
        continue;
      }
      break;
    }

    const responseParts: Part[] = [];
    let shouldStop = false;

    for (const call of functionCalls) {
      const toolName = call.name || 'unknown_tool';
      const callArgs = (call.args || {}) as Record<string, unknown>;
      const t0 = Date.now();

      onEvent({
        type: 'tool_start',
        step,
        tool: toolName,
        message: describeToolStart(toolName, callArgs),
      });

      const execRes = await executeAgentTool(toolName, callArgs, runCtx);
      const durationMs = Date.now() - t0;

      const traceItem: AgentToolTraceItem = {
        id: `t_${step}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        step,
        tool: toolName,
        ok: execRes.ok,
        summary: execRes.summary,
        durationMs,
        renderUrl: execRes.renderUrl,
      };
      toolTrace.push(traceItem);

      onEvent({
        type: 'tool_result',
        step,
        tool: toolName,
        ok: execRes.ok,
        summary: execRes.summary,
        durationMs,
        renderUrl: execRes.renderUrl,
      });

      responseParts.push({
        functionResponse: {
          name: toolName,
          id: call.id,
          response: execRes.responsePayload,
        },
      });

      // Inject 4-panel PNG directly into the user turn so Gemini Vision inspects its own work!
      if (execRes.injectedImageBase64) {
        responseParts.push({
          inlineData: {
            data: execRes.injectedImageBase64,
            mimeType: 'image/png',
          },
        });
        responseParts.push({
          text: 'ISPEZIONE VISIVA OBBLIGATORIA SULLA SCHEDA A 4 VISTE QUI SOPRA: 1) Nel pannello 3 (Sezione Trasversale X-Z), CONTA UNA PER UNA tutte le scanalature/fori su OGNI parte da sinistra a destra e verifica che NON ci siano blocchi piatti, sporgenze indesiderate al centro (X=0) o canali mancanti! 2) Nel pannello 4 (Vista Laterale Y-Z), verifica che maniglie/sponde siano centrate e che ogni parte poggi su Z=0. 3) Nel pannello 2 (Pianta X-Y), verifica simmetria e quote. Se rilevi ANCHE UN SOLO DIFETTO, correggi subito con compile_build123d e ri-renderizza; se è perfetto al 100%, chiama finish_and_deliver.',
        });
      }

      if (execRes.stopReason === 'clarification' && execRes.clarification) {
        clarificationReq = execRes.clarification;
        shouldStop = true;
      } else if (execRes.stopReason === 'delivered' && execRes.delivery) {
        finishedDelivery = execRes.delivery;
        shouldStop = true;
      }
    }

    contents.push({ role: 'user', parts: responseParts });

    if (shouldStop) {
      break;
    }

    // Gentle nudge on penultimate step so the agent finishes cleanly inside budget
    if (step === maxSteps - 1 && runCtx.hasCompiled && runCtx.hasInspected && runCtx.hasRendered) {
      contents.push({
        role: 'user',
        parts: [
          {
            text: 'Questo è l’ultimo passo disponibile: se la geometria verificata è corretta, chiama subito finish_and_deliver.',
          },
        ],
      });
    }
  }

  project.modelUsed = modelUsed;

  if (clarificationReq) {
    project.messages.push({
      id: `a_${Date.now()}`,
      role: 'assistant',
      text: clarificationReq.question,
      timestamp: Date.now(),
      clarification: clarificationReq,
      toolTrace,
    });
    saveProject(project);
    onEvent({
      type: 'clarification',
      clarification: clarificationReq,
      project,
    });
    return project;
  }

  // Persist new compiled version if build123d ran successfully during this turn
  if (runCtx.hasCompiled && runCtx.latestCode && runCtx.latestParts.length > 0) {
    project.currentVersion = nextVersion;
    project.versions.push({
      version: nextVersion,
      parentVersion: baseVersionRecord?.version,
      note: userMessage.replace(/\s+/g, ' ').trim().slice(0, 100),
      createdAt: Date.now(),
      code: runCtx.latestCode,
      parts: runCtx.latestParts,
      combinedStlUrl: runCtx.latestCombinedStlUrl,
      combinedStepUrl: runCtx.latestCombinedStepUrl,
      inspection: runCtx.latestInspection ?? null,
      renderUrl: runCtx.latestRenderUrl,
    });
  }

  if (finishedDelivery) {
    project.title = finishedDelivery.title || project.title;
    project.summary = finishedDelivery.summary;
    project.parameters = finishedDelivery.parameters;
    project.printNotes = finishedDelivery.printNotes;
    if (finishedDelivery.printProfile) {
      project.printProfile = finishedDelivery.printProfile;
    }
  }

  const assistantSummary =
    finishedDelivery?.summary ||
    finalTextFallback ||
    (runCtx.hasCompiled
      ? `Modello CAD compilato (${runCtx.latestParts.map((p) => `${p.name}: ${p.widthMm}×${p.depthMm}×${p.heightMm} mm`).join(', ')}).`
      : 'Elaborazione completata.');

  project.messages.push({
    id: `a_${Date.now()}`,
    role: 'assistant',
    text: assistantSummary,
    timestamp: Date.now(),
    toolTrace,
    renderUrl: runCtx.latestRenderUrl,
    version: runCtx.hasCompiled ? nextVersion : undefined,
  });

  saveProject(project);
  onEvent({
    type: 'done',
    message: assistantSummary,
    renderUrl: runCtx.latestRenderUrl,
    project,
  });

  return project;
}

function describeToolStart(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case 'ask_user_clarification':
      return 'Preparazione domanda di chiarimento...';
    case 'lookup_standard_engineering':
      return `Consultazione standard meccanici (${String(args.query || 'tutti')})...`;
    case 'trace_image_to_3d':
      return `Vettorializzazione immagine → 3D (${String(args.part_name || 'Silhouette')}, ${String(args.width_mm || '?')} mm, spessore ${String(args.thickness_mm || 2)} mm)...`;
    case 'compile_build123d':
      return args.change_note
        ? `Compilazione B-Rep build123d: ${String(args.change_note)}`
        : 'Compilazione solido B-Rep (build123d / OpenCASCADE) + export STL & STEP...';
    case 'inspect_printability_and_fit':
      return 'Verifica watertight/manifold, sbalzi FDM e tolleranze accoppiamento...';
    case 'render_inspection_sheet':
      return args.part_name
        ? `Rendering scheda 4 viste per ${String(args.part_name)}...`
        : 'Rendering scheda ingegneristica a 4 viste (Iso, Pianta, Sezione XZ, Laterale)...';
    case 'finish_and_deliver':
      return 'Finalizzazione e consegna progetto verificato...';
    default:
      return `Esecuzione tool ${tool}...`;
  }
}
