import * as THREE from 'three';
import type { AppMode, CadChatTurn, CadMeasurement, CadParameter, PlateObject } from '../types';

const PREFS_KEY = 'stl-workbench:prefs:v1';
const OBJECTS_KEY = 'stl-workbench:objects:v1';
const ORGANIC_PREFS_KEY = 'stl-workbench:organic:v1';
const CAD_SESSION_KEY = 'stl-workbench:cad:v1';
const API_KEYS_KEY = 'stl-workbench:api-keys:v1';
const PRINT_CONFIG_KEY = 'stl-workbench:print-config:v1';

export interface UserApiKeys {
  geminiApiKey: string;
  hfToken: string;
}

export interface ViewerPrefs {
  mode: AppMode;
  bedPresetId: string;
  bedWidth: number;
  bedDepth: number;
  wireframe: boolean;
  showBounds: boolean;
  historyOpen: boolean;
  scaleAxis: 'x' | 'y' | 'z' | 'max';
}

export const DEFAULT_VIEWER_PREFS: ViewerPrefs = {
  mode: 'organic',
  bedPresetId: 'bambu-256',
  bedWidth: 256,
  bedDepth: 256,
  wireframe: false,
  showBounds: true,
  historyOpen: true,
  scaleAxis: 'max',
};

export interface OrganicPrefs {
  selectedPreset: string;
  customSpaceId: string;
  autoPrecheck: boolean;
  removeBackground: boolean;
  steps: number;
}

export interface CadSessionState {
  description: string;
  measurements: CadMeasurement[];
  currentCode: string;
  parameters: CadParameter[];
  chatHistory: CadChatTurn[];
}

interface SerializedPlateObject {
  id: string;
  name: string;
  sourceLabel: string | null;
  autoScaledNotice: boolean;
  createdAt: number;
  onPlate: boolean;
  positionBase64: string;
}

interface StoredObjectsPayload {
  selectedObjectId: string | null;
  objects: SerializedPlateObject[];
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(String.fromCharCode(bytes[i]));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function serializeGeometry(geometry: THREE.BufferGeometry): string {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const posAttr = source.getAttribute('position');
  if (!posAttr) {
    if (source !== geometry) source.dispose();
    return '';
  }

  const floatArr =
    posAttr.array instanceof Float32Array
      ? posAttr.array
      : new Float32Array(posAttr.array as ArrayLike<number>);
  const bytes = new Uint8Array(floatArr.buffer, floatArr.byteOffset, floatArr.byteLength);
  const encoded = uint8ToBase64(bytes);

  if (source !== geometry) source.dispose();
  return encoded;
}

function deserializeGeometry(positionBase64: string): THREE.BufferGeometry | null {
  if (!positionBase64) return null;
  try {
    const bytes = base64ToUint8(positionBase64);
    if (bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) return null;
    const floatArr = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(floatArr, 3));
    geom.computeVertexNormals();
    geom.computeBoundingBox();
    return geom;
  } catch {
    return null;
  }
}

export function loadViewerPrefs(): ViewerPrefs {
  const stored = readJson<Partial<ViewerPrefs>>(PREFS_KEY);
  if (!stored) return DEFAULT_VIEWER_PREFS;
  return {
    mode: stored.mode === 'cad' || stored.mode === 'print' ? stored.mode : 'organic',
    bedPresetId: typeof stored.bedPresetId === 'string' ? stored.bedPresetId : DEFAULT_VIEWER_PREFS.bedPresetId,
    bedWidth:
      typeof stored.bedWidth === 'number' && stored.bedWidth >= 50
        ? stored.bedWidth
        : DEFAULT_VIEWER_PREFS.bedWidth,
    bedDepth:
      typeof stored.bedDepth === 'number' && stored.bedDepth >= 50
        ? stored.bedDepth
        : DEFAULT_VIEWER_PREFS.bedDepth,
    wireframe: Boolean(stored.wireframe),
    showBounds: stored.showBounds !== undefined ? Boolean(stored.showBounds) : DEFAULT_VIEWER_PREFS.showBounds,
    historyOpen: stored.historyOpen !== undefined ? Boolean(stored.historyOpen) : DEFAULT_VIEWER_PREFS.historyOpen,
    scaleAxis:
      stored.scaleAxis === 'x' || stored.scaleAxis === 'y' || stored.scaleAxis === 'z' || stored.scaleAxis === 'max'
        ? stored.scaleAxis
        : DEFAULT_VIEWER_PREFS.scaleAxis,
  };
}

export function saveViewerPrefs(patch: Partial<ViewerPrefs>): void {
  const current = loadViewerPrefs();
  writeJson(PREFS_KEY, { ...current, ...patch });
}

export function loadStoredObjects(): { objects: PlateObject[]; selectedObjectId: string | null } {
  const payload = readJson<StoredObjectsPayload>(OBJECTS_KEY);
  if (!payload || !Array.isArray(payload.objects)) {
    return { objects: [], selectedObjectId: null };
  }

  const restored: PlateObject[] = [];
  for (const item of payload.objects) {
    const geometry = deserializeGeometry(item.positionBase64);
    if (!geometry) continue;
    restored.push({
      id: item.id,
      name: item.name,
      sourceLabel: item.sourceLabel ?? null,
      geometry,
      autoScaledNotice: Boolean(item.autoScaledNotice),
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      onPlate: item.onPlate !== undefined ? Boolean(item.onPlate) : true,
    });
  }

  const hasSelected = restored.some((o) => o.id === payload.selectedObjectId);
  return {
    objects: restored,
    selectedObjectId: hasSelected ? payload.selectedObjectId : restored.find((o) => o.onPlate)?.id ?? null,
  };
}

/**
 * Persists objects and selection to localStorage.
 * If quota is exceeded, progressively trims oldest objects until the payload fits.
 * Returns true if all objects were saved, false if some/all could not fit.
 */
export function saveStoredObjects(objects: PlateObject[], selectedObjectId: string | null): boolean {
  if (objects.length === 0) {
    try {
      window.localStorage.removeItem(OBJECTS_KEY);
      return true;
    } catch {
      return false;
    }
  }

  const serialized: SerializedPlateObject[] = [];
  for (const obj of objects) {
    const positionBase64 = serializeGeometry(obj.geometry);
    if (!positionBase64) continue;
    serialized.push({
      id: obj.id,
      name: obj.name,
      sourceLabel: obj.sourceLabel,
      autoScaledNotice: obj.autoScaledNotice,
      createdAt: obj.createdAt,
      onPlate: obj.onPlate,
      positionBase64,
    });
  }

  // Try saving all; if QuotaExceededError occurs, drop oldest items (from the end) until it fits
  for (let count = serialized.length; count >= 1; count--) {
    const subset = serialized.slice(0, count);
    const subsetSelected = subset.some((o) => o.id === selectedObjectId)
      ? selectedObjectId
      : subset.find((o) => o.onPlate)?.id ?? null;
    if (writeJson(OBJECTS_KEY, { selectedObjectId: subsetSelected, objects: subset })) {
      return count === serialized.length;
    }
  }

  return false;
}

export function loadOrganicPrefs(): Partial<OrganicPrefs> | null {
  return readJson<Partial<OrganicPrefs>>(ORGANIC_PREFS_KEY);
}

export function saveOrganicPrefs(prefs: OrganicPrefs): void {
  writeJson(ORGANIC_PREFS_KEY, prefs);
}

export function loadCadSession(): Partial<CadSessionState> | null {
  return readJson<Partial<CadSessionState>>(CAD_SESSION_KEY);
}

export function saveCadSession(session: CadSessionState): void {
  writeJson(CAD_SESSION_KEY, session);
}

export function loadUserApiKeys(): UserApiKeys {
  const stored = readJson<Partial<UserApiKeys>>(API_KEYS_KEY);
  return {
    geminiApiKey: typeof stored?.geminiApiKey === 'string' ? stored.geminiApiKey.trim() : '',
    hfToken: typeof stored?.hfToken === 'string' ? stored.hfToken.trim() : '',
  };
}

export function saveUserApiKeys(keys: UserApiKeys): void {
  writeJson(API_KEYS_KEY, {
    geminiApiKey: keys.geminiApiKey.trim(),
    hfToken: keys.hfToken.trim(),
  });
}

export function clearUserApiKeys(): void {
  try {
    window.localStorage.removeItem(API_KEYS_KEY);
  } catch {
    // ignore
  }
}

export function loadStoredPrintConfig<T>(): Partial<T> | null {
  return readJson<Partial<T>>(PRINT_CONFIG_KEY);
}

export function saveStoredPrintConfig<T>(config: T): void {
  writeJson(PRINT_CONFIG_KEY, config);
}
