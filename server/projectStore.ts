import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const V2_ROOT = path.resolve(__dirname, '..');
export const PROJECTS_DIR = path.join(V2_ROOT, 'projects');
fs.mkdirSync(PROJECTS_DIR, { recursive: true });

export interface CompiledPartMeta {
  name: string;
  stlFile: string;
  stepFile: string;
  stlUrl: string;
  stepUrl: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  minZ: number;
  maxZ: number;
  volumeCm3: number;
  facesCount: number;
  solidsCount: number;
  isValidBrep: boolean;
  plateOffsetY: number;
}

export interface InspectionPartReport {
  name: string;
  ok: boolean;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  triangles: number;
  volumeCm3: number;
  surfaceAreaCm2: number;
  isWatertight: boolean;
  isWindingConsistent: boolean;
  bodyCount: number;
  floatingBodies: number;
  bedContactAreaMm2: number;
  overhangPercent45: number;
  overhangPercent60: number;
  fitsBed: boolean;
  issues: string[];
  warnings: string[];
}

export interface InspectionReport {
  ok: boolean;
  bedMm: { x: number; y: number };
  parts: InspectionPartReport[];
  issues: string[];
  warnings: string[];
  matingNotes: string[];
}

export interface AgentToolTraceItem {
  id: string;
  step: number;
  tool: string;
  ok: boolean;
  summary: string;
  durationMs: number;
  renderUrl?: string;
}

export interface ChatTurnRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  imageNames?: string[];
  imageUrls?: string[];
  clarification?: {
    question: string;
    reason?: string;
    options?: string[];
  };
  toolTrace?: AgentToolTraceItem[];
  renderUrl?: string;
  version?: number;
}

export interface CadParameterItem {
  label: string;
  valueMm: number;
}

export interface ProjectVersionSummary {
  version: number;
  parentVersion?: number;
  note?: string;
  createdAt: number;
  code: string;
  parts: CompiledPartMeta[];
  combinedStlUrl?: string;
  combinedStepUrl?: string;
  inspection?: InspectionReport | null;
  renderUrl?: string;
}

export type FilamentMaterial = 'PLA' | 'PETG' | 'ABS' | 'ASA' | 'TPU' | 'PETG-CF';
export type FilamentChoice = 'auto' | FilamentMaterial;

export interface PrintProfileRecommendation {
  recommendedFilament: FilamentMaterial;
  filamentReason: string;
  layerHeightMm: number;
  wallLoops: number;
  infillPercent: number;
  infillPattern: 'gyroid' | 'cubic' | 'grid' | 'triangles';
  enableSupport: boolean;
  brimType: 'no_brim' | 'outer_only';
}

export interface ProjectRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  bedMm: { x: number; y: number };
  filament?: FilamentChoice;
  printProfile?: PrintProfileRecommendation | null;
  modelUsed?: string;
  summary?: string;
  parameters: CadParameterItem[];
  printNotes: string[];
  currentVersion: number;
  versions: ProjectVersionSummary[];
  messages: ChatTurnRecord[];
}

function metaPath(projectId: string): string {
  return path.join(PROJECTS_DIR, projectId, 'meta.json');
}

export function getProjectDir(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(PROJECTS_DIR, safeId);
}

export function getVersionDir(projectId: string, version: number): string {
  return path.join(getProjectDir(projectId), `v${version}`);
}

export function createProject(title: string, bedMm: { x: number; y: number }): ProjectRecord {
  const id = `prj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const dir = getProjectDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const record: ProjectRecord = {
    id,
    title: title.trim() || 'Nuovo progetto CAD',
    createdAt: now,
    updatedAt: now,
    bedMm,
    parameters: [],
    printNotes: [],
    currentVersion: 0,
    versions: [],
    messages: [],
  };
  saveProject(record);
  return record;
}

export function saveProject(record: ProjectRecord): void {
  record.updatedAt = Date.now();
  const dir = getProjectDir(record.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(metaPath(record.id), JSON.stringify(record, null, 2), 'utf-8');
}

export function loadProject(projectId: string): ProjectRecord | null {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return null;
  const fp = metaPath(safeId);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf-8')) as ProjectRecord;
  } catch {
    return null;
  }
}

export function listProjects(): Array<{
  id: string;
  title: string;
  updatedAt: number;
  currentVersion: number;
  partCount: number;
  renderUrl?: string;
}> {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  const out: Array<{
    id: string;
    title: string;
    updatedAt: number;
    currentVersion: number;
    partCount: number;
    renderUrl?: string;
  }> = [];

  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const rec = loadProject(e.name);
    if (!rec) continue;
    const latest = rec.versions[rec.versions.length - 1];
    out.push({
      id: rec.id,
      title: rec.title,
      updatedAt: rec.updatedAt,
      currentVersion: rec.currentVersion,
      partCount: latest?.parts.length ?? 0,
      renderUrl: latest?.renderUrl,
    });
  }

  return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
}

export function deleteProject(projectId: string): boolean {
  const dir = getProjectDir(projectId);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export function saveUploadedReferenceImages(
  projectId: string,
  images: Array<{ buffer: Buffer; originalName: string; mimeType: string }>
): Array<{ fileName: string; filePath: string; mimeType: string; url: string }> {
  const refDir = path.join(getProjectDir(projectId), 'refs');
  fs.mkdirSync(refDir, { recursive: true });
  const saved: Array<{ fileName: string; filePath: string; mimeType: string; url: string }> = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const ext = path.extname(img.originalName) || '.jpg';
    const safeBase =
      path.basename(img.originalName, ext).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 36) || 'ref';
    const fileName = `${Date.now()}_${i}_${safeBase}${ext}`;
    const filePath = path.join(refDir, fileName);
    fs.writeFileSync(filePath, img.buffer);
    saved.push({
      fileName,
      filePath,
      mimeType: img.mimeType || 'image/jpeg',
      url: `/api/projects/${encodeURIComponent(projectId)}/refs/${encodeURIComponent(fileName)}`,
    });
  }
  return saved;
}

export function loadProjectReferenceImages(
  projectId: string
): Array<{ buffer: Buffer; originalName: string; filePath: string; mimeType: string }> {
  const refDir = path.join(getProjectDir(projectId), 'refs');
  if (!fs.existsSync(refDir)) return [];
  const files = fs.readdirSync(refDir).sort().slice(-12);
  return files.map((fileName) => {
    const ext = path.extname(fileName).toLowerCase();
    const mimeType =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : 'image/jpeg';
    const filePath = path.join(refDir, fileName);
    return {
      buffer: fs.readFileSync(filePath),
      originalName: fileName,
      filePath,
      mimeType,
    };
  });
}

export function buildFileUrl(projectId: string, version: number, fileName: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/v${version}/${encodeURIComponent(fileName)}`;
}
