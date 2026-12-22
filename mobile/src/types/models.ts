export type MobileTabId = 'organic' | 'cad' | 'viewer' | 'library';

export type ViewRole = 'front' | 'back' | 'left' | 'right';
export type MissingAngle = 'back' | 'left' | 'right';

export interface MobilePhoto {
  id: string;
  uri: string;
  name: string;
  mimeType: string;
  role?: ViewRole;
  generatedByAi?: boolean;
}

export interface PrecheckIssue {
  type: 'sfondo' | 'inquadratura' | 'illuminazione' | 'sfocatura' | 'riflessi' | 'altro';
  severity: 'warning' | 'critical';
  message: string;
}

export interface PrecheckResult {
  subjectDescription: string;
  overallScore: 'ottimo' | 'accettabile' | 'problematico';
  readyFor3D: boolean;
  issues: PrecheckIssue[];
  tips: string[];
}

export interface OrganicJobStatus {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'error';
  stage: string;
  message: string;
  progressPercent: number | null;
  downloadUrl?: string;
  fileName?: string;
  format?: 'glb' | 'stl' | 'obj' | 'ply';
  fileSizeBytes?: number;
  spaceUsed?: string;
  error?: string;
}

export interface CadMeasurement {
  id: string;
  label: string;
  valueMm: string;
}

export interface CadChatTurn {
  id: string;
  role: 'user' | 'assistant';
  message: string;
  summaryDimensions?: string;
  timestamp: number;
  isError?: boolean;
}

export interface CadResponsePayload {
  designPlan?: string;
  explanation: string;
  summaryDimensions: string;
  parameters: Array<{ name: string; label: string; valueMm: number }>;
  code: string;
  modelUsed?: string;
  validationWarnings?: string[];
  stlDownloadUrl?: string;
  stlFileName?: string;
  stlStats?: {
    triangles: number;
    widthMm: number;
    depthMm: number;
    heightMm: number;
    volumeCm3: number;
  };
  stlParts?: Array<{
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
  }>;
}

export interface SavedModelItem {
  id: string;
  name: string;
  format: 'glb' | 'stl';
  localUri: string;
  sourceLabel: string;
  createdAt: number;
  sizeBytes: number;
  dimensionsMm?: { x: number; y: number; z: number };
  triangles?: number;
  volumeCm3?: number;
}

export interface AppSettings {
  serverUrl: string;
  geminiApiKey: string;
  hfToken: string;
}

export interface ServerStatus {
  hasGeminiKey: boolean;
  hasHfToken: boolean;
  geminiModel: string;
  geminiCadModel?: string;
}
