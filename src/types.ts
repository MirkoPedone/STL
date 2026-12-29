export interface ServerStatusV2 {
  version: string;
  hasGeminiKey: boolean;
  agentModel: string;
  fallbackModel: string;
  pythonKernelReady: boolean;
}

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
  modelNames?: string[];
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

export interface ProjectListItem {
  id: string;
  title: string;
  updatedAt: number;
  currentVersion: number;
  partCount: number;
  renderUrl?: string;
}

export interface AgentStreamEvent {
  type:
    | 'status'
    | 'thought'
    | 'tool_start'
    | 'tool_result'
    | 'clarification'
    | 'done'
    | 'error';
  projectId?: string;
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

export interface LiveToolStep {
  id: string;
  step: number;
  tool: string;
  status: 'running' | 'ok' | 'error';
  message: string;
  durationMs?: number;
  renderUrl?: string;
}
