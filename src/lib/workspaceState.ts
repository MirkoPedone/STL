import type { FilamentChoice } from '../types';
import type { MultiPlatePlan } from './platePacker';

const SESSION_KEY = 'stl-workbench-v2:session:v1';
const LAYOUT_KEY = 'stl-workbench-v2:layout:v1';
const PROJECT_UI_PREFIX = 'stl-workbench-v2:prj-ui:v1:';

export interface GlobalSessionPrefs {
  /** Active project ID, or null if user explicitly clicked "Nuovo progetto" */
  activeProjectId: string | null;
  /** True when user explicitly chose blank "Nuovo progetto" (so refresh stays on blank draft) */
  explicitNewDraft: boolean;
  defaultBedMm: { x: number; y: number };
  defaultFilament: FilamentChoice;
}

export interface WorkspaceLayoutPrefs {
  chatWidthPx: number;
  inspectorWidthPx: number;
  chatCollapsed: boolean;
  inspectorCollapsed: boolean;
}

export interface PerProjectUiState {
  version: number;
  bedMm: { x: number; y: number };
  filament?: FilamentChoice;
  activePlateId: number | 'all';
  platePlan: MultiPlatePlan | null;
  chatScrollTop: number;
  wireframe?: boolean;
  showBounds?: boolean;
}

const DEFAULT_LAYOUT: WorkspaceLayoutPrefs = {
  chatWidthPx: 400,
  inspectorWidthPx: 356,
  chatCollapsed: false,
  inspectorCollapsed: false,
};

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, val: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

export function getProjectIdFromUrl(): { projectId: string | null; isNewFlag: boolean } {
  try {
    const params = new URLSearchParams(window.location.search);
    const prj = params.get('project')?.trim() || null;
    const isNew = params.get('new') === '1';
    return { projectId: prj, isNewFlag: isNew };
  } catch {
    return { projectId: null, isNewFlag: false };
  }
}

export function syncProjectIdToUrl(projectId: string | null, replace = false): void {
  try {
    const url = new URL(window.location.href);
    if (projectId) {
      url.searchParams.set('project', projectId);
      url.searchParams.delete('new');
    } else {
      url.searchParams.delete('project');
      url.searchParams.set('new', '1');
    }
    if (url.href === window.location.href) return;
    if (replace) {
      window.history.replaceState({ projectId }, '', url.toString());
    } else {
      window.history.pushState({ projectId }, '', url.toString());
    }
  } catch {
    // ignore
  }
}

export function loadGlobalSession(): GlobalSessionPrefs {
  const saved = safeReadJson<Partial<GlobalSessionPrefs>>(SESSION_KEY);
  return {
    activeProjectId: typeof saved?.activeProjectId === 'string' ? saved.activeProjectId : null,
    explicitNewDraft: Boolean(saved?.explicitNewDraft),
    defaultBedMm:
      saved?.defaultBedMm &&
      typeof saved.defaultBedMm.x === 'number' &&
      typeof saved.defaultBedMm.y === 'number'
        ? saved.defaultBedMm
        : { x: 256, y: 256 },
    defaultFilament:
      typeof saved?.defaultFilament === 'string'
        ? (saved.defaultFilament as FilamentChoice)
        : 'auto',
  };
}

export function saveGlobalSession(patch: Partial<GlobalSessionPrefs>): void {
  const cur = loadGlobalSession();
  safeWriteJson(SESSION_KEY, { ...cur, ...patch });
}

export function loadWorkspaceLayout(): WorkspaceLayoutPrefs {
  const saved = safeReadJson<Partial<WorkspaceLayoutPrefs>>(LAYOUT_KEY);
  if (!saved) return DEFAULT_LAYOUT;
  return {
    chatWidthPx:
      typeof saved.chatWidthPx === 'number'
        ? Math.min(580, Math.max(310, saved.chatWidthPx))
        : DEFAULT_LAYOUT.chatWidthPx,
    inspectorWidthPx:
      typeof saved.inspectorWidthPx === 'number'
        ? Math.min(520, Math.max(300, saved.inspectorWidthPx))
        : DEFAULT_LAYOUT.inspectorWidthPx,
    chatCollapsed: Boolean(saved.chatCollapsed),
    inspectorCollapsed: Boolean(saved.inspectorCollapsed),
  };
}

export function saveWorkspaceLayout(patch: Partial<WorkspaceLayoutPrefs>): WorkspaceLayoutPrefs {
  const next = { ...loadWorkspaceLayout(), ...patch };
  safeWriteJson(LAYOUT_KEY, next);
  return next;
}

export function loadPerProjectUiState(projectId: string): PerProjectUiState | null {
  if (!projectId) return null;
  return safeReadJson<PerProjectUiState>(`${PROJECT_UI_PREFIX}${projectId}`);
}

export function savePerProjectUiState(
  projectId: string,
  patch: Partial<PerProjectUiState>
): void {
  if (!projectId) return;
  const existing = loadPerProjectUiState(projectId) ?? {
    version: 1,
    bedMm: { x: 256, y: 256 },
    activePlateId: 'all' as const,
    platePlan: null,
    chatScrollTop: 0,
  };
  safeWriteJson(`${PROJECT_UI_PREFIX}${projectId}`, { ...existing, ...patch });
}

export function removePerProjectUiState(projectId: string): void {
  try {
    window.localStorage.removeItem(`${PROJECT_UI_PREFIX}${projectId}`);
  } catch {
    // ignore
  }
}

/**
 * Estimates filament mass in grams from volume in cm³ (default PLA density ~1.24 g/cm³
 * accounting for typical ~38% effective solid fraction = walls + top/bottom + 25% infill,
 * plus 100% solid reference).
 */
export function estimatePrintWeightGrams(volumeCm3: number): {
  practicalPlaGrams: number;
  solidPlaGrams: number;
} {
  const solid = Math.max(0, volumeCm3 * 1.24);
  // Typical mechanical FDM part (3 walls + 5 top/bottom + 25% gyroid infill) averages ~42% of solid volume
  const practical = Math.max(1, solid * 0.42);
  return {
    practicalPlaGrams: Math.round(practical),
    solidPlaGrams: Math.round(solid),
  };
}
