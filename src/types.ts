import type * as THREE from 'three';

export type AppMode = 'organic' | 'cad' | 'print';

export interface UploadedPhoto {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  viewRole?: 'front' | 'back' | 'left' | 'right';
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

export interface SpacePreset {
  id: string;
  label: string;
  description: string;
  supportsMultiView: boolean;
  badge?: string;
}

export interface SpaceInspection {
  spaceId: string;
  stage: string;
  hardware: string | null;
  online: boolean;
  detectedPipeline: 'hunyuan3d' | 'trellis' | 'trellis2' | 'generic' | 'unavailable';
  primaryEndpoint: string | null;
  supportsMultiView: boolean;
  supportsRembg: boolean;
  endpoints: string[];
  message: string;
}

export interface GenerationProgressEvent {
  type: 'status' | 'progress' | 'result' | 'error';
  stage?: string;
  message?: string;
  queuePosition?: number | null;
  queueSize?: number | null;
  etaSeconds?: number | null;
  progressPercent?: number | null;
  // Final result payload
  downloadUrl?: string;
  fileSizeBytes?: number;
  fileBase64?: string;
  fileName?: string;
  format?: 'glb' | 'stl' | 'obj' | 'ply';
  spaceUsed?: string;
  endpointUsed?: string;
}

export interface CadMeasurement {
  id: string;
  label: string;
  valueMm: string;
}

export interface CadParameter {
  name: string;
  label: string;
  valueMm: number;
}

export interface CadChatTurn {
  id: string;
  role: 'user' | 'assistant';
  message: string;
  code?: string;
  summaryDimensions?: string;
  timestamp: number;
  isError?: boolean;
}

export interface CadGenerationResponse {
  explanation: string;
  summaryDimensions: string;
  parameters: CadParameter[];
  code: string;
}

export interface BoundingBoxMm {
  x: number;
  y: number;
  z: number;
  minZ: number;
  centerX: number;
  centerY: number;
  triangles: number;
  volumeCm3: number;
}

export interface PrintBedPreset {
  id: string;
  label: string;
  widthMm: number;
  depthMm: number;
}

export interface ApiConfigStatus {
  hasGeminiKey: boolean;
  hasHfToken: boolean;
  geminiModel: string;
}

export interface PlateObject {
  id: string;
  name: string;
  sourceLabel: string | null;
  geometry: THREE.BufferGeometry;
  autoScaledNotice: boolean;
  createdAt: number;
  onPlate: boolean;
}
