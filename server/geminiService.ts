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
