import React, { useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Droplets,
  Eye,
  FileUp,
  Flame,
  FolderOpen,
  Info,
  Layers,
  Loader2,
  Palette,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { ApiConfigStatus, PlateObject } from '../types';
import {
  BAMBU_BUILD_PLATES,
  BAMBU_FILAMENTS,
  BAMBU_PRINTERS,
  getFilamentById,
  getPrinterById,
  type AmsSlotConfig,
  type AmsSystemType,
  type BambuPrinterId,
  type BuildPlateType,
  type CompatibilityWarning,
  type HeightColorBand,
  type NozzleDiameterMm,
  type NozzleMaterial,
} from '../lib/bambuLibrary';
import type { GeometryPrintAnalysis } from '../lib/geometryAnalysis';
import type {
  BambuProcessSettings,
  BrimType,
  InfillPattern,
  OptimizedPrintPlan,
  PrintPriorities,
  SeamPosition,
  SupportStyle,
  SupportType,
  WallGenerator,
} from '../lib/printOptimizer';
import { optimizePrintWithGeminiApi, type GeminiPrintAdvice } from '../lib/apiClient';
import { PriorityTriangleChart } from './PriorityTriangleChart';

export interface PrintProjectState {
  printerId: BambuPrinterId;
  nozzleMm: NozzleDiameterMm;
  nozzleMaterial: NozzleMaterial;
  buildPlate: BuildPlateType;
  amsSystem: AmsSystemType;
  slots: AmsSlotConfig[];
  /** Map from PlateObject.id -> 1-indexed AMS slot */
  objectSlotMap: Record<string, number>;
  heightBands: HeightColorBand[];
  supportInterfaceSlot: number; // 0 = auto/same filament
  priorities: PrintPriorities;
  overrides: Partial<BambuProcessSettings>;
  useCaseText: string;
}

export type ViewerVisualMode = 'standard' | 'overhang' | 'multicolor';

export interface PrintPrepPanelProps {
  state: PrintProjectState;
  onChangeState: (updater: (prev: PrintProjectState) => PrintProjectState) => void;
  plan: OptimizedPrintPlan;
  warnings: CompatibilityWarning[];
  analysis: GeometryPrintAnalysis | null;
  onPlateObjects: PlateObject[];
  viewerVisualMode: ViewerVisualMode;
  onChangeViewerVisualMode: (mode: ViewerVisualMode) => void;
  onApplyOptimalOrientation: (rotXDeg: number, rotYDeg: number) => void;
  onImport3DFiles: (files: File[]) => Promise<void>;
  onExport3mf: (fileName: string) => { byteLength: number; fileName: string } | null;
  onCaptureSnapshot: () => string | null;
  apiStatus: ApiConfigStatus | null;
  defaultExportName: string;
}

type BambuTabId = 'quality' | 'strength' | 'speed' | 'support' | 'others';

const BAMBU_TABS: Array<{ id: BambuTabId; label: string }> = [
  { id: 'quality', label: 'Quality' },
  { id: 'strength', label: 'Strength' },
  { id: 'speed', label: 'Speed' },
  { id: 'support', label: 'Support' },
  { id: 'others', label: 'Others' },
];

const QUICK_USE_CASES = [
  'Pezzo decorativo / miniatura da mensola (estetica al top)',
  'Staffa o gancio meccanico robusto sotto carico (interno)',
  'Pezzo funzionale da esterno / esposto al sole o umidità',
  'Prototipo rapido per verificare incastri e misure',
];

export const PrintPrepPanel: React.FC<PrintPrepPanelProps> = ({
  state,
  onChangeState,
  plan,
  warnings,
  analysis,
  onPlateObjects,
  viewerVisualMode,
  onChangeViewerVisualMode,
  onApplyOptimalOrientation,
  onImport3DFiles,
  onExport3mf,
  onCaptureSnapshot,
  apiStatus,
  defaultExportName,
}) => {
  const printer = getPrinterById(state.printerId);
  const effective = plan.effectiveSettings;
  const auto = plan.autoSettings;
  const overrideCount = Object.keys(state.overrides).length;

  const [activeBambuTab, setActiveBambuTab] = useState<BambuTabId>('quality');
  const [expandedSlotSpec, setExpandedSlotSpec] = useState<number | null>(1);
  const [exportName, setExportName] = useState<string>(defaultExportName || 'progetto_bambu');
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiAdvice, setAiAdvice] = useState<GeminiPrintAdvice | null>(null);
  const [aiAppliedMsg, setAiAppliedMsg] = useState<string | null>(null);
  const [orientationAppliedMsg, setOrientationAppliedMsg] = useState<string | null>(null);
  const [isDraggingModel, setIsDraggingModel] = useState<boolean>(false);
  const [importBusy, setImportBusy] = useState<boolean>(false);
  const [importError, setImportError] = useState<string | null>(null);
  const modelFileInputRef = useRef<HTMLInputElement | null>(null);

  const printerSelectId = useId();
  const nozzleSelectId = useId();
  const nozzleMatId = useId();
  const plateSelectId = useId();
  const amsSelectId = useId();
  const useCaseInputId = useId();
  const exportNameInputId = useId();
  const tabBaseId = useId();

  // Keep exportName synced if user hasn't typed a custom name
  React.useEffect(() => {
    if (defaultExportName) {
      setExportName(defaultExportName.replace(/\.(3mf|stl|glb|gltf|obj|ply)$/i, ''));
    }
  }, [defaultExportName]);

  const setOverride = <K extends keyof BambuProcessSettings>(key: K, value: BambuProcessSettings[K]) => {
    onChangeState((prev) => ({
      ...prev,
      overrides: {
        ...prev.overrides,
        [key]: value,
      },
    }));
  };

  const clearOverrides = () => {
    onChangeState((prev) => ({ ...prev, overrides: {} }));
  };

  const handlePrinterChange = (nextPrinterId: BambuPrinterId) => {
    const nextPrinter = getPrinterById(nextPrinterId);
    onChangeState((prev) => {
      const nextAms = prev.amsSystem === 'none' ? 'none' : nextPrinter.defaultAms;
      const trimmedSlots = prev.slots.slice(0, Math.max(1, nextPrinter.maxAmsSlots));
      return {
        ...prev,
        printerId: nextPrinterId,
        nozzleMaterial: nextPrinter.defaultNozzleMaterial,
        amsSystem: nextAms,
        slots: trimmedSlots,
      };
    });
  };

  const handleAmsChange = (nextAms: AmsSystemType) => {
    onChangeState((prev) => {
      let nextSlots = [...prev.slots];
      if (nextAms === 'none') {
        nextSlots = nextSlots.slice(0, 1);
      } else if (nextSlots.length < 2) {
        nextSlots.push({
          slotIndex: 2,
          filamentId: 'bambu-pla-basic',
          colorHex: '#1E1E1E',
          colorName: 'Black',
        });
      }
      return {
        ...prev,
        amsSystem: nextAms,
        slots: nextSlots,
        supportInterfaceSlot: nextAms === 'none' ? 0 : prev.supportInterfaceSlot,
      };
    });
  };

  const handleAddSlot = () => {
    onChangeState((prev) => {
      if (prev.slots.length >= printer.maxAmsSlots) return prev;
      const nextIdx = prev.slots.length + 1;
      const defaultSwatches = [
        { hex: '#FFFFFF', name: 'Jade White' },
        { hex: '#1E1E1E', name: 'Black' },
        { hex: '#00AE42', name: 'Bambu Green' },
        { hex: '#FF6A13', name: 'Orange' },
        { hex: '#0086D6', name: 'Cyan' },
        { hex: '#C12E1F', name: 'Red' },
        { hex: '#F4EE2A', name: 'Yellow' },
        { hex: '#8E9089', name: 'Gray' },
      ];
      const sw = defaultSwatches[(nextIdx - 1) % defaultSwatches.length];
      return {
        ...prev,
        slots: [
          ...prev.slots,
          {
            slotIndex: nextIdx,
            filamentId: 'bambu-pla-basic',
            colorHex: sw.hex,
            colorName: sw.name,
          },
        ],
      };
    });
  };

  const handleRemoveSlot = (slotIndex: number) => {
    onChangeState((prev) => {
      if (prev.slots.length <= 1) return prev;
      const filtered = prev.slots
        .filter((s) => s.slotIndex !== slotIndex)
        .map((s, idx) => ({ ...s, slotIndex: idx + 1 }));
      const nextObjMap: Record<string, number> = {};
      for (const [objId, sIdx] of Object.entries(prev.objectSlotMap)) {
        nextObjMap[objId] = Math.min(filtered.length, Math.max(1, sIdx));
      }
      return {
        ...prev,
        slots: filtered,
        objectSlotMap: nextObjMap,
        supportInterfaceSlot:
          prev.supportInterfaceSlot === slotIndex
            ? 0
            : Math.min(filtered.length, prev.supportInterfaceSlot),
        heightBands: prev.heightBands.map((b) => ({
          ...b,
          slotIndex: Math.min(filtered.length, b.slotIndex),
        })),
      };
    });
  };

  const handleUpdateSlot = (slotIndex: number, patch: Partial<AmsSlotConfig>) => {
    onChangeState((prev) => ({
      ...prev,
      slots: prev.slots.map((s) => (s.slotIndex === slotIndex ? { ...s, ...patch } : s)),
    }));
  };

  const handleAddHeightBand = () => {
    const maxZ = analysis?.heightMm ?? 20;
    onChangeState((prev) => {
      const lastTo = prev.heightBands.length > 0 ? prev.heightBands[prev.heightBands.length - 1].toMm : 0;
      const fromMm = Number(Math.min(maxZ, lastTo).toFixed(1));
      const toMm = Number(Math.min(maxZ, Math.max(fromMm + 2, maxZ)).toFixed(1));
      const nextSlot = prev.slots.length >= 2 ? ((prev.heightBands.length % prev.slots.length) + 1) : 1;
      return {
        ...prev,
        heightBands: [
          ...prev.heightBands,
          {
            id: `band-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fromMm,
            toMm,
            slotIndex: nextSlot,
          },
        ],
      };
    });
    if (viewerVisualMode !== 'multicolor') {
      onChangeViewerVisualMode('multicolor');
    }
  };

  const handleRunGeminiOptimize = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const snapshot = onCaptureSnapshot();
      const result = await optimizePrintWithGeminiApi({
        useCase: state.useCaseText,
        printerName: printer.name,
        printerEnclosed: printer.enclosed,
        maxBedTempC: printer.maxBedTempC,
        nozzleMm: state.nozzleMm,
        nozzleMaterial: state.nozzleMaterial,
        buildPlate: state.buildPlate,
        amsSystem: state.amsSystem,
        availableFilaments: BAMBU_FILAMENTS.map((f) => ({
          id: f.id,
          name: f.name,
          materialType: f.materialType,
        })),
        currentSlotFilaments: state.slots.map((s) => ({
          slotIndex: s.slotIndex,
          filamentId: s.filamentId,
          name: getFilamentById(s.filamentId).name,
          colorName: s.colorName,
        })),
        geometryStats: analysis
          ? {
              widthMm: analysis.widthMm,
              depthMm: analysis.depthMm,
              heightMm: analysis.heightMm,
              volumeCm3: analysis.volumeCm3,
              bedContactAreaMm2: analysis.bedContactAreaMm2,
              overhangPercent45: analysis.overhangPercent45,
              overhangPercent60: analysis.overhangPercent60,
              stabilityRatio: analysis.stabilityRatio,
              triangles: analysis.triangles,
            }
          : null,
        snapshotBase64: snapshot ?? undefined,
      });
      setAiAdvice(result);
      setAiAppliedMsg(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Errore durante la consulenza Gemini.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiAdvice = () => {
    if (!aiAdvice) return;
    const validFilament = BAMBU_FILAMENTS.some((f) => f.id === aiAdvice.recommendedFilamentId)
      ? aiAdvice.recommendedFilamentId
      : state.slots[0]?.filamentId ?? 'bambu-pla-basic';
    const filName = getFilamentById(validFilament).name;
    const walls = Math.max(2, Math.min(8, Math.round(aiAdvice.recommendedWallLoops)));
    const infill = Math.max(5, Math.min(100, Math.round(aiAdvice.recommendedInfillPercent)));

    onChangeState((prev) => ({
      ...prev,
      slots: prev.slots.map((s, idx) =>
        idx === 0 ? { ...s, filamentId: validFilament } : s
      ),
      priorities: {
        strength: Math.max(0, aiAdvice.strengthPercent) / 100,
        speed: Math.max(0, aiAdvice.speedPercent) / 100,
        quality: Math.max(0, aiAdvice.qualityPercent) / 100,
      },
      overrides: {
        ...prev.overrides,
        enable_support: aiAdvice.enableSupport,
        support_type: aiAdvice.supportType,
        support_style: aiAdvice.supportStyle,
        support_on_build_plate_only: aiAdvice.supportOnBuildPlateOnly,
        brim_type: aiAdvice.brimType,
        wall_loops: walls,
        sparse_infill_density: infill,
        sparse_infill_pattern: aiAdvice.recommendedInfillPattern,
      },
    }));

    setAiAppliedMsg(
      `Consigli applicati! Aggiornati Slot 1 (${filName}), Triangolo (R ${Math.round(
        aiAdvice.strengthPercent
      )}% · V ${Math.round(aiAdvice.speedPercent)}% · Q ${Math.round(
        aiAdvice.qualityPercent
      )}%), ${walls} pareti, infill ${infill}% ${aiAdvice.recommendedInfillPattern}, supporti ${
        aiAdvice.enableSupport ? 'attivi' : 'off'
      }. Ora clicca "Esporta .3MF" qui sotto.`
    );
  };

  const handleDoExport3mf = () => {
    setExportFeedback(null);
    setExportError(null);
    try {
      const res = onExport3mf(exportName || 'progetto_bambu');
      if (!res) {
        setExportError('Nessun modello presente sul piatto da esportare.');
        return;
      }
      const kb = (res.byteLength / 1024).toFixed(1);
      setExportFeedback(
        `Esportato ${res.fileName} (${kb} KB) con profili ${printer.shortName}, ${state.slots.length} slot filamento e impostazioni Bambu Studio.`
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Errore durante la creazione del file .3MF.');
    }
  };

  const handleModelFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setImportError(null);
    setImportBusy(true);
    try {
      await onImport3DFiles(files);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Impossibile caricare il file 3D selezionato.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleBambuTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % BAMBU_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + BAMBU_TABS.length) % BAMBU_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = BAMBU_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = BAMBU_TABS[nextIdx];
      setActiveBambuTab(nextTab.id);
      const btn = document.getElementById(`${tabBaseId}-tab-${nextTab.id}`);
      btn?.focus();
    }
  };

  const isOverridden = (key: keyof BambuProcessSettings) =>
    Object.prototype.hasOwnProperty.call(state.overrides, key);

  return (
    <div className="print-prep-panel">
      {/* 0. Carica file .STL / .3MF (Drag & Drop o Pulsante) */}
      <section className="panel-block" aria-label="Carica file STL o 3MF">
        <div className="block-header-row">
          <span className="field-label print-section-title">
            <FileUp size={15} aria-hidden="true" />
            Modello 3D da preparare (.STL / .3MF)
          </span>
          <span className="field-counter">
            {onPlateObjects.length} {onPlateObjects.length === 1 ? 'sul piatto' : 'sul piatto'}
          </span>
        </div>

        <input
          ref={modelFileInputRef}
          type="file"
          accept=".stl,.3mf,.glb,.gltf,.obj,.ply"
          multiple
          className="visually-hidden"
          onChange={(e) => {
            if (e.target.files) {
              void handleModelFilesSelected(e.target.files);
            }
            e.target.value = '';
          }}
        />

        <div
          className={`dropzone-area model-dropzone-area ${isDraggingModel ? 'dragging' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => modelFileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              modelFileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingModel(true);
          }}
          onDragLeave={() => setIsDraggingModel(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingModel(false);
            if (e.dataTransfer.files?.length) {
              void handleModelFilesSelected(e.dataTransfer.files);
            }
          }}
        >
          {importBusy ? (
            <Loader2 size={20} className="spin-icon" aria-hidden="true" />
          ) : (
            <FolderOpen size={20} aria-hidden="true" />
          )}
          <div className="dropzone-text">
            <strong>Trascina qui un file .STL o .3MF (oppure clicca)</strong>
            <span>Supporta anche .GLB, .OBJ, .PLY · Puoi caricare più file sul piatto</span>
          </div>
        </div>

        <div className="model-upload-actions">
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={importBusy}
            onClick={() => modelFileInputRef.current?.click()}
          >
            <FolderOpen size={13} aria-hidden="true" /> Scegli file .STL / .3MF
          </button>
          {onPlateObjects.length > 0 && (
            <span className="loaded-models-summary" title={onPlateObjects.map((o) => o.name).join(', ')}>
              Caricati: <strong>{onPlateObjects.map((o) => o.name).join(', ')}</strong>
            </span>
          )}
        </div>

        {importError && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{importError}</span>
          </div>
        )}
      </section>

      {/* 1. Stampante, Ugello & Piatto */}
      <section className="panel-block" aria-label="Configurazione stampante Bambu Lab">
        <div className="block-header-row">
          <span className="field-label print-section-title">
            <Printer size={15} aria-hidden="true" />
            1. Stampante, Ugello &amp; Piatto
          </span>
          <span className="field-counter">
            {printer.buildVolume.x}×{printer.buildVolume.y}×{printer.buildVolume.z} mm
          </span>
        </div>

        <div className="print-grid-2">
          <div className="print-field">
            <label htmlFor={printerSelectId} className="field-label-sm">
              Modello Stampante
            </label>
            <select
              id={printerSelectId}
              value={state.printerId}
              onChange={(e) => handlePrinterChange(e.target.value as BambuPrinterId)}
            >
              {BAMBU_PRINTERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="print-field">
            <label htmlFor={amsSelectId} className="field-label-sm">
              Sistema Multicolore
            </label>
            <select
              id={amsSelectId}
              value={state.amsSystem}
              onChange={(e) => handleAmsChange(e.target.value as AmsSystemType)}
            >
              <option value="none">Bobina Esterna (1 colore)</option>
              <option value="ams_lite">AMS Lite (fino a 4 slot)</option>
              <option value="ams">AMS Standard (fino a 8 slot)</option>
              <option value="ams_2_pro">AMS 2 Pro / HT</option>
            </select>
          </div>
        </div>

        <div className="print-grid-3">
          <div className="print-field">
            <label htmlFor={nozzleSelectId} className="field-label-sm">
              Ugello
            </label>
            <select
              id={nozzleSelectId}
              value={state.nozzleMm}
              onChange={(e) =>
                onChangeState((prev) => ({
                  ...prev,
                  nozzleMm: Number(e.target.value) as NozzleDiameterMm,
                }))
              }
            >
              {printer.supportedNozzles.map((n) => (
                <option key={n} value={n}>
                  {n} mm
                </option>
              ))}
            </select>
          </div>

          <div className="print-field">
            <label htmlFor={nozzleMatId} className="field-label-sm">
              Acciaio
            </label>
            <select
              id={nozzleMatId}
              value={state.nozzleMaterial}
              onChange={(e) =>
                onChangeState((prev) => ({
                  ...prev,
                  nozzleMaterial: e.target.value as NozzleMaterial,
                }))
              }
            >
              <option value="stainless_steel">Inox (Serie)</option>
              <option value="hardened_steel">Temperato (CF)</option>
            </select>
          </div>

          <div className="print-field">
            <label htmlFor={plateSelectId} className="field-label-sm">
              Piatto
            </label>
            <select
              id={plateSelectId}
              value={state.buildPlate}
              onChange={(e) =>
                onChangeState((prev) => ({
                  ...prev,
                  buildPlate: e.target.value as BuildPlateType,
                }))
              }
            >
              {BAMBU_BUILD_PLATES.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="field-hint">{printer.notes}</p>
      </section>

      {/* 2. Libreria Filamenti & Slot AMS */}
      <section className="panel-block" aria-label="Libreria filamenti Bambu Lab e slot AMS">
        <div className="block-header-row">
          <span className="field-label print-section-title">
            <Palette size={15} aria-hidden="true" />
            2. Filamenti &amp; Slot {state.amsSystem === 'none' ? 'Esterno' : 'AMS'}
          </span>
          {state.amsSystem !== 'none' && state.slots.length < printer.maxAmsSlots && (
            <button type="button" className="btn-secondary btn-sm" onClick={handleAddSlot}>
              <Plus size={13} aria-hidden="true" /> Aggiungi Slot
            </button>
          )}
        </div>

        <div className="ams-slots-list">
          {state.slots.map((slot) => {
            const fil = getFilamentById(slot.filamentId);
            const isExpanded = expandedSlotSpec === slot.slotIndex;
            return (
              <div key={slot.slotIndex} className="ams-slot-card">
                <div className="ams-slot-header">
                  <span
                    className="ams-slot-badge"
                    style={{ backgroundColor: slot.colorHex }}
                    aria-hidden="true"
                  />
                  <strong className="ams-slot-title">Slot {slot.slotIndex}</strong>
                  <select
                    aria-label={`Filamento Slot ${slot.slotIndex}`}
                    className="ams-filament-select"
                    value={slot.filamentId}
                    onChange={(e) => {
                      const nextFil = getFilamentById(e.target.value);
                      const firstSwatch = nextFil.swatches[0];
                      handleUpdateSlot(slot.slotIndex, {
                        filamentId: e.target.value,
                        colorHex: firstSwatch?.hex ?? slot.colorHex,
                        colorName: firstSwatch?.name ?? slot.colorName,
                      });
                    }}
                  >
                    <optgroup label="Bambu Lab Ufficiali">
                      {BAMBU_FILAMENTS.filter((f) => f.vendor === 'Bambu').map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Profili Generici (Altre marche)">
                      {BAMBU_FILAMENTS.filter((f) => f.vendor === 'Generic').map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>

                  <button
                    type="button"
                    className={`btn-icon-mini ${isExpanded ? 'active' : ''}`}
                    title="Mostra scheda tecnica e consigli filamento"
                    aria-label={`Scheda tecnica Slot ${slot.slotIndex}`}
                    onClick={() => setExpandedSlotSpec(isExpanded ? null : slot.slotIndex)}
                  >
                    <Info size={14} aria-hidden="true" />
                  </button>

                  {state.slots.length > 1 && (
                    <button
                      type="button"
                      className="btn-icon-mini btn-icon-danger"
                      title="Rimuovi slot"
                      aria-label={`Rimuovi Slot ${slot.slotIndex}`}
                      onClick={() => handleRemoveSlot(slot.slotIndex)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Official Swatches + Custom Color Picker */}
                <div className="swatch-row">
                  {fil.swatches.slice(0, 10).map((sw) => (
                    <button
                      key={sw.name}
                      type="button"
                      className={`swatch-dot ${slot.colorHex.toLowerCase() === sw.hex.toLowerCase() ? 'selected' : ''}`}
                      style={{ backgroundColor: sw.hex }}
                      title={`${sw.name} (${sw.hex})`}
                      aria-label={`Colore ${sw.name}`}
                      onClick={() =>
                        handleUpdateSlot(slot.slotIndex, { colorHex: sw.hex, colorName: sw.name })
                      }
                    />
                  ))}
                  <label className="custom-color-label" title="Colore personalizzato">
                    <input
                      type="color"
                      className="custom-color-input"
                      value={slot.colorHex}
                      aria-label={`Colore personalizzato Slot ${slot.slotIndex}`}
                      onChange={(e) =>
                        handleUpdateSlot(slot.slotIndex, {
                          colorHex: e.target.value.toUpperCase(),
                          colorName: 'Custom',
                        })
                      }
                    />
                  </label>
                  <span className="swatch-name-tag">{slot.colorName}</span>
                </div>

                {/* Expandable Bambu Filament Spec Sheet */}
                {isExpanded && (
                  <div className="filament-spec-card">
                    <div className="spec-pills-row">
                      <span className="spec-pill">
                        <Flame size={11} aria-hidden="true" /> {fil.nozzleTempC}°C / Piatto {fil.bedTemps[state.buildPlate]}°C
                      </span>
                      <span className="spec-pill">MVS {fil.maxVolumetricSpeed} mm³/s</span>
                      <span className="spec-pill">HDT {fil.hdtC}°C</span>
                      <span className="spec-pill">
                        <Droplets size={11} aria-hidden="true" /> Essicca: {fil.drying.required} ({fil.drying.tempC}°C · {fil.drying.hours}h)
                      </span>
                    </div>
                    <p className="spec-best-for">{fil.bestFor}</p>
                    <ul className="spec-tips-list">
                      {fil.tips.map((tip, idx) => (
                        <li key={idx}>• {tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Multi-Object Slot Assignment & Height Color Bands */}
        {state.slots.length > 1 && (
          <details className="tech-details">
            <summary>
              <Layers size={14} aria-hidden="true" />
              <span>Assegnazione Colori (Oggetti, Fasce Z &amp; Interfaccia Supporti)</span>
            </summary>
            <div className="details-body">
              {onPlateObjects.length > 0 && (
                <div className="multicolor-subblock">
                  <span className="field-label-sm">Colore base per oggetto sul piatto:</span>
                  {onPlateObjects.map((obj) => {
                    const assignedSlot = state.objectSlotMap[obj.id] ?? 1;
                    return (
                      <div key={obj.id} className="object-slot-row">
                        <span className="object-slot-name" title={obj.name}>
                          {obj.name}
                        </span>
                        <select
                          aria-label={`Slot filamento per ${obj.name}`}
                          value={assignedSlot}
                          onChange={(e) => {
                            const nextSlot = Number(e.target.value);
                            onChangeState((prev) => ({
                              ...prev,
                              objectSlotMap: { ...prev.objectSlotMap, [obj.id]: nextSlot },
                            }));
                            onChangeViewerVisualMode('multicolor');
                          }}
                        >
                          {state.slots.map((s) => (
                            <option key={s.slotIndex} value={s.slotIndex}>
                              Slot {s.slotIndex} — {s.colorName} ({getFilamentById(s.filamentId).materialType})
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Support Interface Dedicated Slot */}
              <div className="multicolor-subblock">
                <label className="field-label-sm" htmlFor={`${tabBaseId}-sup-int`}>
                  Slot dedicato Interfaccia Supporti (stacco pulito Z-gap 0 mm):
                </label>
                <select
                  id={`${tabBaseId}-sup-int`}
                  value={state.supportInterfaceSlot}
                  onChange={(e) =>
                    onChangeState((prev) => ({
                      ...prev,
                      supportInterfaceSlot: Number(e.target.value),
                    }))
                  }
                >
                  <option value={0}>Stesso filamento del modello (Auto)</option>
                  {state.slots.map((s) => (
                    <option key={s.slotIndex} value={s.slotIndex}>
                      Slot {s.slotIndex} — {getFilamentById(s.filamentId).name} ({s.colorName})
                    </option>
                  ))}
                </select>
              </div>

              {/* Height-Range Color Bands */}
              <div className="multicolor-subblock">
                <div className="block-header-row">
                  <span className="field-label-sm">Cambio colore per fascia altezza Z (loghi/targhette):</span>
                  <button type="button" className="btn-secondary btn-sm" onClick={handleAddHeightBand}>
                    <Plus size={12} aria-hidden="true" /> Fascia Z
                  </button>
                </div>

                {state.heightBands.length === 0 ? (
                  <p className="field-hint">
                    Nessuna fascia Z attiva. Aggiungi una fascia per cambiare colore automaticamente a una data altezza (es. testo in rilievo da 2.0 a 4.0 mm).
                  </p>
                ) : (
                  <div className="height-bands-list">
                    {state.heightBands.map((band) => (
                      <div key={band.id} className="height-band-row">
                        <input
                          type="number"
                          step="0.2"
                          min="0"
                          value={band.fromMm}
                          aria-label="Da altezza mm"
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            onChangeState((prev) => ({
                              ...prev,
                              heightBands: prev.heightBands.map((b) =>
                                b.id === band.id ? { ...b, fromMm: val } : b
                              ),
                            }));
                          }}
                        />
                        <span>→</span>
                        <input
                          type="number"
                          step="0.2"
                          min="0.2"
                          value={band.toMm}
                          aria-label="A altezza mm"
                          onChange={(e) => {
                            const val = Math.max(0.2, Number(e.target.value) || 0.2);
                            onChangeState((prev) => ({
                              ...prev,
                              heightBands: prev.heightBands.map((b) =>
                                b.id === band.id ? { ...b, toMm: val } : b
                              ),
                            }));
                          }}
                        />
                        <span className="unit-tag">mm</span>
                        <select
                          aria-label="Slot colore fascia"
                          value={band.slotIndex}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            onChangeState((prev) => ({
                              ...prev,
                              heightBands: prev.heightBands.map((b) =>
                                b.id === band.id ? { ...b, slotIndex: val } : b
                              ),
                            }));
                          }}
                        >
                          {state.slots.map((s) => (
                            <option key={s.slotIndex} value={s.slotIndex}>
                              Slot {s.slotIndex} ({s.colorName})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-icon-mini btn-icon-danger"
                          aria-label="Elimina fascia"
                          onClick={() =>
                            onChangeState((prev) => ({
                              ...prev,
                              heightBands: prev.heightBands.filter((b) => b.id !== band.id),
                            }))
                          }
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </details>
        )}
      </section>

      {/* 3. Guardrail & Avvisi di Compatibilità */}
      {warnings.length > 0 && (
        <section className="guardrails-stack" aria-label="Avvisi compatibilità hardware e filamenti">
          {warnings.map((w) => (
            <div
              key={w.id}
              className={`inline-callout ${
                w.severity === 'error'
                  ? 'callout-error'
                  : w.severity === 'warning'
                  ? 'callout-warning'
                  : 'callout-info'
              }`}
              role={w.severity === 'error' ? 'alert' : 'status'}
            >
              {w.severity === 'error' ? (
                <AlertCircle size={15} aria-hidden="true" />
              ) : w.severity === 'warning' ? (
                <AlertTriangle size={15} aria-hidden="true" />
              ) : (
                <ShieldCheck size={15} aria-hidden="true" />
              )}
              <div>
                <strong>{w.title}:</strong> {w.message}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* 4. Grafico a Ragnatela Interattivo (Resistenza · Velocità · Qualità) */}
      <section className="panel-block" aria-label="Bilanciamento Resistenza, Velocità e Qualità">
        <div className="block-header-row">
          <span className="field-label print-section-title">
            <Sliders size={15} aria-hidden="true" />
            3. Bilanciamento Stampa (Trascina col mouse)
          </span>
          {overrideCount > 0 && (
            <button type="button" className="btn-secondary btn-sm" onClick={clearOverrides}>
              <RotateCcw size={12} aria-hidden="true" /> Ripristina Auto ({overrideCount})
            </button>
          )}
        </div>

        <PriorityTriangleChart
          priorities={state.priorities}
          radar={plan.radar}
          estimate={plan.estimate}
          onChange={(next) => onChangeState((prev) => ({ ...prev, priorities: next }))}
        />

        <ul className="reasoning-list">
          {plan.reasoning.map((line, i) => (
            <li key={i}>• {line}</li>
          ))}
        </ul>
      </section>

      {/* 5. Analisi Geometria 3D, Mappa Sbalzi & Supporti */}
      <section className="panel-block" aria-label="Analisi geometria 3D e supporti">
        <div className="block-header-row">
          <span className="field-label print-section-title">
            <Eye size={15} aria-hidden="true" />
            4. Analisi 3D, Supporti &amp; Adesione
          </span>
        </div>

        {/* Viewer Overlay Toggle */}
        <div className="visual-mode-bar" role="group" aria-label="Modalità ispezione nel viewer 3D">
          <button
            type="button"
            className={`btn-visual-pill ${viewerVisualMode === 'standard' ? 'active' : ''}`}
            onClick={() => onChangeViewerVisualMode('standard')}
          >
            Standard
          </button>
          <button
            type="button"
            className={`btn-visual-pill ${viewerVisualMode === 'overhang' ? 'active' : ''}`}
            onClick={() => onChangeViewerVisualMode('overhang')}
            disabled={!analysis}
          >
            Mappa Sbalzi (Overhang)
          </button>
          <button
            type="button"
            className={`btn-visual-pill ${viewerVisualMode === 'multicolor' ? 'active' : ''}`}
            onClick={() => onChangeViewerVisualMode('multicolor')}
            disabled={!analysis}
          >
            Anteprima Colori AMS
          </button>
        </div>

        {viewerVisualMode === 'overhang' && (
          <div className="overhang-legend">
            <span>
              <i className="dot-crit" /> Sbalzo critico (supporto)
            </span>
            <span>
              <i className="dot-warn" /> Sbalzo 45°–60°
            </span>
            <span>
              <i className="dot-base" /> Base sul piatto
            </span>
          </div>
        )}

        {analysis ? (
          <>
            <div className="analysis-mini-grid">
              <div className="analysis-stat">
                <span>Appoggio piatto</span>
                <strong>{analysis.bedContactAreaMm2.toFixed(0)} mm²</strong>
              </div>
              <div className="analysis-stat">
                <span>Sbalzi &gt; 60°</span>
                <strong className={analysis.needsSupport ? 'text-warn' : 'text-ok'}>
                  {analysis.overhangPercent60}% ({analysis.overhangArea60Mm2.toFixed(0)} mm²)
                </strong>
              </div>
              <div className="analysis-stat">
                <span>Stabilità H/Base</span>
                <strong className={analysis.needsBrim ? 'text-warn' : 'text-ok'}>
                  {analysis.stabilityRatio}× {analysis.needsBrim ? '(Brim)' : '(OK)'}
                </strong>
              </div>
            </div>

            {analysis.orientationSuggestion && (
              <div className="orientation-card">
                <div className="orientation-card-text">
                  <strong>Orientamento migliore rilevato:</strong> {analysis.orientationSuggestion.label} riduce
                  sbalzi/instabilità di circa <strong>{analysis.orientationSuggestion.improvementPercent}%</strong>.
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    const sug = analysis.orientationSuggestion!;
                    onApplyOptimalOrientation(sug.rotXDeg, sug.rotYDeg);
                    setOrientationAppliedMsg(`Rotazione applicata (${sug.label}) e modello centrato a Z = 0.`);
                  }}
                >
                  <RotateCw size={13} aria-hidden="true" /> Applica rotazione
                </button>
              </div>
            )}

            {orientationAppliedMsg && (
              <div className="inline-callout callout-success" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>{orientationAppliedMsg}</span>
              </div>
            )}
          </>
        ) : (
          <p className="field-hint">
            Carica o genera un modello sul piatto per attivare l’analisi automatica di sbalzi, appoggio e orientamento.
          </p>
        )}

        {/* Quick Support & Brim Controls */}
        <div className="print-grid-2">
          <div className="print-field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={effective.enable_support}
                onChange={(e) => setOverride('enable_support', e.target.checked)}
              />
              <span>Abilita Supporti {auto.enable_support ? '(Consigliati)' : ''}</span>
            </label>
          </div>
          <div className="print-field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={effective.support_on_build_plate_only}
                disabled={!effective.enable_support}
                onChange={(e) => setOverride('support_on_build_plate_only', e.target.checked)}
              />
              <span>Solo sul piatto</span>
            </label>
          </div>
        </div>

        <div className="print-grid-2">
          <div className="print-field">
            <label className="field-label-sm" htmlFor={`${tabBaseId}-q-suptype`}>
              Tipo Supporto
            </label>
            <select
              id={`${tabBaseId}-q-suptype`}
              disabled={!effective.enable_support}
              value={effective.support_type}
              onChange={(e) => setOverride('support_type', e.target.value as SupportType)}
            >
              <option value="tree(auto)">Albero / Tree (Auto)</option>
              <option value="normal(auto)">Normale / Rettilineo (Auto)</option>
            </select>
          </div>

          <div className="print-field">
            <label className="field-label-sm" htmlFor={`${tabBaseId}-q-brim`}>
              Brim (Adesione piatto)
            </label>
            <select
              id={`${tabBaseId}-q-brim`}
              value={effective.brim_type}
              onChange={(e) => setOverride('brim_type', e.target.value as BrimType)}
            >
              <option value="auto_brim">Auto (Bambu Studio)</option>
              <option value="no_brim">Nessun Brim</option>
              <option value="outer_only">Brim Esterno ({effective.brim_width} mm)</option>
              <option value="outer_and_inner">Esterno + Interno</option>
            </select>
          </div>
        </div>
      </section>

      {/* 6. Assistente AI Gemini per Ottimizzazione Stampa */}
      <section className="panel-block" aria-label="Consulente AI Gemini per ottimizzazione stampa">
        <div className="block-header-row">
          <label htmlFor={useCaseInputId} className="field-label print-section-title">
            <Sparkles size={15} aria-hidden="true" />
            5. Consulente AI Gemini (Opzionale)
          </label>
        </div>
        <textarea
          id={useCaseInputId}
          rows={2}
          value={state.useCaseText}
          onChange={(e) => onChangeState((prev) => ({ ...prev, useCaseText: e.target.value }))}
          placeholder="Es: Gancio per appendere cuffie sotto la scrivania, deve reggere 1 kg senza flettersi..."
        />
        <div className="quick-usecase-row">
          {QUICK_USE_CASES.map((text, idx) => (
            <button
              key={idx}
              type="button"
              className="btn-preset-chip"
              onClick={() => onChangeState((prev) => ({ ...prev, useCaseText: text }))}
            >
              {idx === 0 ? 'Estetica' : idx === 1 ? 'Meccanico' : idx === 2 ? 'Esterno/Sole' : 'Prototipo'}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn-secondary btn-generate-full"
          disabled={aiLoading || !apiStatus?.hasGeminiKey}
          onClick={handleRunGeminiOptimize}
        >
          {aiLoading ? (
            <>
              <Loader2 size={15} className="spin-icon" aria-hidden="true" /> Analisi 3D e parametri con Gemini...
            </>
          ) : (
            <>
              <Sparkles size={15} aria-hidden="true" /> Analizza pezzo e suggerisci profilo ottimale
            </>
          )}
        </button>

        {!apiStatus?.hasGeminiKey && (
          <p className="field-hint">
            Configura la Gemini API Key (in alto a destra) per usare il consulente AI; il motore parametrico e l’export .3MF funzionano già al 100% offline.
          </p>
        )}

        {aiError && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{aiError}</span>
          </div>
        )}

        {aiAdvice && (
          <div className="ai-advice-card">
            <p className="ai-advice-summary">{aiAdvice.summary}</p>
            <div className="ai-advice-badges">
              <span className="spec-pill">
                R {Math.round(aiAdvice.strengthPercent)}% · V {Math.round(aiAdvice.speedPercent)}% · Q{' '}
                {Math.round(aiAdvice.qualityPercent)}%
              </span>
              <span className="spec-pill">{getFilamentById(aiAdvice.recommendedFilamentId).name}</span>
              <span className="spec-pill">
                {aiAdvice.recommendedWallLoops} pareti · {aiAdvice.recommendedInfillPercent}% {aiAdvice.recommendedInfillPattern}
              </span>
            </div>
            <p className="ai-advice-orient">
              <strong>Orientamento:</strong> {aiAdvice.orientationAdvice}
            </p>
            <ul className="spec-tips-list">
              {aiAdvice.tips.map((t, i) => (
                <li key={i}>• {t}</li>
              ))}
            </ul>
            <button type="button" className="btn-primary btn-sm" onClick={handleApplyAiAdvice}>
              <CheckCircle2 size={14} aria-hidden="true" />{' '}
              {aiAppliedMsg ? 'Consigli applicati ✓ (riapplica)' : 'Applica consigli al progetto .3MF'}
            </button>

            {aiAppliedMsg && (
              <div className="inline-callout callout-success" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>{aiAppliedMsg}</span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 7. Specchio Bambu Studio (5 Tab Ufficiali: Quality, Strength, Speed, Support, Others) */}
      <section className="panel-block" aria-label="Parametri avanzati Bambu Studio">
        <details className="tech-details">
          <summary>
            <Wrench size={14} aria-hidden="true" />
            <span>Specchio Bambu Studio (Quality · Strength · Speed · Support · Others)</span>
          </summary>

          <div className="details-body">
            <div
              className="bambu-tablist"
              role="tablist"
              aria-label="Schede processo Bambu Studio"
            >
              {BAMBU_TABS.map((tab, idx) => {
                const selected = activeBambuTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`${tabBaseId}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    className="bambu-tab-btn"
                    onClick={() => setActiveBambuTab(tab.id)}
                    onKeyDown={(e) => handleBambuTabKeyDown(e, idx)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* QUALITY TAB */}
            <div
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-quality`}
              hidden={activeBambuTab !== 'quality'}
            >
              <div className="bambu-tab-content">
                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">
                      Layer Height (mm) {isOverridden('layer_height') && <em className="custom-tag">Custom</em>}
                    </label>
                    <input
                      type="number"
                      step="0.02"
                      min="0.04"
                      max="0.6"
                      value={effective.layer_height}
                      onChange={(e) => setOverride('layer_height', Math.max(0.04, Number(e.target.value) || 0.2))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Initial Layer (mm)</label>
                    <input
                      type="number"
                      step="0.02"
                      min="0.08"
                      max="0.5"
                      value={effective.initial_layer_print_height}
                      onChange={(e) =>
                        setOverride('initial_layer_print_height', Math.max(0.08, Number(e.target.value) || 0.2))
                      }
                    />
                  </div>
                </div>

                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Wall Generator</label>
                    <select
                      value={effective.wall_generator}
                      onChange={(e) => setOverride('wall_generator', e.target.value as WallGenerator)}
                    >
                      <option value="arachne">Arachne (Dettagli variabili)</option>
                      <option value="classic">Classic (Spessore fisso)</option>
                    </select>
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Seam Position</label>
                    <select
                      value={effective.seam_position}
                      onChange={(e) => setOverride('seam_position', e.target.value as SeamPosition)}
                    >
                      <option value="aligned">Aligned (Allineata)</option>
                      <option value="back">Back (Posteriore)</option>
                      <option value="nearest">Nearest (Più veloce)</option>
                      <option value="random">Random (Casuale)</option>
                    </select>
                  </div>
                </div>

                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Ironing (Stiratura Top)</label>
                    <select
                      value={effective.ironing_type}
                      onChange={(e) => setOverride('ironing_type', e.target.value as 'no ironing' | 'top')}
                    >
                      <option value="no ironing">Disattivato</option>
                      <option value="top">Superfici superiori (Top)</option>
                    </select>
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Elephant Foot Comp. (mm)</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      max="0.4"
                      value={effective.elefant_foot_compensation}
                      onChange={(e) =>
                        setOverride('elefant_foot_compensation', Math.max(0, Number(e.target.value) || 0))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* STRENGTH TAB */}
            <div
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-strength`}
              hidden={activeBambuTab !== 'strength'}
            >
              <div className="bambu-tab-content">
                <div className="print-grid-3">
                  <div className="print-field">
                    <label className="field-label-sm">Wall Loops</label>
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={effective.wall_loops}
                      onChange={(e) => setOverride('wall_loops', Math.max(1, Math.round(Number(e.target.value) || 2)))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Top Shells</label>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      value={effective.top_shell_layers}
                      onChange={(e) =>
                        setOverride('top_shell_layers', Math.max(0, Math.round(Number(e.target.value) || 4)))
                      }
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Bottom Shells</label>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      value={effective.bottom_shell_layers}
                      onChange={(e) =>
                        setOverride('bottom_shell_layers', Math.max(0, Math.round(Number(e.target.value) || 3)))
                      }
                    />
                  </div>
                </div>

                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Sparse Infill ({effective.sparse_infill_density}%)</label>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      value={effective.sparse_infill_density}
                      aria-valuetext={`${effective.sparse_infill_density} percento`}
                      onChange={(e) => setOverride('sparse_infill_density', Number(e.target.value))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Infill Pattern</label>
                    <select
                      value={effective.sparse_infill_pattern}
                      onChange={(e) => setOverride('sparse_infill_pattern', e.target.value as InfillPattern)}
                    >
                      <option value="gyroid">Gyroid (Isotropo, top)</option>
                      <option value="crosshatch">Cross Hatch (Bilanciato)</option>
                      <option value="cubic">Cubic (3D resistente)</option>
                      <option value="adaptivecubic">Adaptive Cubic (Veloce)</option>
                      <option value="grid">Grid</option>
                      <option value="rectilinear">Rectilinear</option>
                      <option value="lightning">Lightning (Solo estetico)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* SPEED TAB */}
            <div
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-speed`}
              hidden={activeBambuTab !== 'speed'}
            >
              <div className="bambu-tab-content">
                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Outer Wall (mm/s)</label>
                    <input
                      type="number"
                      step="10"
                      min="20"
                      max="400"
                      value={effective.outer_wall_speed}
                      onChange={(e) => setOverride('outer_wall_speed', Math.max(20, Number(e.target.value) || 60))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Inner Wall (mm/s)</label>
                    <input
                      type="number"
                      step="10"
                      min="30"
                      max="500"
                      value={effective.inner_wall_speed}
                      onChange={(e) => setOverride('inner_wall_speed', Math.max(30, Number(e.target.value) || 150))}
                    />
                  </div>
                </div>
                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Sparse Infill (mm/s)</label>
                    <input
                      type="number"
                      step="10"
                      min="40"
                      max="500"
                      value={effective.sparse_infill_speed}
                      onChange={(e) => setOverride('sparse_infill_speed', Math.max(40, Number(e.target.value) || 200))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Initial Layer (mm/s)</label>
                    <input
                      type="number"
                      step="5"
                      min="15"
                      max="120"
                      value={effective.initial_layer_speed}
                      onChange={(e) => setOverride('initial_layer_speed', Math.max(15, Number(e.target.value) || 50))}
                    />
                  </div>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={effective.slow_down_for_overhangs}
                    onChange={(e) => setOverride('slow_down_for_overhangs', e.target.checked)}
                  />
                  <span>Slow down for overhangs (Rallenta sugli sbalzi)</span>
                </label>
              </div>
            </div>

            {/* SUPPORT TAB */}
            <div
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-support`}
              hidden={activeBambuTab !== 'support'}
            >
              <div className="bambu-tab-content">
                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Stile Supporto</label>
                    <select
                      value={effective.support_style}
                      onChange={(e) => setOverride('support_style', e.target.value as SupportStyle)}
                    >
                      <option value="default">Default</option>
                      <option value="tree_organic">Tree Organic</option>
                      <option value="tree_slim">Tree Slim</option>
                      <option value="tree_strong">Tree Strong</option>
                      <option value="snug">Normal Snug</option>
                      <option value="grid">Normal Grid</option>
                    </select>
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Threshold Angle (°)</label>
                    <input
                      type="number"
                      min="15"
                      max="60"
                      value={effective.support_threshold_angle}
                      onChange={(e) =>
                        setOverride('support_threshold_angle', Math.max(15, Math.min(60, Number(e.target.value) || 30)))
                      }
                    />
                  </div>
                </div>

                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Top Z Distance (mm)</label>
                    <input
                      type="number"
                      step="0.04"
                      min="0"
                      max="0.4"
                      value={effective.support_top_z_distance}
                      onChange={(e) =>
                        setOverride('support_top_z_distance', Math.max(0, Number(e.target.value) || 0))
                      }
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Top Interface Layers</label>
                    <input
                      type="number"
                      min="0"
                      max="5"
                      value={effective.support_interface_top_layers}
                      onChange={(e) =>
                        setOverride('support_interface_top_layers', Math.max(0, Number(e.target.value) || 0))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* OTHERS TAB */}
            <div
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-others`}
              hidden={activeBambuTab !== 'others'}
            >
              <div className="bambu-tab-content">
                <div className="print-grid-2">
                  <div className="print-field">
                    <label className="field-label-sm">Brim Width (mm)</label>
                    <input
                      type="number"
                      min="0"
                      max="15"
                      value={effective.brim_width}
                      onChange={(e) => setOverride('brim_width', Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                  <div className="print-field">
                    <label className="field-label-sm">Flush Multiplier</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.3"
                      max="1.5"
                      value={effective.flush_multiplier}
                      onChange={(e) => setOverride('flush_multiplier', Math.max(0.3, Number(e.target.value) || 0.85))}
                    />
                  </div>
                </div>

                <div className="print-grid-2">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={effective.enable_prime_tower}
                      onChange={(e) => setOverride('enable_prime_tower', e.target.checked)}
                    />
                    <span>Prime Tower (Torre spurgo)</span>
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={effective.flush_into_infill}
                      onChange={(e) => setOverride('flush_into_infill', e.target.checked)}
                    />
                    <span>Flush into infill</span>
                  </label>
                </div>

                <div className="print-field">
                  <label className="field-label-sm">Fuzzy Skin (Effetto ruvido)</label>
                  <select
                    value={effective.fuzzy_skin}
                    onChange={(e) => setOverride('fuzzy_skin', e.target.value as 'none' | 'contour')}
                  >
                    <option value="none">Disattivato</option>
                    <option value="contour">Contour (Pareti esterne ruvide)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </details>
      </section>

      {/* 8. Primary .3MF Export Block */}
      <section className="panel-block export-3mf-block" aria-label="Esportazione progetto 3MF per Bambu Studio">
        <label htmlFor={exportNameInputId} className="field-label">
          Esporta progetto pronto per Bambu Studio (.3MF)
        </label>
        <div className="export-3mf-row">
          <input
            id={exportNameInputId}
            type="text"
            value={exportName}
            onChange={(e) => setExportName(e.target.value)}
            placeholder="nome_progetto"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn-primary btn-export-3mf"
            disabled={onPlateObjects.length === 0}
            onClick={handleDoExport3mf}
          >
            <Download size={16} aria-hidden="true" />
            <span>Esporta .3MF</span>
          </button>
        </div>
        <p className="field-hint">
          Include mesh sul piatto ({onPlateObjects.length} {onPlateObjects.length === 1 ? 'oggetto' : 'oggetti'}), profilo{' '}
          <strong>{printer.shortName}</strong> ({state.nozzleMm} mm), slot filamento, colori, matrice spurgo e tutti i
          parametri di slicing.
        </p>

        {exportError && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}

        {exportFeedback && (
          <div className="inline-callout callout-success" role="status">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>{exportFeedback}</span>
          </div>
        )}
      </section>
    </div>
  );
};
