import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Expand,
  FileBox,
  Layers,
  LayoutGrid,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { ProjectRecord, ProjectVersionSummary } from '../types';
import type {
  BuildPlateLayout,
  MultiPlatePlan,
  PlatePartInstance,
} from '../lib/platePacker';
import { exportMultiPlate3mf, exportSinglePlateStl } from '../lib/bambu3mfLite';

interface ProjectInspectorProps {
  project: ProjectRecord | null;
  version: ProjectVersionSummary | null;
  plan: MultiPlatePlan | null;
  activePlateId: number | 'all';
  selectedInstanceId: string | null;
  onSelectPlate: (plateId: number | 'all') => void;
  onSelectInstance: (instanceId: string | null) => void;
  onAutoArrange: () => void;
  onAddEmptyPlate: () => void;
  onRotateInstance: (instanceId: string) => void;
  onDuplicatePart: (instance: PlatePartInstance) => void;
  onMoveInstanceToPlate: (instanceId: string, targetPlateId: number) => void;
  onRemoveInstance: (instanceId: string) => void;
  onAskAgentSplitForBed: (oversizedNames: string[]) => void;
  onOpenRenderLightbox: (url: string) => void;
  onRecompileCode: (code: string) => Promise<void>;
  recompiling: boolean;
  recompileError: string | null;
  agentRunning: boolean;
}

export const ProjectInspector: React.FC<ProjectInspectorProps> = ({
  project,
  version,
  plan,
  activePlateId,
  selectedInstanceId,
  onSelectPlate,
  onSelectInstance,
  onAutoArrange,
  onAddEmptyPlate,
  onRotateInstance,
  onDuplicatePart,
  onMoveInstanceToPlate,
  onRemoveInstance,
  onAskAgentSplitForBed,
  onOpenRenderLightbox,
  onRecompileCode,
  recompiling,
  recompileError,
  agentRunning,
}) => {
  const [editableCode, setEditableCode] = useState(version?.code || '');
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  useEffect(() => {
    setEditableCode(version?.code || '');
  }, [version?.code, version?.version]);

  if (!project || !version) {
    return (
      <aside className="inspector-pane" aria-label="Ispettore Piatti, Metrologia ed Export">
        <div className="inspector-empty">
          <Layers size={24} aria-hidden="true" />
          <h3>Piatti &amp; Ispettore Ingegneristico</h3>
          <p>
            Appena l’agente compila il pezzo, qui potrai gestire automaticamente <strong>più piatti di stampa</strong>{' '}
            (stile Bambu Studio), ispezionare la <strong>scheda a 4 viste</strong> e scaricare{' '}
            <strong>.STL</strong>, <strong>.STEP</strong> e <strong>.3MF multi-piatto</strong>.
          </p>
        </div>
      </aside>
    );
  }

  const inspection = version.inspection;
  const plates = plan?.plates ?? [];
  const totalCopies = plan?.totalCopies ?? 0;
  const oversizedParts = Array.from(
    new Set(
      plates
        .flatMap((p) => p.items)
        .filter((i) => i.overflowsPlate)
        .map((i) => `${i.partName} (${i.partMeta.widthMm}×${i.partMeta.depthMm} mm)`)
    )
  );

  const handleExportAll3mf = async () => {
    if (!plan || exportingKey) return;
    setExportingKey('all-3mf');
    try {
      await exportMultiPlate3mf(project.title, plan);
    } finally {
      setExportingKey(null);
    }
  };

  const handleExportPlate3mf = async (plate: BuildPlateLayout) => {
    if (!plan || exportingKey) return;
    setExportingKey(`plate-3mf-${plate.plateId}`);
    try {
      await exportMultiPlate3mf(project.title, plan, plate.plateId);
    } finally {
      setExportingKey(null);
    }
  };

  const handleExportPlateStl = async (plate: BuildPlateLayout) => {
    if (exportingKey) return;
    setExportingKey(`plate-stl-${plate.plateId}`);
    try {
      await exportSinglePlateStl(project.title, plate);
    } finally {
      setExportingKey(null);
    }
  };

  return (
    <aside className="inspector-pane" aria-label="Ispettore Piatti, Metrologia ed Export">
      {/* 1. Bambu Studio-Style Multi-Plate Manager */}
      {plan && (
        <section className="insp-card">
          <div className="insp-card-header">
            <h3>
              Piatti di stampa ({plates.length})
            </h3>
            <div className="plate-header-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onAutoArrange}
                title="Riorganizza automaticamente tutti gli oggetti sui piatti"
              >
                <LayoutGrid size={12} aria-hidden="true" />
                <span>Auto</span>
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onAddEmptyPlate}
                title="Aggiungi nuovo piatto"
              >
                <Plus size={12} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="plate-summary-meta">
            <span>
              Piatto: <strong>{plan.bedMm.x} × {plan.bedMm.y} mm</strong> · {totalCopies}{' '}
              {totalCopies === 1 ? 'oggetto' : 'oggetti'}
            </span>
          </div>

          <div className="plates-manager-list">
            {plates.map((plate) => {
              const isSelected = activePlateId === plate.plateId;
              return (
                <div
                  key={plate.plateId}
                  className={`plate-card ${isSelected ? 'plate-card-active' : ''} ${
                    plate.overflow ? 'plate-card-overflow' : ''
                  }`}
                >
                  <div className="plate-card-top">
                    <button
                      type="button"
                      className="plate-card-title-btn"
                      onClick={() => onSelectPlate(isSelected ? 'all' : plate.plateId)}
                    >
                      <strong>{plate.label}</strong>
                      <span className="mono-dim">{plate.utilizationPct}% area</span>
                    </button>
                    <span className={`mini-badge ${plate.overflow ? 'badge-err' : 'badge-ok'}`}>
                      {plate.overflow ? 'Fuori piatto' : 'OK'}
                    </span>
                  </div>

                  {plate.items.length === 0 ? (
                    <p className="plate-empty-hint">
                      Piatto vuoto — sposta qui una parte dal menu a tendina.
                    </p>
                  ) : (
                    <div className="plate-items-list">
                      {plate.items.map((inst) => (
                        <div
                          key={inst.instanceId}
                          className={`plate-item-row ${
                            selectedInstanceId === inst.instanceId ? 'selected' : ''
                          }`}
                        >
                          <button
                            type="button"
                            className="plate-item-main"
                            onClick={() => {
                              onSelectPlate(plate.plateId);
                              onSelectInstance(inst.instanceId);
                            }}
                          >
                            <span className="plate-item-name">
                              {inst.partName}
                              {inst.copyIndex > 1 ? ` #${inst.copyIndex}` : ''}
                            </span>
                            <span className="mono-dim">
                              {inst.effectiveWidthMm}×{inst.effectiveDepthMm} mm
                              {inst.rotationZDeg ? ` (${inst.rotationZDeg}°)` : ''}
                            </span>
                          </button>

                          <div className="plate-item-actions">
                            <button
                              type="button"
                              className="mini-icon-btn"
                              title="Ruota 90°"
                              aria-label={`Ruota ${inst.partName} di 90 gradi`}
                              onClick={() => onRotateInstance(inst.instanceId)}
                            >
                              <RotateCw size={11} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="mini-icon-btn"
                              title="Duplica (+1 copia)"
                              aria-label={`Duplica ${inst.partName}`}
                              onClick={() => onDuplicatePart(inst)}
                            >
                              <Copy size={11} aria-hidden="true" />
                            </button>
                            <select
                              className="mini-plate-select"
                              aria-label={`Piatto per ${inst.partName}`}
                              value={plate.plateId}
                              onChange={(e) =>
                                onMoveInstanceToPlate(inst.instanceId, Number(e.target.value))
                              }
                            >
                              {plates.map((targetPl) => (
                                <option key={targetPl.plateId} value={targetPl.plateId}>
                                  P{targetPl.plateId}
                                </option>
                              ))}
                              <option value={0}>+P</option>
                            </select>
                            {totalCopies > 1 && (
                              <button
                                type="button"
                                className="mini-icon-btn mini-icon-danger"
                                title="Rimuovi copia"
                                aria-label={`Rimuovi ${inst.instanceId}`}
                                onClick={() => onRemoveInstance(inst.instanceId)}
                              >
                                <Trash2 size={11} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {plate.items.length > 0 && (
                    <div className="plate-card-exports">
                      <button
                        type="button"
                        className="btn-dl"
                        disabled={Boolean(exportingKey)}
                        onClick={() => handleExportPlateStl(plate)}
                      >
                        <Download size={11} aria-hidden="true" />
                        <span>STL Piatto {plate.plateId}</span>
                      </button>
                      <button
                        type="button"
                        className="btn-dl btn-dl-step"
                        disabled={Boolean(exportingKey)}
                        onClick={() => handleExportPlate3mf(plate)}
                      >
                        <Download size={11} aria-hidden="true" />
                        <span>.3MF Piatto {plate.plateId}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {oversizedParts.length > 0 && (
            <div className="overflow-split-box">
              <div className="overflow-split-msg">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>
                  {oversizedParts.length === 1 ? 'Una parte supera' : `${oversizedParts.length} parti superano`} il
                  piatto {plan.bedMm.x}×{plan.bedMm.y} mm.
                </span>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm btn-split-agent"
                disabled={agentRunning}
                onClick={() => onAskAgentSplitForBed(oversizedParts)}
              >
                <Scissors size={13} aria-hidden="true" />
                <span>Chiedi all’agente di tagliare a incastro per {plan.bedMm.x}×{plan.bedMm.y}</span>
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={handleExportAll3mf}
            disabled={Boolean(exportingKey) || totalCopies === 0}
          >
            <Download size={13} aria-hidden="true" />
            <span>
              {exportingKey === 'all-3mf'
                ? 'Esportazione .3MF...'
                : plates.filter((p) => p.items.length > 0).length > 1
                ? `Esporta .3MF Multi-Piatto (${plates.filter((p) => p.items.length > 0).length} piatti · Bambu Studio)`
                : 'Esporta .3MF (Bambu Studio)'}
            </span>
          </button>
        </section>
      )}

      {/* 2. Individual Part STL + STEP CAD Downloads */}
      <section className="insp-card">
        <div className="insp-card-header">
          <h3>File CAD Singoli (STL · STEP)</h3>
          <span className="mono-badge">
            {version.parts.length} {version.parts.length === 1 ? 'parte' : 'parti'}
          </span>
        </div>

        <div className="export-parts-list">
          {version.parts.map((p) => (
            <div key={p.name} className="export-part-row">
              <div className="export-part-info">
                <strong>{p.name}</strong>
                <span className="mono-dim">
                  {p.widthMm} × {p.depthMm} × {p.heightMm} mm · {p.volumeCm3} cm³
                </span>
              </div>
              <div className="export-part-btns">
                <a className="btn-dl" href={p.stlUrl} download={p.stlFile}>
                  <Download size={12} aria-hidden="true" />
                  <span>STL</span>
                </a>
                <a className="btn-dl btn-dl-step" href={p.stepUrl} download={p.stepFile}>
                  <FileBox size={12} aria-hidden="true" />
                  <span>STEP</span>
                </a>
              </div>
            </div>
          ))}
        </div>

        {version.parts.length > 1 && version.combinedStepUrl && (
          <a
            className="btn-secondary btn-sm btn-link"
            href={version.combinedStepUrl}
            download="assembly_plate.step"
          >
            <FileBox size={13} aria-hidden="true" />
            <span>Scarica Assieme completo (.STEP)</span>
          </a>
        )}
      </section>

      {/* 3. 4-View Engineering Inspection Sheet */}
      {version.renderUrl && (
        <section className="insp-card">
          <div className="insp-card-header">
            <h3>Scheda 4 Viste (v{version.version})</h3>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onOpenRenderLightbox(version.renderUrl!)}
            >
              <Expand size={13} aria-hidden="true" />
              <span>Ingrandisci</span>
            </button>
          </div>
          <button
            type="button"
            className="sheet-preview-btn"
            onClick={() => onOpenRenderLightbox(version.renderUrl!)}
          >
            <img src={version.renderUrl} alt="Scheda ingegneristica a 4 viste" />
          </button>
        </section>
      )}

      {/* 4. Real Metrology & FDM Printability */}
      {inspection && (
        <section className="insp-card">
          <div className="insp-card-header">
            <h3>Metrologia &amp; Stampabilità</h3>
            <span className={`status-pill ${inspection.ok ? 'pill-ok' : 'pill-err'}`}>
              {inspection.ok ? (
                <>
                  <CheckCircle2 size={12} aria-hidden="true" /> Watertight
                </>
              ) : (
                <>
                  <AlertTriangle size={12} aria-hidden="true" /> Controlla
                </>
              )}
            </span>
          </div>

          <div className="metro-list">
            {inspection.parts.map((p) => (
              <div key={p.name} className="metro-row">
                <div className="metro-row-top">
                  <strong>{p.name}</strong>
                  <span className="mono-dim">{p.triangles.toLocaleString('it-IT')} tri</span>
                </div>
                <div className="metro-grid">
                  <span>Gusci: <b>{p.bodyCount}</b></span>
                  <span>Appoggio Z=0: <b>{Math.round(p.bedContactAreaMm2)} mm²</b></span>
                  <span>Sbalzi &gt;45°: <b>{p.overhangPercent45}%</b></span>
                  <span>Sbalzi &gt;60°: <b>{p.overhangPercent60}%</b></span>
                </div>
              </div>
            ))}
          </div>

          {project.printNotes.length > 0 && (
            <ul className="print-notes-list">
              {project.printNotes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 5. Parametric Parameters */}
      {project.parameters.length > 0 && (
        <section className="insp-card">
          <h3>Parametri chiave</h3>
          <div className="param-chips">
            {project.parameters.map((p, idx) => (
              <span key={idx} className="param-chip">
                {p.label}: <strong>{p.valueMm} mm</strong>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 6. Collapsible Editable build123d Python Source */}
      <details className="insp-card code-disclosure">
        <summary>
          <Code2 size={14} aria-hidden="true" />
          <span>Codice Parametrico Python (build123d)</span>
        </summary>
        <div className="code-disclosure-body">
          <textarea
            className="python-editor"
            rows={14}
            value={editableCode}
            onChange={(e) => setEditableCode(e.target.value)}
            spellCheck={false}
            aria-label="Codice Python build123d modificabile"
          />
          {recompileError && (
            <div className="inline-callout callout-error">{recompileError}</div>
          )}
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={recompiling || !editableCode.trim()}
            onClick={() => onRecompileCode(editableCode)}
          >
            <RefreshCw size={13} className={recompiling ? 'spin' : ''} aria-hidden="true" />
            <span>
              {recompiling
                ? 'Compilazione OpenCASCADE...'
                : 'Ricompila STL + STEP + 4 viste'}
            </span>
          </button>
        </div>
      </details>
    </aside>
  );
};
