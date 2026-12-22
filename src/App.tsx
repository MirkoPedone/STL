import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  Box,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Printer,
  Sparkles,
  AlertCircle,
  X,
} from 'lucide-react';
import type { ApiConfigStatus, AppMode, PlateObject } from './types';
import { fetchApiStatus } from './lib/apiClient';
import {
  clearUserApiKeys,
  loadStoredObjects,
  loadStoredPrintConfig,
  loadUserApiKeys,
  loadViewerPrefs,
  saveStoredObjects,
  saveStoredPrintConfig,
  saveUserApiKeys,
  saveViewerPrefs,
  type UserApiKeys,
} from './lib/storage';
import { OrganicModePanel } from './components/OrganicModePanel';
import { CadModePanel, type GeneratedCadPlateItem } from './components/CadModePanel';
import { Viewer3DPanel } from './components/Viewer3DPanel';
import {
  PrintPrepPanel,
  type PrintProjectState,
  type ViewerVisualMode,
} from './components/PrintPrepPanel';
import { evaluateCompatibilityWarnings, getPrinterById } from './lib/bambuLibrary';
import { analyzeGeometriesForPrinting } from './lib/geometryAnalysis';
import { computeOptimizedPrintPlan } from './lib/printOptimizer';
import { downloadBambu3mf } from './lib/bambu3mfExporter';
import { parse3DBufferToGeometry, rotateGeometryEulerDeg } from './lib/meshUtils';

const DEFAULT_PRINT_STATE: PrintProjectState = {
  printerId: 'a1-mini',
  nozzleMm: 0.4,
  nozzleMaterial: 'stainless_steel',
  buildPlate: 'Textured PEI Plate',
  amsSystem: 'ams_lite',
  slots: [
    { slotIndex: 1, filamentId: 'bambu-pla-basic', colorHex: '#FFFFFF', colorName: 'Jade White' },
    { slotIndex: 2, filamentId: 'bambu-pla-basic', colorHex: '#1E1E1E', colorName: 'Black' },
    { slotIndex: 3, filamentId: 'bambu-pla-basic', colorHex: '#00AE42', colorName: 'Bambu Green' },
    { slotIndex: 4, filamentId: 'bambu-pla-basic', colorHex: '#FF6A13', colorName: 'Orange' },
  ],
  objectSlotMap: {},
  heightBands: [],
  supportInterfaceSlot: 0,
  priorities: { strength: 0.34, speed: 0.33, quality: 0.33 },
  overrides: {},
  useCaseText: '',
};

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  try {
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    const bin = window.atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function createObjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `obj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>(() => loadViewerPrefs().mode);
  const [apiStatus, setApiStatus] = useState<ApiConfigStatus | null>(null);
  const [backendOffline, setBackendOffline] = useState<boolean>(false);

  const [initialStore] = useState(() => loadStoredObjects());
  const [objects, setObjects] = useState<PlateObject[]>(initialStore.objects);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(initialStore.selectedObjectId);
  const [storageWarning, setStorageWarning] = useState<boolean>(false);

  const [printState, setPrintState] = useState<PrintProjectState>(() => {
    const saved = loadStoredPrintConfig<PrintProjectState>();
    if (!saved) return DEFAULT_PRINT_STATE;
    return {
      ...DEFAULT_PRINT_STATE,
      ...saved,
      slots: Array.isArray(saved.slots) && saved.slots.length > 0 ? saved.slots : DEFAULT_PRINT_STATE.slots,
      priorities: saved.priorities ?? DEFAULT_PRINT_STATE.priorities,
      overrides: saved.overrides ?? {},
      objectSlotMap: saved.objectSlotMap ?? {},
      heightBands: Array.isArray(saved.heightBands) ? saved.heightBands : [],
    };
  });
  const [viewerVisualMode, setViewerVisualMode] = useState<ViewerVisualMode>('standard');
  const snapshotGetterRef = useRef<(() => string | null) | null>(null);

  useEffect(() => {
    saveStoredPrintConfig(printState);
  }, [printState]);

  const [userKeys, setUserKeys] = useState<UserApiKeys>(() => loadUserApiKeys());
  const [geminiDraft, setGeminiDraft] = useState<string>(userKeys.geminiApiKey);
  const [hfDraft, setHfDraft] = useState<string>(userKeys.hfToken);
  const [showSecrets, setShowSecrets] = useState<boolean>(false);
  const keysDialogRef = useRef<HTMLDialogElement | null>(null);
  const geminiInputId = useId();
  const hfInputId = useId();

  const hasBrowserGemini = Boolean(userKeys.geminiApiKey.trim());
  const hasBrowserHf = Boolean(userKeys.hfToken.trim().startsWith('hf_'));

  const effectiveApiStatus: ApiConfigStatus | null = apiStatus
    ? {
        ...apiStatus,
        hasGeminiKey: hasBrowserGemini || apiStatus.hasGeminiKey,
        hasHfToken: hasBrowserHf || apiStatus.hasHfToken,
      }
    : hasBrowserGemini || hasBrowserHf
    ? {
        hasGeminiKey: hasBrowserGemini,
        hasHfToken: hasBrowserHf,
        geminiModel: 'gemini-2.5-flash',
      }
    : null;

  const openKeysDialog = () => {
    setGeminiDraft(userKeys.geminiApiKey);
    setHfDraft(userKeys.hfToken);
    setShowSecrets(false);
    keysDialogRef.current?.showModal();
  };

  const handleSaveKeys = (e: React.FormEvent) => {
    e.preventDefault();
    const next: UserApiKeys = {
      geminiApiKey: geminiDraft.trim(),
      hfToken: hfDraft.trim(),
    };
    saveUserApiKeys(next);
    setUserKeys(next);
    keysDialogRef.current?.close();
  };

  const handleClearKeys = () => {
    clearUserApiKeys();
    setUserKeys({ geminiApiKey: '', hfToken: '' });
    setGeminiDraft('');
    setHfDraft('');
    keysDialogRef.current?.close();
  };

  useEffect(() => {
    saveViewerPrefs({ mode });
  }, [mode]);

  useEffect(() => {
    const savedAll = saveStoredObjects(objects, selectedObjectId);
    setStorageWarning(!savedAll && objects.length > 0);
  }, [objects, selectedObjectId]);

  useEffect(() => {
    let mounted = true;
    fetchApiStatus()
      .then((status) => {
        if (mounted) {
          setApiStatus(status);
          setBackendOffline(false);
        }
      })
      .catch(() => {
        if (mounted) setBackendOffline(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const addPlateObject = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    showAutoScaled?: boolean
  ) => {
    const newObj: PlateObject = {
      id: createObjectId(),
      name: nextName || 'modello_3d',
      sourceLabel: nextSource ?? null,
      geometry: nextGeom,
      autoScaledNotice: Boolean(showAutoScaled),
      createdAt: Date.now(),
      onPlate: true,
    };
    setObjects((prev) => [newObj, ...prev]);
    setSelectedObjectId(newObj.id);
  };

  const handleCadModelsGenerated = (
    items: GeneratedCadPlateItem[],
    hidePreviousIds?: string[]
  ): string[] => {
    if (items.length === 0) return [];
    const now = Date.now();
    const created: PlateObject[] = items.map((item, idx) => ({
      id: createObjectId(),
      name: item.name || `pezzo_cad_${idx + 1}`,
      sourceLabel: item.sourceLabel ?? null,
      geometry: item.geometry,
      autoScaledNotice: Boolean(item.autoScaledNotice),
      createdAt: now + idx,
      onPlate: true,
    }));
    const hideSet = new Set(hidePreviousIds ?? []);
    setObjects((prev) => [
      ...created,
      ...prev.map((obj) => (hideSet.has(obj.id) ? { ...obj, onPlate: false } : obj)),
    ]);
    setSelectedObjectId(created[0].id);
    return created.map((c) => c.id);
  };

  const handleUpdateSelectedGeometry = (
    nextGeom: THREE.BufferGeometry,
    nextName?: string,
    nextSource?: string,
    clearNotice?: boolean
  ) => {
    if (!selectedObjectId) {
      addPlateObject(nextGeom, nextName, nextSource, clearNotice === false);
      return;
    }

    setObjects((prev) =>
      prev.map((obj) => {
        if (obj.id !== selectedObjectId) return obj;
        if (obj.geometry !== nextGeom) {
          obj.geometry.dispose();
        }
        return {
          ...obj,
          geometry: nextGeom,
          name: nextName ?? obj.name,
          sourceLabel: nextSource ?? obj.sourceLabel,
          autoScaledNotice: clearNotice ? false : obj.autoScaledNotice,
          onPlate: true,
        };
      })
    );
  };

  const handleSelectObject = (id: string | null) => {
    if (!id) {
      setSelectedObjectId(null);
      return;
    }
    setObjects((prev) =>
      prev.map((obj) => (obj.id === id && !obj.onPlate ? { ...obj, onPlate: true } : obj))
    );
    setSelectedObjectId(id);
  };

  const handleToggleObjectOnPlate = (id: string) => {
    let nextSelected: string | null = selectedObjectId;
    const nextObjects = objects.map((obj) => {
      if (obj.id !== id) return obj;
      const nextOnPlate = !obj.onPlate;
      if (!nextOnPlate && selectedObjectId === id) {
        const fallback = objects.find((other) => other.id !== id && other.onPlate);
        nextSelected = fallback ? fallback.id : null;
      } else if (nextOnPlate) {
        nextSelected = id;
      }
      return { ...obj, onPlate: nextOnPlate };
    });
    setObjects(nextObjects);
    setSelectedObjectId(nextSelected);
  };

  const handleDeleteObject = (id: string) => {
    const target = objects.find((obj) => obj.id === id);
    if (target) {
      target.geometry.dispose();
    }
    const remaining = objects.filter((obj) => obj.id !== id);
    setObjects(remaining);
    if (selectedObjectId === id) {
      const nextOnPlate = remaining.find((obj) => obj.onPlate);
      setSelectedObjectId(nextOnPlate ? nextOnPlate.id : null);
    }
  };

  const handleClearHistory = () => {
    for (const obj of objects) {
      obj.geometry.dispose();
    }
    setObjects([]);
    setSelectedObjectId(null);
  };

  // Print Preparation Derived Analysis, Plan & Guardrails
  const onPlateObjects = useMemo(() => objects.filter((o) => o.onPlate), [objects]);
  const selectedObject = useMemo(
    () => objects.find((o) => o.id === selectedObjectId) ?? onPlateObjects[0] ?? null,
    [objects, selectedObjectId, onPlateObjects]
  );

  const geometryAnalysis = useMemo(
    () => analyzeGeometriesForPrinting(onPlateObjects.map((o) => o.geometry)),
    [onPlateObjects]
  );

  const usedSlotIndices = useMemo(() => {
    const used = new Set<number>();
    for (const obj of onPlateObjects) {
      used.add(printState.objectSlotMap[obj.id] ?? 1);
    }
    for (const band of printState.heightBands) {
      used.add(band.slotIndex);
    }
    if (used.size === 0) used.add(1);
    return Array.from(used);
  }, [onPlateObjects, printState.objectSlotMap, printState.heightBands]);

  const activePrinter = useMemo(() => getPrinterById(printState.printerId), [printState.printerId]);

  const printPlan = useMemo(() => {
    const primarySlot = printState.slots[0];
    return computeOptimizedPrintPlan({
      printerId: printState.printerId,
      nozzleMm: printState.nozzleMm,
      primaryFilamentId: primarySlot?.filamentId ?? 'bambu-pla-basic',
      slots: printState.slots,
      activeColorCount: usedSlotIndices.length,
      heightBandCount: printState.heightBands.length > 0 ? printState.heightBands.length + 1 : 0,
      supportInterfaceSlot: printState.supportInterfaceSlot,
      priorities: printState.priorities,
      analysis: geometryAnalysis,
      overrides: printState.overrides,
    });
  }, [printState, usedSlotIndices.length, geometryAnalysis]);

  const compatibilityWarnings = useMemo(
    () =>
      evaluateCompatibilityWarnings({
        printer: activePrinter,
        nozzleMm: printState.nozzleMm,
        nozzleMaterial: printState.nozzleMaterial,
        buildPlate: printState.buildPlate,
        amsSystem: printState.amsSystem,
        activeSlots: printState.slots,
        usedSlotIndices,
        supportInterfaceSlot: printState.supportInterfaceSlot,
        plateBoundsMm: geometryAnalysis
          ? {
              x: geometryAnalysis.widthMm,
              y: geometryAnalysis.depthMm,
              z: geometryAnalysis.heightMm,
            }
          : null,
      }),
    [activePrinter, printState, usedSlotIndices, geometryAnalysis]
  );

  const handleRegisterSnapshotGetter = useCallback((getter: () => string | null) => {
    snapshotGetterRef.current = getter;
  }, []);

  const handleCaptureSnapshot = useCallback((): string | null => {
    return snapshotGetterRef.current ? snapshotGetterRef.current() : null;
  }, []);

  const handleApplyOptimalOrientation = (rotXDeg: number, rotYDeg: number) => {
    const target = selectedObject;
    if (!target) return;
    const cloned = target.geometry.clone();
    rotateGeometryEulerDeg(cloned, rotXDeg, rotYDeg, 0);
    setObjects((prev) =>
      prev.map((obj) => {
        if (obj.id !== target.id) return obj;
        obj.geometry.dispose();
        return { ...obj, geometry: cloned };
      })
    );
  };

  const handleImport3DFiles = async (files: File[]) => {
    const errors: string[] = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      let format: 'glb' | 'gltf' | 'stl' | 'obj' | 'ply' | '3mf' | null = null;
      if (lower.endsWith('.stl')) format = 'stl';
      else if (lower.endsWith('.3mf')) format = '3mf';
      else if (lower.endsWith('.glb')) format = 'glb';
      else if (lower.endsWith('.gltf')) format = 'gltf';
      else if (lower.endsWith('.obj')) format = 'obj';
      else if (lower.endsWith('.ply')) format = 'ply';

      if (!format) {
        errors.push(`"${file.name}": formato non supportato (usa .stl, .3mf, .glb, .obj o .ply).`);
        continue;
      }

      const arrayBuf = await file.arrayBuffer();
      const { geometry: loadedGeom, autoScaledFromNormalized } = await parse3DBufferToGeometry(
        arrayBuf,
        format,
        format === 'glb' || format === 'gltf' || format === 'obj'
          ? { autoScaleTinyModelsToMm: 80 }
          : undefined
      );
      addPlateObject(
        loadedGeom,
        file.name.replace(/\.(3mf|stl|glb|gltf|obj|ply)$/i, ''),
        `File locale (${file.name})`,
        autoScaledFromNormalized
      );
    }

    if (errors.length > 0) {
      throw new Error(errors.join(' '));
    }
  };

  const handleExport3mf = (fileName: string): { byteLength: number; fileName: string } | null => {
    if (onPlateObjects.length === 0) return null;
    const snapUrl = handleCaptureSnapshot();
    const thumbnailPngBytes = snapUrl ? dataUrlToUint8Array(snapUrl) : null;

    return downloadBambu3mf({
      fileName: fileName || selectedObject?.name || 'progetto_bambu',
      printerId: printState.printerId,
      nozzleMm: printState.nozzleMm,
      buildPlate: printState.buildPlate,
      slots: printState.slots,
      settings: printPlan.effectiveSettings,
      objects: onPlateObjects.map((obj) => ({
        id: obj.id,
        name: obj.name,
        geometry: obj.geometry,
        extruderSlot: Math.min(printState.slots.length, Math.max(1, printState.objectSlotMap[obj.id] ?? 1)),
      })),
      heightBands: printState.heightBands,
      thumbnailPngBytes,
    });
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-title">
          <Box size={22} className="brand-icon" aria-hidden="true" />
          <div>
            <h1>STL Workbench</h1>
            <span className="brand-subtitle">Foto → Mesh 3D &amp; CAD Parametrico per Stampa 3D</span>
          </div>
        </div>

        {/* Mode Switcher */}
        <nav className="mode-switcher" aria-label="Modalità di generazione 3D">
          <button
            type="button"
            className={`mode-tab ${mode === 'organic' ? 'active' : ''}`}
            aria-pressed={mode === 'organic'}
            onClick={() => setMode('organic')}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>1. Foto → 3D Organico</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'cad' ? 'active' : ''}`}
            aria-pressed={mode === 'cad'}
            onClick={() => setMode('cad')}
          >
            <Compass size={15} aria-hidden="true" />
            <span>2. Pezzo Tecnico / CAD</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'print' ? 'active' : ''}`}
            aria-pressed={mode === 'print'}
            onClick={() => setMode('print')}
          >
            <Printer size={15} aria-hidden="true" />
            <span>3. Prepara Stampa (.3MF)</span>
          </button>
        </nav>

        {/* API Status Indicators & Browser Key Config */}
        <div className="api-status-pills" aria-label="Stato configurazione API">
          {backendOffline ? (
            <span className="env-pill pill-err">
              <AlertCircle size={13} aria-hidden="true" /> Backend offline (:3001)
            </span>
          ) : (
            <>
              <span className={`env-pill ${effectiveApiStatus?.hasGeminiKey ? 'pill-ok' : 'pill-warn'}`}>
                {effectiveApiStatus?.hasGeminiKey ? (
                  <CheckCircle2 size={13} aria-hidden="true" />
                ) : (
                  <AlertCircle size={13} aria-hidden="true" />
                )}
                <span>
                  Gemini API:{' '}
                  {hasBrowserGemini
                    ? 'Attiva (Browser)'
                    : apiStatus?.hasGeminiKey
                    ? 'Attiva (Server)'
                    : 'Non configurata'}
                </span>
              </span>
              <span className={`env-pill ${effectiveApiStatus?.hasHfToken ? 'pill-ok' : 'pill-neutral'}`}>
                <Layers size={13} aria-hidden="true" />
                <span>
                  HF Token:{' '}
                  {hasBrowserHf
                    ? 'Attivo (Browser)'
                    : apiStatus?.hasHfToken
                    ? 'Attivo (Server)'
                    : 'Free Anonimo'}
                </span>
              </span>
            </>
          )}
          <button type="button" className="btn-api-keys" onClick={openKeysDialog}>
            <KeyRound size={13} aria-hidden="true" />
            <span>Chiavi API</span>
          </button>
        </div>
      </header>

      <main className="workbench-main">
        {/* Left Control Column */}
        <aside className="control-sidebar" aria-label="Configurazione input e generazione">
          <div className="sidebar-mode-intro">
            {mode === 'organic' ? (
              <>
                <h2>Foto → 3D Organico (Image-to-3D)</h2>
                <p>
                  Ideale per miniature, statue, oggetti artistici e forme libere tramite Hugging Face Spaces gratuiti.
                </p>
              </>
            ) : mode === 'cad' ? (
              <>
                <h2>Pezzo Tecnico / CAD (Foto + Misure)</h2>
                <p>
                  Ideale per staffe, supporti, boccole, ganci e ricambi funzionali in scala millimetrica esatta.
                </p>
              </>
            ) : (
              <>
                <h2>Prepara Stampa .3MF (Bambu Studio)</h2>
                <p>
                  Ottimizza stampante, filamenti Bambu Lab, colori AMS, supporti e parametri con export .3MF pronto da aprire in Bambu Studio.
                </p>
              </>
            )}
          </div>

          <div hidden={mode !== 'organic'}>
            <OrganicModePanel
              apiStatus={effectiveApiStatus}
              onModelGenerated={addPlateObject}
            />
          </div>

          <div hidden={mode !== 'cad'}>
            <CadModePanel
              apiStatus={effectiveApiStatus}
              onModelsGenerated={handleCadModelsGenerated}
              onCaptureSnapshot={handleCaptureSnapshot}
            />
          </div>

          <div hidden={mode !== 'print'}>
            <PrintPrepPanel
              state={printState}
              onChangeState={setPrintState}
              plan={printPlan}
              warnings={compatibilityWarnings}
              analysis={geometryAnalysis}
              onPlateObjects={onPlateObjects}
              viewerVisualMode={viewerVisualMode}
              onChangeViewerVisualMode={setViewerVisualMode}
              onApplyOptimalOrientation={handleApplyOptimalOrientation}
              onImport3DFiles={handleImport3DFiles}
              onExport3mf={handleExport3mf}
              onCaptureSnapshot={handleCaptureSnapshot}
              apiStatus={effectiveApiStatus}
              defaultExportName={selectedObject?.name ?? 'progetto_bambu'}
            />
          </div>
        </aside>

        {/* Right 3D Print Plate & STL/3MF Export Area */}
        <Viewer3DPanel
          objects={objects}
          selectedObjectId={selectedObjectId}
          storageWarning={storageWarning}
          visualMode={mode === 'print' ? viewerVisualMode : 'standard'}
          overhangThresholdDeg={printPlan.effectiveSettings.support_threshold_angle}
          amsSlots={printState.slots}
          objectSlotMap={printState.objectSlotMap}
          heightBands={printState.heightBands}
          syncedPrinterBed={
            mode === 'print'
              ? {
                  widthMm: activePrinter.buildVolume.x,
                  depthMm: activePrinter.buildVolume.y,
                  label: activePrinter.shortName,
                }
              : null
          }
          onRegisterSnapshotGetter={handleRegisterSnapshotGetter}
          onQuickExport3mf={(name) => handleExport3mf(name)}
          onAddObject={addPlateObject}
          onUpdateSelectedGeometry={handleUpdateSelectedGeometry}
          onSelectObject={handleSelectObject}
          onToggleObjectOnPlate={handleToggleObjectOnPlate}
          onDeleteObject={handleDeleteObject}
          onClearHistory={handleClearHistory}
        />
      </main>

      <dialog
        ref={keysDialogRef}
        className="api-keys-dialog"
        aria-labelledby="api-keys-dialog-title"
        onClick={(e) => {
          if (e.target === keysDialogRef.current) {
            keysDialogRef.current.close();
          }
        }}
      >
        <form className="api-keys-form" onSubmit={handleSaveKeys}>
          <div className="api-keys-dialog-header">
            <h2 id="api-keys-dialog-title">Chiavi API personali (solo browser)</h2>
            <button
              type="button"
              className="btn-dialog-close"
              onClick={() => keysDialogRef.current?.close()}
              aria-label="Chiudi finestra chiavi API"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <p className="api-keys-note">
            Le chiavi inserite qui vengono salvate esclusivamente nel <code>localStorage</code> del tuo browser
            (sul tuo dispositivo) e inviate solo al momento della richiesta. Non vengono mai salvate sul server.
          </p>

          <div className="api-keys-field">
            <label htmlFor={geminiInputId}>Gemini API Key (opzionale per CAD / Pre-check)</label>
            <input
              id={geminiInputId}
              type={showSecrets ? 'text' : 'password'}
              value={geminiDraft}
              onChange={(e) => setGeminiDraft(e.target.value)}
              placeholder="AIza..."
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="api-keys-field">
            <label htmlFor={hfInputId}>Hugging Face Token (opzionale, per più quota ZeroGPU)</label>
            <input
              id={hfInputId}
              type={showSecrets ? 'text' : 'password'}
              value={hfDraft}
              onChange={(e) => setHfDraft(e.target.value)}
              placeholder="hf_..."
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="api-keys-toggle-row">
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => setShowSecrets((v) => !v)}
            >
              {showSecrets ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              <span>{showSecrets ? 'Nascondi chiavi' : 'Mostra chiavi'}</span>
            </button>
          </div>

          <div className="api-keys-dialog-actions">
            {(hasBrowserGemini || hasBrowserHf) && (
              <button
                type="button"
                className="btn-secondary btn-danger-outline"
                onClick={handleClearKeys}
              >
                Cancella chiavi
              </button>
            )}
            <div className="api-keys-actions-right">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => keysDialogRef.current?.close()}
              >
                Annulla
              </button>
              <button type="submit" className="btn-primary">
                Salva nel browser
              </button>
            </div>
          </div>
        </form>
      </dialog>
    </div>
  );
};
