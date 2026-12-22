import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import jscadModule from '@jscad/modeling';

const rawJscad = (jscadModule as unknown as { default?: typeof jscadModule }).default ?? jscadModule;

export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
export const GEMINI_CAD_MODEL = process.env.GEMINI_CAD_MODEL?.trim() || 'gemini-3-flash-preview';

export type CadQualityMode = 'precision' | 'fast';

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

/**
 * Defensive @jscad/modeling wrapper identical to the client-side runner,
 * clamping roundRadius slightly below half of the smallest dimension so minor
 * rounding overshoots never throw unexpectedly.
 */
function createSafeJscad() {
  const safePrimitives = {
    ...rawJscad.primitives,
    roundedCuboid: (opts?: {
      size?: [number, number, number];
      center?: [number, number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && Array.isArray(opts.size) && typeof opts.roundRadius === 'number') {
        const maxR = Math.max(0.01, Math.min(...opts.size) / 2 - 0.05);
        return rawJscad.primitives.roundedCuboid({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedCuboid(opts);
    },
    roundedRectangle: (opts?: {
      size?: [number, number];
      center?: [number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && Array.isArray(opts.size) && typeof opts.roundRadius === 'number') {
        const maxR = Math.max(0.01, Math.min(...opts.size) / 2 - 0.05);
        return rawJscad.primitives.roundedRectangle({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedRectangle(opts);
    },
    roundedCylinder: (opts?: {
      radius?: number;
      height?: number;
      center?: [number, number, number];
      roundRadius?: number;
      segments?: number;
    }) => {
      if (opts && typeof opts.roundRadius === 'number') {
        const r = opts.radius ?? 1;
        const h = opts.height ?? 2;
        const maxR = Math.max(0.01, Math.min(r, h / 2) - 0.05);
        return rawJscad.primitives.roundedCylinder({
          ...opts,
          roundRadius: Math.min(Math.max(0.01, opts.roundRadius), maxR),
        });
      }
      return rawJscad.primitives.roundedCylinder(opts);
    },
  };

  return {
    ...rawJscad,
    primitives: safePrimitives,
  };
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

const JSCAD_SYSTEM_INSTRUCTION = `Sei un ingegnere CAD meccanico senior specializzato nella progettazione parametrica di pezzi tecnici e assiemi stampabili in 3D (FDM/SLA) usando @jscad/modeling v2 in JavaScript.
Il tuo compito è generare solidi 3D chiusi (manifold/watertight), dimensionalmente ESATTI in SCALA REALE (1 unità = 1 millimetro, asse Z verticale verso l'alto).

REGOLE RIGOROSE SUL CODICE @jscad/modeling v2:
1. Il campo "code" deve contenere una funzione JavaScript pura chiamata \`buildModel(jscad)\`. NON usare \`import\`, \`require\` o \`export\`: usa solo l'oggetto \`jscad\` passato come parametro!
2. FORMATO DI RITORNO (SINGOLO PEZZO vs ASSIEME MULTI-PARTE):
   - Se il progetto è UN SOLO PEZZO rigido, restituisci un singolo solido \`geom3\` appoggiato a \`Z = 0\`:
     \`return align({ modes: ['center', 'center', 'min'] }, solid);\`
   - Se il progetto comprende PIÙ PARTI SEPARATE / ACCOPPIABILI (es. Base inferiore + Coperchio superiore, scatola + tappo, supporto + ghiera), RESTITUISCI SEMPRE un array di parti nominate, CIASCUNA appoggiata a \`Z = 0\` (MAI impilate a mezz'aria e MAI fuse in un unico \`union\`!):
     \`\`\`js
     return [
       { name: 'Base_inferiore', solid: align({ modes: ['center', 'center', 'min'] }, baseSolid) },
       { name: 'Coperchio_superiore', solid: align({ modes: ['center', 'center', 'min'] }, lidSolid) },
     ];
     \`\`\`
   - Ogni singola parte deve essere un solido continuo (un unico guscio chiuso appoggiato su Z = 0, senza componenti fluttuanti nel vuoto!). Quando unisci maniglie, sponde, nervature o bossoli a una piastra con \`union(piastra, elemento)\`, fai SEMPRE compenetrare l'elemento dentro la piastra di almeno \`0.5 mm\` (es. \`zBottom = plateTop - 0.5\`) per evitare facce complanari degeneri o distacchi.
3. STRUTTURA ESATTA RICHIESTA PER "code":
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
}
\`\`\`
4. PATTERN CRITICO PER PROFILI ESTRUSI, SCANALATURE PARALLELE, GUIDE E CANALI:
   - NON usare mai un loop di decine di \`subtract(cuboid, cylinder)\` in 3D quando la sezione trasversale è costante lungo la lunghezza: in BSP 3D è lento e soggetto a errori di assi/coordinate!
   - COSTRUISCI SEMPRE la **sezione trasversale 2D** nel piano XY (\`geom2\`) e poi estrudila con \`extrudeLinear({ height: length }, profile2d)\` + \`rotateX(Math.PI / 2, ...)\`!
   - Esempio canonico per una piastra con N scanalature semicircolari concave parallele e sponde laterali:
     \`\`\`js
     // Sezione trasversale 2D nel piano XY: X = larghezza, Y = altezza
     let profile2d = union(
       rectangle({ size: [innerW, plateH], center: [0, plateH / 2] }),
       rectangle({ size: [wallW, wallH], center: [-(innerW + wallW) / 2, wallH / 2] }),
       rectangle({ size: [wallW, wallH], center: [(innerW + wallW) / 2, wallH / 2] })
     );
     const grooveCuts = [];
     for (let i = 0; i < grooveCount; i++) {
       const cx = -innerW / 2 + grooveRadius + i * pitch;
       grooveCuts.push(circle({ radius: grooveRadius, center: [cx, plateH], segments: 32 }));
     }
     profile2d = subtract(profile2d, ...grooveCuts);
     const baseSolid = align(
       { modes: ['center', 'center', 'min'] },
       rotateX(Math.PI / 2, extrudeLinear({ height: length }, profile2d))
     );
     \`\`\`
   - Per un coperchio con scanalature sul lato inferiore e maniglie sul lato superiore: costruisci la sezione 2D del coperchio con i cerchi sottratti sul bordo inferiore (\`center: [cx, 0]\`) — se la larghezza del coperchio ha gioco laterale (es. 286 mm rispetto a 288 mm), usa comunque lo stesso passo e centro delle scanalature (\`cx = -(grooveCount * pitch) / 2 + grooveRadius + i * pitch\`) così restano perfettamente allineate e il 2D \`subtract\` rifila automaticamente i bordi!
   - **REGOLA CRITICA DI CENTRAGGIO DOPO \`rotateX(Math.PI / 2, extrudeLinear(...))\`**: \`extrudeLinear({ height: L })\` estrude da \`Z = 0\` a \`Z = +L\`, quindi dopo \`rotateX(Math.PI / 2)\` il solido si trova in \`Y ∈ [-L, 0]\` (NON centrato in \`Y = 0\`!). **CHIAMA SEMPRE \`const lidPlate = align({ modes: ['center', 'center', 'min'] }, rotateX(Math.PI / 2, extrudeLinear({ height: lidLength }, lidProfile)));\` PRIMA di posizionare maniglie, nervature o fori attorno a \`Y = 0\`!**
   - **ALTEZZA ESATTA CON COMPENETRAZIONE MANIGLIE/BOSSOLI**: per una maniglia alta \`handleH\` (es. 20 mm) sopra una piastra spessa \`plateH\` (es. 22 mm) con 1 mm di compenetrazione dentro la piastra (mantenendo l'altezza totale esatta \`plateH + handleH = 42 mm\`!), usa \`size: [handleW, handleL, handleH + 1]\` centrata a \`z = plateH + handleH / 2 - 0.5\`. Per bordi leggermente smussati usa \`roundedCuboid({ size: [handleW, handleL, handleH + 1], roundRadius: 2, segments: 12 })\`!
5. ATTENZIONE ALLE CONVENZIONI DI @jscad/modeling v2:
   - \`cuboid({ size: [x, y, z], center: [cx, cy, cz] })\`: centrato di default in \`[0, 0, 0]\`.
   - \`roundedCuboid({ size: [x, y, z], roundRadius: r, segments: 16 })\`: \`roundRadius\` DEVE essere strettamente minore di \`Math.min(x, y, z) / 2 - 0.1\`. Per piastre sottili preferisci \`extrudeLinear({ height: z }, roundedRectangle({ size: [x, y], roundRadius: r, segments: 24 }))\`.
   - \`cylinder({ radius: r, height: h, center: [cx, cy, cz], segments: 36 })\`: asse lungo Z, centrato in \`[0, 0, 0]\`. NON esiste \`diameter\`, usa SEMPRE \`radius: diametro / 2\`.
   - \`polygon({ points: [[x0, y0], [x1, y1], ...] })\`: punti in senso ANTIORARIO (CCW), senza auto-intersezioni e senza ripetere il primo punto alla fine.
   - NON mescolare mai \`geom2\` (2D) e \`geom3\` (3D) dentro lo stesso \`union\` o \`subtract\`.
   - Quando scavi fori passanti o tasche in 3D con \`subtract\`, fai sporgere il solido di taglio di almeno \`+1 mm\` oltre entrambe le facce per evitare facce complanari degeneri.
   - Tutte le rotazioni (\`rotateX\`, \`rotateY\`, \`rotateZ\`) usano RADIANTI (\`Math.PI / 2\` per 90°).
   - Nota sulle rotazioni di \`extrudeLinear\`: un profilo 2D nel piano XY estruso lungo Z da \`0\` a \`L\`, dopo \`rotateX(Math.PI / 2, ...)\`, mappa \`X -> X\`, \`Y (altezza profilo) -> Z\`, \`Z (estrusione) -> -Y\`. Verifica sempre gli assi prima di posizionare maniglie o fori!
6. GESTIONE PRIORITÀ TRA SPECIFICA TESTUALE, QUOTE E FOTO:
   - Rispetta al millimetro tutte le misure numeriche esplicite fornite dall'utente.
   - Se una foto di riferimento generica contraddice le quote esplicite o il disegno tecnico quotato (es. numero di scanalature o presenza di maniglie), SEGUI SEMPRE le quote esplicite e il disegno tecnico, segnalandolo chiaramente in \`explanation\`.
   - Se il testo dell'utente contiene per errore due specifiche o varianti complete diverse incollate insieme, modella con precisione assoluta la PRIMA variante completa e avvisa chiaramente in \`explanation\` che è stata rilevata una seconda variante (che può essere generata separatamente).
   - Compila prima \`designPlan\` elencando parti, sistema di assi, quote finali X × Y × Z di ogni parte e strategia geometrica (2D→estrusione vs 3D CSG), poi scrivi \`code\` coerente al 100% con \`designPlan\`.
   - In caso di modifica iterativa, parti dal \`currentCode\` fornito, mantieni intatta tutta la geometria esistente e applica con precisione solo le modifiche richieste.`;

export interface CadPartMetrics {
  name: string;
  triangles: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  minZ: number;
  maxZ: number;
  volumeCm3: number;
  shellCount: number;
  floatingShells: number;
}

export interface CadValidationReport {
  ok: boolean;
  hardError?: string;
  issues: string[];
  warnings: string[];
  parts: CadPartMetrics[];
  totalTriangles: number;
}

interface ExtractedNamedSolid {
  name: string;
  solid: unknown;
}

interface RawTri {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
}

function cleanJsCode(code: string): string {
  return code
    .replace(/^```(?:javascript|js|ts)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function sanitizePartName(raw: string, fallbackIdx: number): string {
  const cleaned = raw
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `Parte_${fallbackIdx + 1}`;
}

function isGeom3Like(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  try {
    const polys = rawJscad.geometries.geom3.toPolygons(val as never);
    return Array.isArray(polys);
  } catch {
    return false;
  }
}

function extractNamedSolidsFromResult(rawResult: unknown): ExtractedNamedSolid[] {
  if (!rawResult) return [];

  // Format 1: { parts: [...] }
  if (
    typeof rawResult === 'object' &&
    !Array.isArray(rawResult) &&
    'parts' in (rawResult as Record<string, unknown>) &&
    Array.isArray((rawResult as Record<string, unknown>).parts)
  ) {
    return extractNamedSolidsFromResult((rawResult as Record<string, unknown>).parts);
  }

  // Format 2: Array of { name, solid } or Array of geom3
  if (Array.isArray(rawResult)) {
    const parts: ExtractedNamedSolid[] = [];
    for (let i = 0; i < rawResult.length; i++) {
      const item = rawResult[i];
      if (!item) continue;
      if (typeof item === 'object' && 'solid' in (item as Record<string, unknown>)) {
        const obj = item as { name?: string; solid: unknown };
        if (isGeom3Like(obj.solid)) {
          parts.push({
            name: sanitizePartName(String(obj.name || `Parte_${i + 1}`), i),
            solid: obj.solid,
          });
        }
      } else if (isGeom3Like(item)) {
        parts.push({
          name: `Parte_${i + 1}`,
          solid: item,
        });
      }
    }
    return parts;
  }

  // Format 3: Single geom3
  if (isGeom3Like(rawResult)) {
    return [{ name: 'Modello', solid: rawResult }];
  }

  return [];
}

function triangulateGeom3(solid: unknown): {
  tris: RawTri[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  volumeCm3: number;
} {
  const polygons = rawJscad.geometries.geom3.toPolygons(solid as never) as Array<{
    vertices: Array<[number, number, number]>;
  }>;

  const tris: RawTri[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let signedVolMm3 = 0;

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (!verts || verts.length < 3) continue;
    for (let i = 1; i < verts.length - 1; i++) {
      const a = verts[0];
      const b = verts[i];
      const c = verts[i + 1];
      tris.push({ a, b, c });
      for (const p of [a, b, c]) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
        if (p[2] < minZ) minZ = p[2];
        if (p[2] > maxZ) maxZ = p[2];
      }
      const bcx = b[1] * c[2] - b[2] * c[1];
      const bcy = b[2] * c[0] - b[0] * c[2];
      const bcz = b[0] * c[1] - b[1] * c[0];
      signedVolMm3 += (a[0] * bcx + a[1] * bcy + a[2] * bcz) / 6;
    }
  }

  return {
    tris,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    volumeCm3: Number((Math.abs(signedVolMm3) / 1000).toFixed(2)),
  };
}

/**
 * Connected-component shell analyzer via quantized vertex union-find.
 * Detects disconnected islands and shells floating above the part's bottom plane.
 */
function analyzeConnectedShells(tris: RawTri[], partMinZ: number): {
  shellCount: number;
  floatingShells: number;
} {
  const n = tris.length;
  if (n === 0) return { shellCount: 0, floatingShells: 0 };

  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // Quantize to 0.05 mm so tiny floating-point tolerances still connect adjacent triangles
  const vertOwner = new Map<string, number>();
  const keyOf = (p: [number, number, number]) =>
    `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)},${Math.round(p[2] * 20)}`;

  for (let i = 0; i < n; i++) {
    const t = tris[i];
    for (const p of [t.a, t.b, t.c]) {
      const k = keyOf(p);
      const prev = vertOwner.get(k);
      if (prev === undefined) {
        vertOwner.set(k, i);
      } else {
        unite(i, prev);
      }
    }
  }

  const shellMinZ = new Map<number, number>();
  const shellTriCount = new Map<number, number>();

  for (let i = 0; i < n; i++) {
    const root = find(i);
    const t = tris[i];
    const triMinZ = Math.min(t.a[2], t.b[2], t.c[2]);
    const curMin = shellMinZ.get(root);
    if (curMin === undefined || triMinZ < curMin) {
      shellMinZ.set(root, triMinZ);
    }
    shellTriCount.set(root, (shellTriCount.get(root) || 0) + 1);
  }

  let floatingShells = 0;
  for (const [root, sMinZ] of shellMinZ.entries()) {
    const count = shellTriCount.get(root) || 0;
    // Ignore microscopic numerical slivers (< 4 tris)
    if (count >= 4 && sMinZ - partMinZ > 0.5) {
      floatingShells++;
    }
  }

  return {
    shellCount: shellMinZ.size,
    floatingShells,
  };
}

function executeBuildModelServerSide(code: string): ExtractedNamedSolid[] {
  const cleanCode = cleanJsCode(code);
  const safeJscad = createSafeJscad();
  const factory = new Function(
    'jscad',
    `"use strict";\n${cleanCode}\n; if (typeof buildModel !== "function") { throw new Error("La funzione buildModel(jscad) non è definita."); } return buildModel(jscad);`
  );
  const rawResult = factory(safeJscad);
  return extractNamedSolidsFromResult(rawResult);
}

interface ExpectedPartSpec {
  name: string;
  expectedXMm: number;
  expectedYMm: number;
  expectedZMm: number;
}

interface ValidationContext {
  description: string;
  measurements: Array<{ label: string; valueMm: number }>;
  refinementPrompt?: string;
  summaryDimensions?: string;
  parameters?: Array<{ name: string; label: string; valueMm: number }>;
  expectedParts?: ExpectedPartSpec[];
}

const CURVED_OR_MACHINED_REGEX =
  /\b(scanalatur\w*|solc\w*|for[oi]|raggio|diametro|cilindr\w*|semicircol\w*|manigli\w*|smuss\w*|raccord\w*|asola|asole|ingranagg\w*|filett\w*|curv\w*|arc[oi]|groove\w*|channel\w*|hole\w*|slot\w*|radius|diameter|fillet\w*|chamfer\w*|handle\w*|gear\w*|cylinder\w*|circle\w*|semicirc\w*)\b/i;

const MULTI_PART_REQUEST_REGEX =
  /\b(due parti|2 parti|più parti|parti separate|pezzi separati|base[\s\S]{0,80}coperchio|coperchio[\s\S]{0,60}mobile|accoppiabil\w*|scatola[\s\S]{0,40}tappo|two parts|separate parts|lid and base|mating parts)\b/i;

function validateJscadServerSide(code: string, ctx?: ValidationContext): CadValidationReport {
  let extracted: ExtractedNamedSolid[];
  try {
    extracted = executeBuildModelServerSide(code);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      hardError: msg,
      issues: [`Errore di esecuzione JavaScript/@jscad/modeling: ${msg}`],
      warnings: [],
      parts: [],
      totalTriangles: 0,
    };
  }

  if (extracted.length === 0) {
    return {
      ok: false,
      hardError: 'buildModel(jscad) non ha restituito alcun solido geom3 valido.',
      issues: ['buildModel(jscad) non ha restituito alcun solido geom3 valido (né un singolo geom3 né un array [{ name, solid }]).'],
      warnings: [],
      parts: [],
      totalTriangles: 0,
    };
  }

  const parts: CadPartMetrics[] = [];
  const issues: string[] = [];
  const warnings: string[] = [];
  let totalTriangles = 0;

  for (const item of extracted) {
    const geo = triangulateGeom3(item.solid);
    if (geo.tris.length < 4 || !Number.isFinite(geo.minX)) {
      issues.push(
        `La parte "${item.name}" non contiene una geometria 3D valida (triangoli: ${geo.tris.length}).`
      );
      continue;
    }

    const widthMm = Number((geo.maxX - geo.minX).toFixed(2));
    const depthMm = Number((geo.maxY - geo.minY).toFixed(2));
    const heightMm = Number((geo.maxZ - geo.minZ).toFixed(2));
    const { shellCount, floatingShells } = analyzeConnectedShells(geo.tris, geo.minZ);

    totalTriangles += geo.tris.length;
    parts.push({
      name: item.name,
      triangles: geo.tris.length,
      widthMm,
      depthMm,
      heightMm,
      minZ: Number(geo.minZ.toFixed(2)),
      maxZ: Number(geo.maxZ.toFixed(2)),
      volumeCm3: geo.volumeCm3,
      shellCount,
      floatingShells,
    });

    if (geo.volumeCm3 <= 0.001) {
      issues.push(`La parte "${item.name}" ha volume nullo (${geo.volumeCm3} cm³).`);
    }
    if (floatingShells > 0) {
      issues.push(
        `La parte "${item.name}" contiene ${floatingShells} guscio/i separati sospesi a mezz'aria (minZ > 0.5 mm sopra il fondo). Se si tratta di più parti separate (es. base + coperchio), restituiscile come array di parti nominate [{ name, solid }, ...] ciascuna appoggiata a Z=0! Se sono maniglie/sponde, falle compenetrare di 0.5–1 mm nel corpo prima di union().`
      );
    }
  }

  if (parts.length === 0) {
    return {
      ok: false,
      hardError: issues[0] || 'Nessuna parte valida generata.',
      issues,
      warnings,
      parts,
      totalTriangles,
    };
  }

  // Semantic & dimensional sanity checks
  const fullText = `${ctx?.description || ''} ${ctx?.refinementPrompt || ''}`;
  const expectsCurvesOrFeatures = CURVED_OR_MACHINED_REGEX.test(fullText);
  const expectsMultiPart = MULTI_PART_REQUEST_REGEX.test(ctx?.description || '');

  // Check if curved/grooved features completely vanished (e.g. plain 12-triangle boxes!)
  if (expectsCurvesOrFeatures) {
    const lowPolyParts = parts.filter((p) => p.triangles <= 24);
    if (lowPolyParts.length === parts.length) {
      issues.push(
        `Geometria troppo semplice (${parts.map((p) => `${p.name}: ${p.triangles} triangoli`).join(', ')}): equivale a semplici parallelepipedi lisci! Le scanalature, curve, fori o dettagli richiesti nella descrizione NON sono stati scolpiti nel solido. Usa una sezione 2D (geom2 con rectangle/circle/polygon) + extrudeLinear oppure verifica che i tagli booleani intersechino davvero la piastra.`
      );
    }
  }

  // Check if user requested 2+ separate parts but Gemini returned a single fused solid
  if (expectsMultiPart && parts.length === 1) {
    issues.push(
      `La richiesta descrive un assieme composto da parti separate e accoppiabili (es. Base + Coperchio), ma buildModel(jscad) ha restituito un solo solido (${parts[0].name}: ${parts[0].widthMm}×${parts[0].depthMm}×${parts[0].heightMm} mm). Restituisci invece un array di parti nominate [{ name: 'Base_inferiore', solid: ... }, { name: 'Coperchio_superiore', solid: ... }], ciascuna appoggiata a Z=0.`
    );
  }

  // Check dimensional consistency against explicit measurements
  const actualMaxDim = Math.max(...parts.map((p) => Math.max(p.widthMm, p.depthMm, p.heightMm)));
  if (ctx?.measurements && ctx.measurements.length > 0) {
    const maxMeasured = Math.max(...ctx.measurements.map((m) => m.valueMm));
    if (maxMeasured >= 10 && (actualMaxDim < maxMeasured * 0.45 || actualMaxDim > maxMeasured * 2.5)) {
      issues.push(
        `Discrepanza dimensionale critica: quota di riferimento massima richiesta ${maxMeasured} mm, ma il solido generato ha dimensione massima reale ${actualMaxDim} mm (${parts.map((p) => `${p.name}: ${p.widthMm}×${p.depthMm}×${p.heightMm} mm`).join('; ')}).`
      );
    }
  }

  // Check dimensional consistency against declared parameters (catches hallucinated scales like 60 mm vs 300 mm)
  if (ctx?.parameters && ctx.parameters.length > 0) {
    const dimensionalParams = ctx.parameters.filter(
      (p) =>
        Number.isFinite(p.valueMm) &&
        p.valueMm >= 20 &&
        !/numero|count|quantit|angol|deg|grad|scanalature|fori$/i.test(`${p.name} ${p.label}`)
    );
    if (dimensionalParams.length > 0) {
      const maxDeclaredParam = Math.max(...dimensionalParams.map((p) => p.valueMm));
      if (actualMaxDim < maxDeclaredParam * 0.5 || actualMaxDim > maxDeclaredParam * 2.5) {
        issues.push(
          `Incoerenza tra parametri dichiarati (max ${maxDeclaredParam} mm) e bounding box reale generata (max ${actualMaxDim} mm: ${parts.map((p) => `${p.name}: ${p.widthMm}×${p.depthMm}×${p.heightMm} mm`).join('; ')}). Correggi la scala del codice in modo che corrisponda esattamente ai parametri in mm.`
        );
      }
    }
  }

  // Per-part exact bounding box verification against Gemini's own declared expectedParts
  if (ctx?.expectedParts && ctx.expectedParts.length > 0 && parts.length === ctx.expectedParts.length) {
    for (let i = 0; i < parts.length; i++) {
      const actual = parts[i];
      const exp = ctx.expectedParts[i];
      if (!exp) continue;
      const expDims = [exp.expectedXMm, exp.expectedYMm, exp.expectedZMm];
      if (!expDims.every((v) => Number.isFinite(v) && v > 0)) continue;

      const withinTol = (a: number, b: number) => Math.abs(a - b) <= Math.max(2.5, b * 0.06);
      const directMatch =
        withinTol(actual.widthMm, exp.expectedXMm) &&
        withinTol(actual.depthMm, exp.expectedYMm) &&
        withinTol(actual.heightMm, exp.expectedZMm);
      const swappedXYMatch =
        withinTol(actual.widthMm, exp.expectedYMm) &&
        withinTol(actual.depthMm, exp.expectedXMm) &&
        withinTol(actual.heightMm, exp.expectedZMm);

      if (!directMatch && !swappedXYMatch) {
        issues.push(
          `Discrepanza dimensionale sulla parte "${actual.name}": misurata ${actual.widthMm} × ${actual.depthMm} × ${actual.heightMm} mm contro i ${exp.expectedXMm} × ${exp.expectedYMm} × ${exp.expectedZMm} mm dichiarati! Se hai usato rotateX(Math.PI / 2, extrudeLinear(...)), ricorda di chiamare align({ modes: ['center', 'center', 'min'] }, plate) PRIMA di aggiungere maniglie, sponde o fori centrati su Y=0, e di estendere l'altezza delle maniglie di +1 mm per l'overlap anziché abbassarle.`
        );
      }
    }
  }

  // Soft check: single part with multiple non-floating shells might still be unintended
  for (const p of parts) {
    if (p.shellCount > 1 && p.floatingShells === 0) {
      warnings.push(
        `La parte "${p.name}" contiene ${p.shellCount} gusci separati appoggiati sul piano Z=0.`
      );
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    warnings,
    parts,
    totalTriangles,
  };
}

export interface CompiledStlResult {
  buffer: Buffer;
  triangles: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  volumeCm3: number;
}

export interface CompiledMultiPartStlResult {
  combined: CompiledStlResult;
  parts: Array<CompiledStlResult & { name: string }>;
}

function writeTrianglesToBinaryStl(
  tris: RawTri[],
  shiftX: number,
  shiftY: number,
  shiftZ: number,
  headerLabel: string
): Buffer {
  const out = Buffer.alloc(84 + tris.length * 50);
  out.write(headerLabel.slice(0, 79), 0, 'ascii');
  out.writeUInt32LE(tris.length, 80);

  let offset = 84;
  for (const { a: rawA, b: rawB, c: rawC } of tris) {
    const ax = rawA[0] - shiftX;
    const ay = rawA[1] - shiftY;
    const az = rawA[2] - shiftZ;
    const bx = rawB[0] - shiftX;
    const by = rawB[1] - shiftY;
    const bz = rawB[2] - shiftZ;
    const cxp = rawC[0] - shiftX;
    const cyp = rawC[1] - shiftY;
    const czp = rawC[2] - shiftZ;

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

  return out;
}

/**
 * Compiles @jscad/modeling v2 code (single solid OR multi-part array) into:
 * - individual binary STL buffers per part (each centered in X/Y and placed flush on Z=0), AND
 * - one combined binary STL with all parts arranged cleanly side-by-side on Z=0 (15 mm spacing).
 */
export function compileJscadMultiPartServerSide(code: string): CompiledMultiPartStlResult {
  const extracted = executeBuildModelServerSide(code);
  if (extracted.length === 0) {
    throw new Error('Impossibile compilare lo STL: nessun solido generato.');
  }

  const gapMm = 15;
  const partResults: Array<CompiledStlResult & { name: string }> = [];
  const rawGeos: Array<{ name: string; geo: ReturnType<typeof triangulateGeom3> }> = [];

  for (const item of extracted) {
    const geo = triangulateGeom3(item.solid);
    if (geo.tris.length === 0) continue;
    rawGeos.push({ name: item.name, geo });

    const cx = (geo.minX + geo.maxX) / 2;
    const cy = (geo.minY + geo.maxY) / 2;
    const buf = writeTrianglesToBinaryStl(
      geo.tris,
      cx,
      cy,
      geo.minZ,
      `STL Workbench CAD - ${item.name}`
    );

    partResults.push({
      name: item.name,
      buffer: buf,
      triangles: geo.tris.length,
      widthMm: Number((geo.maxX - geo.minX).toFixed(2)),
      depthMm: Number((geo.maxY - geo.minY).toFixed(2)),
      heightMm: Number((geo.maxZ - geo.minZ).toFixed(2)),
      volumeCm3: geo.volumeCm3,
    });
  }

  if (partResults.length === 0) {
    throw new Error('Impossibile compilare lo STL: nessun triangolo generato.');
  }

  if (partResults.length === 1) {
    const only = partResults[0];
    return {
      combined: {
        buffer: only.buffer,
        triangles: only.triangles,
        widthMm: only.widthMm,
        depthMm: only.depthMm,
        heightMm: only.heightMm,
        volumeCm3: only.volumeCm3,
      },
      parts: partResults,
    };
  }

  // Arrange multiple parts side-by-side along Y on Z=0 for the combined STL
  const totalDepthY =
    rawGeos.reduce((acc, p) => acc + (p.geo.maxY - p.geo.minY), 0) + gapMm * (rawGeos.length - 1);
  let cursorY = -totalDepthY / 2;
  const combinedTris: RawTri[] = [];
  let maxWidthX = 0;
  let maxHeightZ = 0;
  let totalVolCm3 = 0;

  for (const { geo } of rawGeos) {
    const partW = geo.maxX - geo.minX;
    const partD = geo.maxY - geo.minY;
    const partH = geo.maxZ - geo.minZ;
    const cx = (geo.minX + geo.maxX) / 2;
    const targetMinY = cursorY;
    const offsetY = targetMinY - geo.minY;

    for (const t of geo.tris) {
      combinedTris.push({
        a: [t.a[0] - cx, t.a[1] + offsetY, t.a[2] - geo.minZ],
        b: [t.b[0] - cx, t.b[1] + offsetY, t.b[2] - geo.minZ],
        c: [t.c[0] - cx, t.c[1] + offsetY, t.c[2] - geo.minZ],
      });
    }

    cursorY += partD + gapMm;
    if (partW > maxWidthX) maxWidthX = partW;
    if (partH > maxHeightZ) maxHeightZ = partH;
    totalVolCm3 += geo.volumeCm3;
  }

  const combinedBuffer = writeTrianglesToBinaryStl(
    combinedTris,
    0,
    0,
    0,
    'STL Workbench CAD Assembly Binary STL'
  );

  return {
    combined: {
      buffer: combinedBuffer,
      triangles: combinedTris.length,
      widthMm: Number(maxWidthX.toFixed(2)),
      depthMm: Number(totalDepthY.toFixed(2)),
      heightMm: Number(maxHeightZ.toFixed(2)),
      volumeCm3: Number(totalVolCm3.toFixed(2)),
    },
    parts: partResults,
  };
}

/**
 * Legacy helper kept for backward compatibility (returns combined binary STL).
 */
export function compileJscadToBinaryStlServerSide(code: string): CompiledStlResult {
  return compileJscadMultiPartServerSide(code).combined;
}

export interface CadRequestPayload {
  images: UploadedImageBuffer[];
  description: string;
  measurements: Array<{ label: string; valueMm: number }>;
  history: Array<{ role: 'user' | 'assistant'; message: string }>;
  currentCode?: string;
  refinementPrompt?: string;
  qualityMode?: CadQualityMode;
  apiKeyOverride?: string;
}

const CAD_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    designPlan: {
      type: Type.STRING,
      description:
        'Piano geometrico compatto prima del codice: elenco delle parti (1 o più), orientamento assi (X, Y, Z), quote esatte in mm di ciascuna parte e strategia scelta (es. sezione 2D geom2 + extrudeLinear).',
    },
    expectedParts: {
      type: Type.ARRAY,
      description:
        'Dimensioni finali esatte (X, Y, Z in mm, incluse eventuali sponde o maniglie) di ciascuna parte restituita da buildModel(jscad), nello stesso ordine.',
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          expectedXMm: { type: Type.NUMBER },
          expectedYMm: { type: Type.NUMBER },
          expectedZMm: { type: Type.NUMBER },
        },
        required: ['name', 'expectedXMm', 'expectedYMm', 'expectedZMm'],
      },
    },
    explanation: {
      type: Type.STRING,
      description:
        'Spiegazione tecnica chiara in italiano di come è stato modellato o modificato il pezzo, delle quote adottate e di eventuali conflitti/note rilevate.',
    },
    summaryDimensions: {
      type: Type.STRING,
      description:
        'Riepilogo compatto delle dimensioni principali (es. "Base 328 × 300 × 34 mm + Coperchio 286 × 150 × 42 mm, 12 scanalature R12 mm").',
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
      description:
        'Codice JavaScript puro contenente esclusivamente function buildModel(jscad) { ... } senza blocchi markdown.',
    },
  },
  required: ['designPlan', 'expectedParts', 'explanation', 'summaryDimensions', 'parameters', 'code'],
};

async function callGeminiCadWithFallback(params: {
  ai: GoogleGenAI;
  parts: Array<{ inlineData: { data: string; mimeType: string } } | { text: string }>;
  temperature: number;
  qualityMode: CadQualityMode;
  responseSchema: Record<string, unknown>;
  systemInstruction: string;
}): Promise<{ text: string; modelUsed: string }> {
  const candidates =
    params.qualityMode === 'fast'
      ? Array.from(new Set([GEMINI_MODEL, 'gemini-2.5-flash']))
      : Array.from(
          new Set([
            GEMINI_CAD_MODEL,
            'gemini-3-flash-preview',
            'gemini-3.8-flash',
            GEMINI_MODEL,
            'gemini-2.5-flash',
          ])
        );

  let lastError: unknown = null;

  for (const modelName of candidates) {
    try {
      const config: Record<string, unknown> = {
        systemInstruction: params.systemInstruction,
        temperature: params.temperature,
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
      };

      // Enable structured reasoning budget/level according to Gemini generation
      if (/gemini-3/i.test(modelName)) {
        config.thinkingConfig = {
          thinkingLevel:
            params.qualityMode === 'fast' ? ThinkingLevel.LOW : ThinkingLevel.HIGH,
        };
      } else if (/gemini-2\.5/i.test(modelName)) {
        config.thinkingConfig = {
          thinkingBudget: params.qualityMode === 'fast' ? 4096 : 8192,
        };
      }

      const response = await params.ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: params.parts }],
        config: config as never,
      });

      if (!response.text) {
        throw new Error(`Il modello ${modelName} ha restituito una risposta vuota.`);
      }
      return { text: response.text, modelUsed: modelName };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const shouldFallback =
        /not found|404|429|quota|rate limit|resource_exhausted|unsupported|not supported|overloaded|503/i.test(
          msg
        );
      if (!shouldFallback || modelName === candidates[candidates.length - 1]) {
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Impossibile contattare Gemini per la generazione CAD.');
}

interface ParsedCadJson {
  designPlan?: string;
  expectedParts?: ExpectedPartSpec[];
  explanation: string;
  summaryDimensions: string;
  parameters: Array<{ name: string; label: string; valueMm: number }>;
  code: string;
}

export async function generateOrRefineCad(payload: CadRequestPayload) {
  const ai = getGeminiClient(payload.apiKeyOverride);
  const qualityMode: CadQualityMode = payload.qualityMode || 'precision';

  const imageParts = payload.images.map((img) => ({
    inlineData: {
      data: img.buffer.toString('base64'),
      mimeType: img.mimeType || 'image/jpeg',
    },
  }));

  const hasExplicitMeasures = payload.measurements.length > 0;
  const measurementsText = hasExplicitMeasures
    ? payload.measurements.map((m, idx) => `  ${idx + 1}. ${m.label}: ${m.valueMm} mm`).join('\n')
    : '  (Nessuna quota aggiuntiva nel form: usa ESATTAMENTE le quote indicate nella descrizione tecnica e/o nei disegni allegati)';

  const historyText =
    payload.history.length > 0
      ? '\nCRONOLOGIA MODIFICHE PRECEDENTI:\n' +
        payload.history.map((h) => `- [${h.role.toUpperCase()}]: ${h.message}`).join('\n')
      : '';

  const isRefinement = Boolean(payload.currentCode && payload.refinementPrompt);

  const userPrompt = isRefinement
    ? `CONTESTO PEZZO TECNICO ORIGINALE:
Descrizione iniziale: ${payload.description || 'Pezzo tecnico da foto/disegno'}
Quote di riferimento aggiuntive:
${measurementsText}
${historyText}

CODICE @jscad/modeling ATTUALE:
\`\`\`js
${payload.currentCode}
\`\`\`

NUOVA RICHIESTA DI MODIFICA DELL'UTENTE:
"${payload.refinementPrompt}"

Aggiorna il codice \`buildModel(jscad)\` applicando esattamente la modifica richiesta senza perdere le altre caratteristiche o parti del pezzo. Restituisci JSON valido.`
    : `RICHIESTA GENERAZIONE PEZZO TECNICO / CAD PARAMETRICO IN SCALA 1:1 (mm):
Immagini allegate: ${payload.images.length > 0 ? `${payload.images.length} immagine/i di riferimento` : 'Nessuna immagine (specifica puramente testuale)'}

SPECIFICA TECNICA / DESCRIZIONE DELL'UTENTE:
${payload.description || 'Analizza le foto/disegni allegati e ricostruisci fedelmente la geometria meccanica funzionale.'}

QUOTE DI RIFERIMENTO AGGIUNTIVE (in millimetri):
${measurementsText}

Analizza con estrema cura tutte le quote, il numero di scanalature/fori/parti e l'eventuale disegno tecnico allegato.
- Se sono richieste più parti separate (es. Base + Coperchio), restituisci un array \`[{ name, solid }, ...]\` con ciascuna parte appoggiata a \`Z = 0\`.
- Per profili estrusi o scanalature longitudinali, costruisci la sezione 2D (\`geom2\`) ed estrudila con \`extrudeLinear\`.
- Verifica mentalmente gli assi dopo ogni rotazione e assicurati che le dimensioni X × Y × Z reali corrispondano al millimetro.
Restituisci JSON valido.`;

  const callResult = await callGeminiCadWithFallback({
    ai,
    parts: [...imageParts, { text: userPrompt }],
    temperature: 0.15,
    qualityMode,
    responseSchema: CAD_RESPONSE_SCHEMA,
    systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
  });

  let modelUsed = callResult.modelUsed;
  let parsed = JSON.parse(callResult.text) as ParsedCadJson;
  parsed.code = cleanJsCode(parsed.code);

  const validationCtx: ValidationContext = {
    description: payload.description,
    measurements: payload.measurements,
    refinementPrompt: payload.refinementPrompt,
    summaryDimensions: parsed.summaryDimensions,
    parameters: parsed.parameters,
    expectedParts: parsed.expectedParts,
  };

  let validation = validateJscadServerSide(parsed.code, validationCtx);
  let repairAttempts = 0;
  const maxRepairs = 2;

  while (!validation.ok && repairAttempts < maxRepairs) {
    repairAttempts++;

    const measuredSummary =
      validation.parts.length > 0
        ? validation.parts
            .map(
              (p) =>
                `- Parte "${p.name}": ${p.widthMm} × ${p.depthMm} × ${p.heightMm} mm (Z: ${p.minZ}..${p.maxZ} mm), ${p.triangles} triangoli, volume ${p.volumeCm3} cm³, gusci=${p.shellCount}, gusci fluttuanti=${p.floatingShells}`
            )
            .join('\n')
        : '(Nessuna geometria valida compilata)';

    const repairPrompt = `${userPrompt}

ATTENZIONE — VERIFICA GEOMETRICA SERVER-SIDE FALLITA (tentativo di correzione ${repairAttempts}/${maxRepairs}):
PROBLEMI RILEVATI:
${validation.issues.map((issue, idx) => `${idx + 1}. ${issue}`).join('\n')}

MISURE REALI MISURATE SULLA MESH APPENA GENERATA:
${measuredSummary}

CODICE PRECEDENTE DA CORREGGERE:
\`\`\`js
${parsed.code}
\`\`\`

Correggi TUTTI i problemi sopra elencati (verifica sezione 2D + extrudeLinear, chiama align({ modes: ['center', 'center', 'min'] }, ...) subito dopo rotateX(Math.PI/2, extrudeLinear(...)) prima di aggiungere maniglie/fori, quote esatte in mm, parti separate come array [{ name, solid }] appoggiate a Z=0, nessuna parte sospesa nel vuoto) e restituisci il JSON completo corretto.`;

    const repairCall = await callGeminiCadWithFallback({
      ai,
      parts: [...imageParts, { text: repairPrompt }],
      temperature: 0.1,
      qualityMode,
      responseSchema: CAD_RESPONSE_SCHEMA,
      systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
    });

    modelUsed = repairCall.modelUsed;
    parsed = JSON.parse(repairCall.text) as ParsedCadJson;
    parsed.code = cleanJsCode(parsed.code);
    validationCtx.summaryDimensions = parsed.summaryDimensions;
    validationCtx.parameters = parsed.parameters;
    validationCtx.expectedParts = parsed.expectedParts;
    validation = validateJscadServerSide(parsed.code, validationCtx);
  }

  // If runtime execution itself still fails after repairs, throw a clear error
  if (validation.hardError || validation.parts.length === 0) {
    throw new Error(
      `Errore nella geometria CAD generata dopo ${repairAttempts} tentativi di correzione: ${
        validation.hardError || validation.issues.join(' | ')
      }`
    );
  }

  // If the solid compiled cleanly but soft semantic issues remain, expose them transparently as warnings
  const allWarnings = [...validation.issues, ...validation.warnings];

  return {
    ...parsed,
    modelUsed,
    repairAttempts,
    partsMetrics: validation.parts,
    validationWarnings: allWarnings,
  };
}

export interface CadVisualCheckPayload {
  snapshotBase64: string;
  images: UploadedImageBuffer[];
  description: string;
  measurements: Array<{ label: string; valueMm: number }>;
  currentCode: string;
  qualityMode?: CadQualityMode;
  apiKeyOverride?: string;
}

const VISUAL_CHECK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    matchesSpec: {
      type: Type.BOOLEAN,
      description: 'True se lo screenshot 3D corrisponde fedelmente alle specifiche tecniche e ai disegni originali senza difetti evidenti.',
    },
    visualFindings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Elenco sintetico dei dettagli verificati o dei difetti visivi riscontrati nel modello 3D (es. scanalature mancanti, orientamento errato, maniglie sproporzionate, sponde mancanti).',
    },
    designPlan: {
      type: Type.STRING,
      description: 'Se matchesSpec è false, piano di correzione geometrica; altrimenti breve conferma.',
    },
    explanation: {
      type: Type.STRING,
      description: 'Spiegazione tecnica in italiano dell’esito della verifica visiva e delle eventuali correzioni applicate.',
    },
    summaryDimensions: {
      type: Type.STRING,
      description: 'Riepilogo compatto delle dimensioni principali.',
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
      description: 'Se matchesSpec è false, codice JavaScript corretto function buildModel(jscad) { ... }. Se matchesSpec è true, restituisci stringa vuota "".',
    },
  },
  required: [
    'matchesSpec',
    'visualFindings',
    'designPlan',
    'explanation',
    'summaryDimensions',
    'parameters',
    'code',
  ],
};

/**
 * Sends a rendered 3D viewer snapshot + original reference drawings/spec + current JSCAD code
 * to Gemini Vision so it can visually verify the generated model and auto-correct flaws.
 */
export async function visualCheckAndRefineCad(payload: CadVisualCheckPayload) {
  const ai = getGeminiClient(payload.apiKeyOverride);
  const qualityMode: CadQualityMode = payload.qualityMode || 'precision';

  const cleanSnapshot = payload.snapshotBase64.replace(/^data:image\/\w+;base64,/, '');
  if (cleanSnapshot.length < 100) {
    throw new Error('Impossibile catturare lo screenshot 3D dal viewer per la verifica visiva.');
  }

  const currentValidation = validateJscadServerSide(payload.currentCode, {
    description: payload.description,
    measurements: payload.measurements,
  });

  const measuredSummary =
    currentValidation.parts.length > 0
      ? currentValidation.parts
          .map(
            (p) =>
              `- Parte "${p.name}": ${p.widthMm} × ${p.depthMm} × ${p.heightMm} mm, ${p.triangles} triangoli, volume ${p.volumeCm3} cm³`
          )
          .join('\n')
      : '(Impossibile misurare la mesh attuale)';

  const parts: Array<{ inlineData: { data: string; mimeType: string } } | { text: string }> = [
    {
      inlineData: {
        data: cleanSnapshot,
        mimeType: 'image/png',
      },
    },
    ...payload.images.map((img) => ({
      inlineData: {
        data: img.buffer.toString('base64'),
        mimeType: img.mimeType || 'image/jpeg',
      },
    })),
  ];

  const measuresText =
    payload.measurements.length > 0
      ? payload.measurements.map((m, i) => `  ${i + 1}. ${m.label}: ${m.valueMm} mm`).join('\n')
      : '  (Usa le quote dalla descrizione tecnica)';

  const prompt = `VERIFICA VISIVA DI QUALITÀ CAD 3D:
La PRIMA immagine allegata è lo screenshot reale del modello 3D generato sul piatto di stampa nel viewer.
${payload.images.length > 0 ? `Le successive ${payload.images.length} immagini sono i disegni tecnici / foto di riferimento dell'utente.` : ''}

SPECIFICA ORIGINALE DELL'UTENTE:
${payload.description || '(Vedi immagini di riferimento)'}

QUOTE AGGIUNTIVE:
${measuresText}

MISURE REALI MISURATE SULLA MESH ATTUALE:
${measuredSummary}

CODICE @jscad/modeling ATTUALE:
\`\`\`js
${payload.currentCode}
\`\`\`

ISPEZIONA VISIVAMENTE LO SCREENSHOT 3D (prima immagine) e confrontalo punto per punto con la specifica:
1. Ci sono tutte le parti richieste (es. Base + Coperchio separati, nessuno sospeso nel vuoto)?
2. Tutte le lavorazioni (scanalature, numero esatto di canali, sponde di guida, maniglie, fori, smussi) sono visibili e orientate correttamente?
3. Le proporzioni e dimensioni X × Y × Z misurate corrispondono alla specifica?

Se il modello è già accurato e fedele, imposta \`matchesSpec: true\` e \`code: ""\`.
Se rilevi qualsiasi difetto visivo o geometrico, imposta \`matchesSpec: false\` e fornisci in \`code\` la versione corretta di \`buildModel(jscad)\`.`;

  parts.push({ text: prompt });

  const callResult = await callGeminiCadWithFallback({
    ai,
    parts,
    temperature: 0.12,
    qualityMode,
    responseSchema: VISUAL_CHECK_SCHEMA,
    systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
  });

  const parsed = JSON.parse(callResult.text) as {
    matchesSpec: boolean;
    visualFindings: string[];
    designPlan: string;
    explanation: string;
    summaryDimensions: string;
    parameters: Array<{ name: string; label: string; valueMm: number }>;
    code: string;
  };

  if (parsed.matchesSpec || !parsed.code.trim()) {
    return {
      matchesSpec: true,
      visualFindings: parsed.visualFindings || [],
      explanation: parsed.explanation,
      summaryDimensions: parsed.summaryDimensions,
      parameters: parsed.parameters || [],
      code: payload.currentCode,
      modelUsed: callResult.modelUsed,
      partsMetrics: currentValidation.parts,
      validationWarnings: [...currentValidation.issues, ...currentValidation.warnings],
    };
  }

  let fixedCode = cleanJsCode(parsed.code);
  let check = validateJscadServerSide(fixedCode, {
    description: payload.description,
    measurements: payload.measurements,
    summaryDimensions: parsed.summaryDimensions,
    parameters: parsed.parameters,
  });

  if (!check.ok && (check.hardError || check.parts.length === 0)) {
    // 1-shot syntax/runtime repair if visual-fix code failed to compile
    const repairCall = await callGeminiCadWithFallback({
      ai,
      parts: [
        ...parts.slice(0, -1),
        {
          text: `${prompt}\n\nIl codice corretto generato ha prodotto questo errore:\n${check.issues.join('\n')}\n\nCODICE ERRATO:\n\`\`\`js\n${fixedCode}\n\`\`\`\nCorreggi l'errore e restituisci il JSON valido.`,
        },
      ],
      temperature: 0.1,
      qualityMode,
      responseSchema: VISUAL_CHECK_SCHEMA,
      systemInstruction: JSCAD_SYSTEM_INSTRUCTION,
    });
    const repaired = JSON.parse(repairCall.text) as typeof parsed;
    fixedCode = cleanJsCode(repaired.code || fixedCode);
    check = validateJscadServerSide(fixedCode, {
      description: payload.description,
      measurements: payload.measurements,
      summaryDimensions: repaired.summaryDimensions,
      parameters: repaired.parameters,
    });
    if (check.hardError || check.parts.length === 0) {
      throw new Error(`La correzione visiva ha generato un errore geometrico: ${check.hardError || check.issues[0]}`);
    }
    return {
      matchesSpec: false,
      visualFindings: repaired.visualFindings || parsed.visualFindings || [],
      explanation: repaired.explanation || parsed.explanation,
      summaryDimensions: repaired.summaryDimensions || parsed.summaryDimensions,
      parameters: repaired.parameters || parsed.parameters || [],
      code: fixedCode,
      modelUsed: repairCall.modelUsed,
      partsMetrics: check.parts,
      validationWarnings: [...check.issues, ...check.warnings],
    };
  }

  return {
    matchesSpec: false,
    visualFindings: parsed.visualFindings || [],
    explanation: parsed.explanation,
    summaryDimensions: parsed.summaryDimensions,
    parameters: parsed.parameters || [],
    code: fixedCode,
    modelUsed: callResult.modelUsed,
    partsMetrics: check.parts,
    validationWarnings: [...check.issues, ...check.warnings],
  };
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
