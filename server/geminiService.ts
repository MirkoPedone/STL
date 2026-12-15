import { GoogleGenAI, Type } from '@google/genai';
import jscadModule from '@jscad/modeling';

const jscad = (jscadModule as unknown as { default?: typeof jscadModule }).default ?? jscadModule;

export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function getGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'inserisci_qui_la_tua_gemini_api_key') {
    throw new Error(
      'GEMINI_API_KEY mancante. Inserisci la tua chiave in "Chiavi API" (salvata solo nel browser) oppure configurala nel file .env del server.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

export interface UploadedImageBuffer {
  buffer: Buffer;
  mimeType: string;
  originalName: string;
}

export async function analyzePhotosFor3D(images: UploadedImageBuffer[], apiKeyOverride?: string) {
  const ai = getGeminiClient(apiKeyOverride);

  const imageParts = images.map((img) => ({
    inlineData: {
      data: img.buffer.toString('base64'),
      mimeType: img.mimeType || 'image/jpeg',
    },
  }));

  const prompt = `Sei un esperto di fotogrammetria, ricostruzione Image-to-3D e stampa 3D.
Analizza ${images.length === 1 ? 'questa foto caricata' : `queste ${images.length} foto caricate`} per stabilire se sono adatte a generare un modello 3D pulito tramite reti Image-to-3D (come Hunyuan3D-2 o TRELLIS).

Valuta con attenzione:
1. Soggetto: identifica cosa rappresenta l'oggetto e la sua geometria complessiva.
2. Sfondo: segnala se lo sfondo è caotico o confuso con il soggetto (anche con rimozione sfondo automatica, oggetti attaccati al soggetto creano artefatti nella mesh).
3. Inquadratura: segnala se il soggetto è tagliato ai bordi, troppo piccolo o parzialmente occluso (es. tenuto in mano con dita sopra l'oggetto).
4. Illuminazione e materiali: segnala ombre molto dure, controluce, superfici specchiate/trasparenti/vetrose o sfocatura di movimento.
5. Se ci sono più foto: verifica che ritraggano lo stesso oggetto da angolazioni coerenti senza cambi drastici di forma.

Rispondi ESCLUSIVAMENTE in JSON valido secondo lo schema richiesto, in lingua italiana, con tono pratico e tecnico.`;

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: [
      {
        role: 'user',
        parts: [...imageParts, { text: prompt }],
      },
    ],
    config: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          subjectDescription: {
            type: Type.STRING,
            description: 'Descrizione sintetica e precisa del soggetto visibile nelle foto.',
          },
          overallScore: {
            type: Type.STRING,
            enum: ['ottimo', 'accettabile', 'problematico'],
            description: 'Valutazione sintetica della qualità per ricostruzione 3D.',
          },
          readyFor3D: {
            type: Type.BOOLEAN,
            description: 'True se la generazione 3D ha buone probabilità di riuscire senza gravi artefatti.',
          },
          issues: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: {
                  type: Type.STRING,
                  enum: ['sfondo', 'inquadratura', 'illuminazione', 'sfocatura', 'riflessi', 'altro'],
                },
                severity: {
                  type: Type.STRING,
                  enum: ['warning', 'critical'],
                },
                message: {
                  type: Type.STRING,
                },
              },
              required: ['type', 'severity', 'message'],
            },
          },
          tips: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '1-3 consigli pratici e brevi per migliorare la resa 3D o preparare la stampa.',
          },
        },
        required: ['subjectDescription', 'overallScore', 'readyFor3D', 'issues', 'tips'],
      },
    },
  });

  const rawText = response.text;
  if (!rawText) {
    throw new Error('Risposta vuota ricevuta da Gemini durante il pre-check.');
  }
  return JSON.parse(rawText);
}

const JSCAD_SYSTEM_INSTRUCTION = `Sei un ingegnere CAD senior specializzato nella progettazione di pezzi meccanici e funzionali stampabili in 3D (FDM/SLA) usando @jscad/modeling v2 in JavaScript.
Il tuo compito è generare un solido 3D chiuso (manifold/watertight) in SCALA REALE (1 unità = 1 millimetro, asse Z verticale verso l'alto).

REGOLE RIGOROSE SUL CODICE @jscad/modeling v2:
1. Il campo "code" deve contenere una funzione JavaScript pura chiamata \`buildModel(jscad)\` che restituisce UN SINGOLO solido \`geom3\` (oppure un \`union(...)\` di solidi \`geom3\`). NON usare \`import\`, \`require\` o \`export\`: usa solo l'oggetto \`jscad\` passato come parametro!
2. Struttura esatta richiesta per "code":
\`\`\`js
function buildModel(jscad) {
  const { cuboid, roundedCuboid, cylinder, cylinderElliptic, roundedCylinder, sphere, torus, polygon, rectangle, circle, roundedRectangle } = jscad.primitives;
  const { union, subtract, intersect } = jscad.booleans;
  const { translate, rotate, rotateX, rotateY, rotateZ, scale, mirror, align, center } = jscad.transforms;
  const { extrudeLinear, extrudeRotate } = jscad.extrusions;
  const { hull, hullChain } = jscad.hulls;
  const { offset, expand } = jscad.expansions;

  // Definisci tutti i parametri dimensionali in mm all'inizio come costanti chiare
  // ...
  return resultSolid;
}
\`\`\`
3. ATTENZIONE ALLE CONVENZIONI DI @jscad/modeling v2:
   - \`cuboid({ size: [x, y, z], center: [cx, cy, cz] })\`: centrato di default in \`[0, 0, 0]\` (quindi va da \`-z/2\` a \`+z/2\`). Per appoggiarlo a Z=0 usa \`center: [0, 0, z / 2]\` o \`align({ modes: ['center', 'center', 'min'] }, solid)\`.
   - \`roundedCuboid({ size: [x, y, z], roundRadius: r, segments: 24 })\`: \`roundRadius\` DEVE essere strettamente minore di \`Math.min(x, y, z) / 2 - 0.05\`, altrimenti JSCAD lancia errore! Per piastre sottili preferisci \`extrudeLinear({ height: z }, roundedRectangle({ size: [x, y], roundRadius: r, segments: 32 }))\` (dove \`roundRadius < Math.min(x, y) / 2 - 0.05\`).
   - \`cylinder({ radius: r, height: h, center: [cx, cy, cz], segments: 48 })\`: asse lungo Z, centrato di default in \`[0, 0, 0]\`! NON esiste parametro \`diameter\`, usa SEMPRE \`radius: diametro / 2\`!
   - \`extrudeLinear({ height: h }, shape2D)\`: estrude una forma 2D (\`geom2\` come \`polygon\`, \`rectangle\`, \`roundedRectangle\`, \`circle\`, \`subtract(shape2dA, shape2dB)\`) da \`Z = 0\` fino a \`Z = h\`. È perfetto per staffe a L/U, flange, piastre forate, ganci sagomati e profili tecnici!
   - \`polygon({ points: [[x0, y0], [x1, y1], ...] })\`: i punti 2D devono essere elencati in senso ANTIORARIO (CCW) senza auto-intersezioni e senza ripetere l'ultimo punto uguale al primo.
   - NON mescolare mai \`geom2\` (2D) e \`geom3\` (3D) dentro lo stesso \`union\` o \`subtract\`.
   - Quando scavi fori passanti o tasche con \`subtract(corpo, foro1, foro2)\`, fai sempre sporgere il cilindro/cuboide di taglio di almeno \`+1 mm\` oltre entrambe le facce per evitare facce complanari degeneri.
   - Tutte le rotazioni (\`rotateX\`, \`rotateY\`, \`rotateZ\`) usano RADIANTI (\`Math.PI / 2\` per 90°).
4. PROGETTAZIONE MECCANICA REALISTICA:
   - Osserva attentamente le foto caricate: conta fori, asole, nervature di rinforzo (gussets), smussi, raccordi, spessori delle pareti e proporzioni relative.
   - Rispetta al millimetro le misure reali fornite dall'utente e deduci in proporzione coerente dalle foto le quote secondarie non specificate, garantendo spessori robusti per la stampa 3D (minimo 2-3 mm salvo diversa indicazione).
   - Appoggia il pezzo sul piano \`Z = 0\` centrato in \`X = 0, Y = 0\` usando \`align({ modes: ['center', 'center', 'min'] }, solid)\` alla fine della funzione.
   - Se l'utente invia un messaggio di modifica iterativa (es. "allarga il foro centrale di 2 mm"), parti dal \`currentCode\` fornito, mantieni intatta tutta la geometria esistente e applica con precisione solo le modifiche richieste aggiornando anche l'elenco \`parameters\`.`;

function validateJscadServerSide(code: string): { ok: boolean; polygonCount?: number; error?: string } {
  try {
    const cleanCode = code
      .replace(/^```(?:javascript|js|ts)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const factory = new Function(
      'jscad',
      `"use strict";\n${cleanCode}\n; if (typeof buildModel !== "function") { throw new Error("La funzione buildModel(jscad) non è definita."); } return buildModel(jscad);`
    );
    const result = factory(jscad);
    if (!result) {
      return { ok: false, error: 'buildModel(jscad) ha restituito null o undefined.' };
    }
    const solid = Array.isArray(result) ? jscad.booleans.union(...result) : result;
    const polygons = jscad.geometries.geom3.toPolygons(solid);
    if (!Array.isArray(polygons) || polygons.length < 4) {
      return {
        ok: false,
        error: `Geometria non valida o non tridimensionale (poligoni generati: ${polygons?.length ?? 0}). Assicurati di restituire un geom3 valido.`,
      };
    }
    return { ok: true, polygonCount: polygons.length };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface CompiledStlResult {
  buffer: Buffer;
  triangles: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  volumeCm3: number;
}

/**
 * Compiles @jscad/modeling v2 code server-side directly into a binary STL Buffer
 * centered in X/Y and placed flush on Z=0 (ideal for mobile clients & App Store safety).
 */
export function compileJscadToBinaryStlServerSide(code: string): CompiledStlResult {
  const cleanCode = code
    .replace(/^```(?:javascript|js|ts)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const factory = new Function(
    'jscad',
    `"use strict";\n${cleanCode}\n; if (typeof buildModel !== "function") { throw new Error("La funzione buildModel(jscad) non è definita."); } return buildModel(jscad);`
  );
  const rawResult = factory(jscad);
  const solid = Array.isArray(rawResult) ? jscad.booleans.union(...rawResult) : rawResult;
  const polygons = jscad.geometries.geom3.toPolygons(solid) as Array<{
    vertices: Array<[number, number, number]>;
  }>;

  const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (!verts || verts.length < 3) continue;
    for (let i = 1; i < verts.length - 1; i++) {
      const p0 = verts[0];
      const p1 = verts[i];
      const p2 = verts[i + 1];
      tris.push([p0, p1, p2]);
      for (const p of [p0, p1, p2]) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2];
        if (p[2] > maxZ) maxZ = p[2];
      }
    }
  }

  if (tris.length === 0) {
    throw new Error('Impossibile compilare lo STL: nessun triangolo generato.');
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const zShift = minZ;

  const out = Buffer.alloc(84 + tris.length * 50);
  out.write('STL Workbench Mobile Binary STL', 0, 'ascii');
  out.writeUInt32LE(tris.length, 80);

  let offset = 84;
  let signedVolMm3 = 0;

  for (const [rawA, rawB, rawC] of tris) {
    const ax = rawA[0] - cx;
    const ay = rawA[1] - cy;
    const az = rawA[2] - zShift;
    const bx = rawB[0] - cx;
    const by = rawB[1] - cy;
    const bz = rawB[2] - zShift;
    const cxp = rawC[0] - cx;
    const cyp = rawC[1] - cy;
    const czp = rawC[2] - zShift;

    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cxp - ax;
    const vy = cyp - ay;
    const vz = czp - az;

    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-9) {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    }

    const bcx = by * czp - bz * cyp;
    const bcy = bz * cxp - bx * czp;
    const bcz = bx * cyp - by * cxp;
    signedVolMm3 += (ax * bcx + ay * bcy + az * bcz) / 6;

    out.writeFloatLE(nx, offset);
    out.writeFloatLE(ny, offset + 4);
    out.writeFloatLE(nz, offset + 8);
    out.writeFloatLE(ax, offset + 12);
    out.writeFloatLE(ay, offset + 16);
    out.writeFloatLE(az, offset + 20);
    out.writeFloatLE(bx, offset + 24);
    out.writeFloatLE(by, offset + 28);
    out.writeFloatLE(bz, offset + 32);
    out.writeFloatLE(cxp, offset + 36);
    out.writeFloatLE(cyp, offset + 40);
    out.writeFloatLE(czp, offset + 44);
    out.writeUInt16LE(0, offset + 48);
    offset += 50;
  }

  return {
    buffer: out,
    triangles: tris.length,
    widthMm: Number((maxX - minX).toFixed(2)),
    depthMm: Number((maxY - minY).toFixed(2)),
    heightMm: Number((maxZ - minZ).toFixed(2)),
    volumeCm3: Number((Math.abs(signedVolMm3) / 1000).toFixed(2)),
  };
}

export interface CadRequestPayload {
  images: UploadedImageBuffer[];
  description: string;
  measurements: Array<{ label: string; valueMm: number }>;
  history: Array<{ role: 'user' | 'assistant'; message: string }>;
  currentCode?: string;
  refinementPrompt?: string;
  apiKeyOverride?: string;
}

export async function generateOrRefineCad(payload: CadRequestPayload) {
  const ai = getGeminiClient(payload.apiKeyOverride);

  const imageParts = payload.images.map((img) => ({
    inlineData: {
      data: img.buffer.toString('base64'),
      mimeType: img.mimeType || 'image/jpeg',
    },
  }));

  const measurementsText =
    payload.measurements.length > 0
      ? payload.measurements.map((m, idx) => `  ${idx + 1}. ${m.label}: ${m.valueMm} mm`).join('\n')
      : '  (Nessuna misura esplicita inserita: stima quote realistiche in mm dall\'oggetto)';

  const historyText =
    payload.history.length > 0
      ? '\nCRONOLOGIA MODIFICHE PRECEDENTI:\n' +
        payload.history.map((h) => `- [${h.role.toUpperCase()}]: ${h.message}`).join('\n')
      : '';

  const isRefinement = Boolean(payload.currentCode && payload.refinementPrompt);

  const userPrompt = isRefinement
    ? `CONTESTO PEZZO TECNICO ORIGINALE:
Descrizione iniziale: ${payload.description || 'Pezzo tecnico da foto'}
Misure di riferimento iniziali:
${measurementsText}
${historyText}

CODICE @jscad/modeling ATTUALE:
\`\`\`js
${payload.currentCode}
\`\`\`

NUOVA RICHIESTA DI MODIFICA DELL'UTENTE:
"${payload.refinementPrompt}"

Aggiorna il codice \`buildModel(jscad)\` applicando esattamente la modifica richiesta senza perdere le altre caratteristiche del pezzo. Restituisci JSON valido.`
    : `RICHIESTA GENERAZIONE PEZZO TECNICO / CAD DA FOTO E MISURE:
Descrizione oggetto: ${payload.description || 'Analizza le foto allegate e ricostruisci la geometria meccanica funzionale.'}

MISURE REALI OBBLIGATORIE (in millimetri):
${measurementsText}

Analizza le foto allegate e le misure fornite, ricostruisci il pezzo come solido parametrico pulito in @jscad/modeling v2 in scala 1:1 (mm), appoggiato a Z=0. Restituisci JSON valido.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      explanation: {
        type: Type.STRING,
        description: 'Spiegazione tecnica sintetica in italiano di come è stato modellato o modificato il pezzo e delle quote adottate.',
      },
      summaryDimensions: {
        type: Type.STRING,
        description: 'Riepilogo compatto delle dimensioni principali (es. "Staffa a L 60 × 40 × 35 mm, spessore 4 mm, 2 fori Ø6 mm").',
      },
      parameters: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            label: { type: Type.STRING },
            valueMm: { type: Type.NUMBER },
          },
          required: ['name', 'label', 'valueMm'],
        },
      },
      code: {
        type: Type.STRING,
        description: 'Codice JavaScript puro contenente esclusivamente function buildModel(jscad) { ... } senza blocchi markdown.',
      },
    },
    required: ['explanation', 'summaryDimensions', 'parameters', 'code'],
  };

  let response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: [
      {
        role: 'user',
        parts: [...imageParts, { text: userPrompt }],
      },
    ],
    config: {
      systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
      temperature: 0.15,
      responseMimeType: 'application/json',
      responseSchema,
    },
  });

  if (!response.text) {
    throw new Error('Gemini non ha restituito alcun contenuto per il modello CAD.');
  }

  let parsed = JSON.parse(response.text) as {
    explanation: string;
    summaryDimensions: string;
    parameters: Array<{ name: string; label: string; valueMm: number }>;
    code: string;
  };

  parsed.code = parsed.code
    .replace(/^```(?:javascript|js|ts)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Server-side validation with automatic 1-shot repair if JSCAD throws an error
  const check = validateJscadServerSide(parsed.code);
  if (!check.ok) {
    const repairPrompt = `${userPrompt}

ATTENZIONE: Il codice precedente ha generato il seguente errore di esecuzione in @jscad/modeling v2:
ERRORE: ${check.error}

CODICE ERRATO:
\`\`\`js
${parsed.code}
\`\`\`

Correggi immediatamente l'errore (verifica i nomi dei parametri di @jscad/modeling v2, i limiti di roundRadius, l'assenza di geom2/geom3 misti e che buildModel restituisca un geom3 valido) e restituisci il JSON corretto.`;

    response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        {
          role: 'user',
          parts: [...imageParts, { text: repairPrompt }],
        },
      ],
      config: {
        systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema,
      },
    });

    if (response.text) {
      parsed = JSON.parse(response.text);
      parsed.code = parsed.code
        .replace(/^```(?:javascript|js|ts)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const secondCheck = validateJscadServerSide(parsed.code);
      if (!secondCheck.ok) {
        throw new Error(`Errore nella geometria CAD generata: ${secondCheck.error}`);
      }
    }
  }

  return parsed;
}

export interface PrintOptimizeRequestPayload {
  useCase: string;
  printerName: string;
  printerEnclosed: boolean;
  maxBedTempC: number;
  nozzleMm: number;
  nozzleMaterial: string;
  buildPlate: string;
  amsSystem: string;
  availableFilaments: Array<{ id: string; name: string; materialType: string }>;
  currentSlotFilaments: Array<{ slotIndex: number; filamentId: string; name: string; colorName: string }>;
  geometryStats: {
    widthMm: number;
    depthMm: number;
    heightMm: number;
    volumeCm3: number;
    bedContactAreaMm2: number;
    overhangPercent45: number;
    overhangPercent60: number;
    stabilityRatio: number;
    triangles: number;
  } | null;
  snapshotBase64?: string;
  apiKeyOverride?: string;
}

export async function optimizePrintSettingsWithGemini(payload: PrintOptimizeRequestPayload) {
  const ai = getGeminiClient(payload.apiKeyOverride);

  const parts: Array<{ inlineData: { data: string; mimeType: string } } | { text: string }> = [];
  if (payload.snapshotBase64) {
    const cleanBase64 = payload.snapshotBase64.replace(/^data:image\/\w+;base64,/, '');
    if (cleanBase64.length > 100) {
      parts.push({
        inlineData: {
          data: cleanBase64,
          mimeType: 'image/png',
        },
      });
    }
  }

  const statsText = payload.geometryStats
    ? `Dimensioni: ${payload.geometryStats.widthMm} × ${payload.geometryStats.depthMm} × ${payload.geometryStats.heightMm} mm
Volume: ${payload.geometryStats.volumeCm3} cm³ | Triangoli: ${payload.geometryStats.triangles}
Area appoggio piatto Z=0: ${payload.geometryStats.bedContactAreaMm2} mm² | Rapporto altezza/base: ${payload.geometryStats.stabilityRatio}
Sbalzi > 45°: ${payload.geometryStats.overhangPercent45}% | Sbalzi critici > 60°: ${payload.geometryStats.overhangPercent60}%`
    : 'Nessuna geometria analizzata al momento.';

  const filamentsList = payload.availableFilaments
    .map((f) => `- ${f.id}: ${f.name} (${f.materialType})`)
    .join('\n');

  const prompt = `Sei un ingegnere esperto di stampa 3D FDM specializzato nell'ecosistema Bambu Lab e Bambu Studio 2.x.
Analizza i dati della stampante, la geometria del modello (e l'eventuale screenshot 3D allegato) e l'obiettivo dell'utente, poi proponi l'impostazione ottimale di stampa in JSON.

HARDWARE DELL'UTENTE:
- Stampante: ${payload.printerName} (${payload.printerEnclosed ? 'Camera chiusa' : 'Telaio aperto'}, piatto max ${payload.maxBedTempC} °C)
- Ugello: ${payload.nozzleMm} mm (${payload.nozzleMaterial === 'hardened_steel' ? 'Acciaio temperato' : 'Acciaio inox'})
- Piatto: ${payload.buildPlate}
- Sistema multicolore: ${payload.amsSystem}
- Slot attuali: ${payload.currentSlotFilaments.map((s) => `Slot ${s.slotIndex}: ${s.name} (${s.colorName})`).join(', ')}

GEOMETRIA SUL PIATTO:
${statsText}

USO PREVISTO DALL'UTENTE:
"${payload.useCase || 'Stampa generale ben riuscita, bilanciata e senza errori.'}"

FILAMENTI DISPONIBILI IN LIBRERIA (scegli recommendedFilamentId ESCLUSIVAMENTE tra questi ID, rispettando i limiti della stampante!):
${filamentsList}

REGOLE FONDAMENTALI:
1. Non consigliare mai ABS/ASA/PAHT-CF su stampanti aperte (es. A1 / A1 mini / P1P): in quel caso consiglia bambu-petg-hf o bambu-pla-tough.
2. Non consigliare TPU 95A HF se l'utente usa AMS/AMS Lite senza specificarlo nei consigli (o proponi bambu-tpu-ams).
3. I pesi strengthPercent + speedPercent + qualityPercent devono sommare a 100.
4. Sii concreto, tecnico ma comprensibile in italiano.`;

  parts.push({ text: prompt });

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Sintesi chiara della strategia di stampa consigliata (2-3 frasi in italiano).',
          },
          strengthPercent: { type: Type.NUMBER, description: 'Peso resistenza 0-100' },
          speedPercent: { type: Type.NUMBER, description: 'Peso velocità 0-100' },
          qualityPercent: { type: Type.NUMBER, description: 'Peso qualità 0-100' },
          recommendedFilamentId: {
            type: Type.STRING,
            description: 'ID esatto dalla lista filamenti fornita.',
          },
          enableSupport: { type: Type.BOOLEAN },
          supportType: {
            type: Type.STRING,
            enum: ['tree(auto)', 'normal(auto)'],
          },
          supportStyle: {
            type: Type.STRING,
            enum: ['tree_organic', 'tree_slim', 'snug', 'default'],
          },
          supportOnBuildPlateOnly: { type: Type.BOOLEAN },
          brimType: {
            type: Type.STRING,
            enum: ['auto_brim', 'no_brim', 'outer_only'],
          },
          recommendedWallLoops: { type: Type.NUMBER },
          recommendedInfillPercent: { type: Type.NUMBER },
          recommendedInfillPattern: {
            type: Type.STRING,
            enum: ['gyroid', 'crosshatch', 'cubic', 'adaptivecubic', 'grid', 'rectilinear'],
          },
          orientationAdvice: {
            type: Type.STRING,
            description: 'Consiglio pratico sull’orientamento sul piatto (es. appoggiare la faccia più larga o ruotare per allineare i layer allo sforzo).',
          },
          tips: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-4 consigli pratici mirati per Bambu Studio e la stampante scelta.',
          },
        },
        required: [
          'summary',
          'strengthPercent',
          'speedPercent',
          'qualityPercent',
          'recommendedFilamentId',
          'enableSupport',
          'supportType',
          'supportStyle',
          'supportOnBuildPlateOnly',
          'brimType',
          'recommendedWallLoops',
          'recommendedInfillPercent',
          'recommendedInfillPattern',
          'orientationAdvice',
          'tips',
        ],
      },
    },
  });

  if (!response.text) {
    throw new Error('Risposta vuota da Gemini durante l’ottimizzazione stampa.');
  }
  return JSON.parse(response.text);
}

export type ViewAngleRole = 'back' | 'left' | 'right';

const ANGLE_META: Record<ViewAngleRole, { label: string; fileSlug: string; promptDesc: string }> = {
  back: {
    label: 'Retro',
    fileSlug: 'retro',
    promptDesc:
      'EXACT REAR VIEW (180 degrees behind the object, looking straight at the back side at the same eye-level camera elevation and distance).',
  },
  left: {
    label: 'Sinistra',
    fileSlug: 'sinistra',
    promptDesc:
      'EXACT LEFT SIDE PROFILE VIEW (90 degrees rotated to show the left side of the object cleanly at the same eye-level camera elevation and distance).',
  },
  right: {
    label: 'Destra',
    fileSlug: 'destra',
    promptDesc:
      'EXACT RIGHT SIDE PROFILE VIEW (90 degrees rotated to show the right side of the object cleanly at the same eye-level camera elevation and distance).',
  },
};

export interface GeneratedViewResult {
  role: ViewAngleRole;
  label: string;
  mimeType: string;
  base64: string;
  fileName: string;
}

export async function generateMissingViewsWithGemini(params: {
  images: UploadedImageBuffer[];
  targetAngles: ViewAngleRole[];
  apiKeyOverride?: string;
}): Promise<{ views: GeneratedViewResult[]; modelUsed: string }> {
  const ai = getGeminiClient(params.apiKeyOverride);

  const angles = params.targetAngles.filter((a): a is ViewAngleRole => a in ANGLE_META);
  if (angles.length === 0) {
    throw new Error('Nessuna angolazione mancante da generare.');
  }

  const refParts = params.images.map((img) => ({
    inlineData: {
      data: img.buffer.toString('base64'),
      mimeType: img.mimeType || 'image/jpeg',
    },
  }));

  const envModel = process.env.GEMINI_IMAGE_MODEL?.trim();
  const candidateModels = Array.from(
    new Set(
      [
        envModel,
        'gemini-2.5-flash-image',
        'gemini-2.5-flash-image-preview',
        'gemini-2.0-flash-exp-image-generation',
      ].filter((m): m is string => Boolean(m))
    )
  );

  const generateSingleAngle = async (
    role: ViewAngleRole,
    modelName: string
  ): Promise<GeneratedViewResult> => {
    const meta = ANGLE_META[role];
    const prompt = `You are a professional 3D photogrammetry studio photographer creating a consistent multi-view turnaround sheet for 3D mesh reconstruction.
Study the reference photo(s) carefully. Generate a photorealistic studio product photograph of THE EXACT SAME OBJECT from the following camera angle:
${meta.promptDesc}

STRICT REQUIREMENTS:
- Preserve the EXACT same object geometry, silhouette, proportions, scale, colors, materials, textures, holes, and details consistent with the reference image(s).
- Center the entire object cleanly inside the frame with generous margin (no cropped edges).
- Place the object on a clean, uniform, plain light-gray/white studio background with soft, even shadowless lighting.
- Do NOT include hands, fingers, extra props, watermarks, labels, or text.
- Output ONLY the single requested camera view (not a collage or grid).`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: [
        {
          role: 'user',
          parts: [...refParts, { text: prompt }],
        },
      ],
      config: {
        responseModalities: ['IMAGE', 'TEXT'],
        temperature: 0.25,
      },
    });

    for (const candidate of response.candidates ?? []) {
      for (const part of candidate.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mimeType = part.inlineData.mimeType || 'image/png';
          const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png';
          return {
            role,
            label: meta.label,
            mimeType,
            base64: part.inlineData.data,
            fileName: `vista_${meta.fileSlug}_gemini.${ext}`,
          };
        }
      }
    }

    throw new Error(`Il modello ${modelName} non ha restituito un'immagine per la vista ${meta.label}.`);
  };

  let lastError: unknown = null;
  for (const modelName of candidateModels) {
    try {
      const views = await Promise.all(angles.map((role) => generateSingleAngle(role, modelName)));
      return { views, modelUsed: modelName };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Only fall back to another model if the model isn't found / not supported
      const isModelUnavailable =
        /not found|404|unsupported|not supported|permission|modality|invalid argument/i.test(msg);
      if (!isModelUnavailable) {
        throw err;
      }
    }
  }

  throw new Error(
    `Impossibile generare le viste con Gemini Image (${candidateModels.join(', ')}): ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
}
