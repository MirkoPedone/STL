import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  CornerUpLeft,
  Download,
  Expand,
  FileBox,
  FileCode,
  GitBranch,
  History,
  Layers,
  LayoutGrid,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import type {
  FilamentChoice,
  ProjectRecord,
  ProjectVersionSummary,
} from '../types';
import type {
  BuildPlateLayout,
  MultiPlatePlan,
  PlatePartInstance,
} from '../lib/platePacker';
import { exportMultiPlate3mf, exportSinglePlateStl } from '../lib/bambu3mfLite';
import {
  estimateMaterialWeightGrams,
  resolveEffectivePrintSettings,
} from '../lib/filamentProfiles';

interface ProjectInspectorProps {
  project: ProjectRecord | null;
  version: ProjectVersionSummary | null;
  latestVersionNumber: number | null;
  plan: MultiPlatePlan | null;
  bedMm: { x: number; y: number };
  filament: FilamentChoice;
  onChangeFilament: (next: FilamentChoice) => void;
  activePlateId: number | 'all';
  selectedInstanceId: string | null;
  onSelectVersion: (version: number) => void;
  onResumeFromVersion: (version: number) => void;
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
  onNotify?: (msg: string) => void;
  recompiling: boolean;
  recompileError: string | null;
  agentRunning: boolean;
}

interface VersionTimelineRow {
  ver: ProjectVersionSummary;
  rowIndex: number;
  parentVersion: number | null;
  parentRowIndex: number | null;
  lane: number;
  parentLane: number | null;
  isBranchStart: boolean;
  /** Lanes that need a continuous vertical pass-through line in this row */
  passThroughLanes: number[];
  /** True if a line should continue downward from this node on its own lane */
  continuesDown: boolean;
  /** Child branches spawning out of this node to other lanes (curves downward) */
  spawningChildLanes: number[];
}

const TIMELINE_LANE_COLORS = ['#38bdf8', '#fbbf24', '#c084fc', '#4ade80', '#f472b6'];

function buildVersionTimeline(versions: ProjectVersionSummary[]): {
  rows: VersionTimelineRow[];
  laneCount: number;
} {
  const indexByVer = new Map<number, number>();
  versions.forEach((v, idx) => indexByVer.set(v.version, idx));

  const parentOf: Array<number | null> = versions.map((v, i) => {
    if (
      typeof v.parentVersion === 'number' &&
      v.parentVersion < v.version &&
      indexByVer.has(v.parentVersion)
    ) {
      return v.parentVersion;
    }
    return i > 0 ? versions[i - 1].version : null;
  });

  // Assign lanes: first child inherits parent's lane (straight vertical line);
  // additional children (branches) open a new parallel lane.
  const laneOf: number[] = new Array(versions.length).fill(0);
  const usedFirstChild = new Set<number>();
  let nextLane = 1;

  for (let i = 0; i < versions.length; i++) {
    const pVer = parentOf[i];
    if (pVer === null) {
      laneOf[i] = 0;
      continue;
    }
    const pIdx = indexByVer.get(pVer)!;
    if (!usedFirstChild.has(pIdx)) {
      usedFirstChild.add(pIdx);
      laneOf[i] = laneOf[pIdx];
    } else {
      laneOf[i] = nextLane++;
    }
  }

  // Track which child rows belong to each parent row
  const childrenOf: number[][] = versions.map(() => []);
  for (let i = 0; i < versions.length; i++) {
    const pVer = parentOf[i];
    if (pVer !== null) {
      childrenOf[indexByVer.get(pVer)!].push(i);
    }
  }

  // For each row, compute edges passing through (parentRow < row < childRow)
  const rows: VersionTimelineRow[] = versions.map((ver, i) => {
    const pVer = parentOf[i];
    const pIdx = pVer !== null ? indexByVer.get(pVer)! : null;
    const lane = laneOf[i];
    const pLane = pIdx !== null ? laneOf[pIdx] : null;
    const isBranchStart = pLane !== null && pLane !== lane;

    const passThrough = new Set<number>();
    for (let childIdx = 0; childIdx < versions.length; childIdx++) {
      const cpVer = parentOf[childIdx];
      if (cpVer === null) continue;
      const cpIdx = indexByVer.get(cpVer)!;
      if (cpIdx < i && i < childIdx) {
        // Edge runs vertically along child's lane between parent row and child row
        passThrough.add(laneOf[childIdx]);
      }
    }

    const myChildren = childrenOf[i];
    const continuesDown = myChildren.some((cIdx) => laneOf[cIdx] === lane);
    const spawningChildLanes = Array.from(
      new Set(myChildren.map((cIdx) => laneOf[cIdx]).filter((cl) => cl !== lane))
    );

    return {
      ver,
      rowIndex: i,
      parentVersion: pVer,
      parentRowIndex: pIdx,
      lane,
      parentLane: pLane,
      isBranchStart,
      passThroughLanes: Array.from(passThrough),
      continuesDown,
      spawningChildLanes,
    };
  });

  const laneCount = Math.max(1, ...laneOf.map((l) => l + 1));
  return { rows, laneCount };
}

function formatVersionTime(ts: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ProjectInspector: React.FC<ProjectInspectorProps> = ({
  project,
  version,
  latestVersionNumber,
  plan,
  bedMm,
  filament,
  onChangeFilament,
  activePlateId,
  selectedInstanceId,
  onSelectVersion,
  onResumeFromVersion,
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
  onNotify,
  recompiling,
  recompileError,
  agentRunning,
}) => {
  const [editableCode, setEditableCode] = useState(version?.code || '');
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const activeVersionRowRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    setEditableCode(version?.code || '');
  }, [version?.code, version?.version]);

  // Keep the active version node automatically scrolled into view in the timeline
  useEffect(() => {
    activeVersionRowRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [project?.id, version?.version, project?.versions.length]);

  if (!project || !version) {
    return (
      <aside className="inspector-pane scroller-thin" aria-label="Ispettore Piatti, Versioni ed Export">
        <div className="inspector-empty">
          <Layers size={24} aria-hidden="true" />
          <h3>Versioni, Piatti &amp; Export</h3>
          <p>
            Appena l’agente compila il pezzo, qui potrai <strong>navigare tra le versioni</strong> e ripartire da
            qualsiasi punto, organizzare <strong>più piatti di stampa</strong> (stile Bambu Studio) e scaricare{' '}
            <strong>.STL</strong>, <strong>.STEP</strong> e <strong>.3MF multi-piatto</strong>.
          </p>
        </div>
      </aside>
    );
  }

  const inspection = version.inspection;
  const plates = plan?.plates ?? [];
  const totalCopies = plan?.totalCopies ?? 0;
  const isOlderVersion =
    latestVersionNumber !== null && version.version !== latestVersionNumber;
  const effPrint = resolveEffectivePrintSettings({
    filamentChoice: filament,
    aiProfile: project.printProfile,
    bedMm,
    partInspection: inspection?.parts?.[0] ?? null,
  });
  const aiSuggestedOtherMaterial =
    filament !== 'auto' &&
    Boolean(project.printProfile?.recommendedFilament) &&
    project.printProfile?.recommendedFilament !== filament;
  const { rows: timelineRows, laneCount } = buildVersionTimeline(project.versions);
  const laneStep = 13;
  const graphWidth = Math.max(18, laneCount * laneStep + 8);
  const laneX = (l: number) => 9 + l * laneStep;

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
      const res = await exportMultiPlate3mf(
        `${project.title}_v${version.version}`,
        plan,
        undefined,
        {
          filamentChoice: filament,
          aiProfile: project.printProfile,
          inspection: version.inspection,
        }
      );
      onNotify?.(`Esportato ${res.fileName} (${res.plateCount} piatti · ${res.material})`);
    } finally {
      setExportingKey(null);
    }
  };

  const handleExportPlate3mf = async (plate: BuildPlateLayout) => {
    if (!plan || exportingKey) return;
    setExportingKey(`plate-3mf-${plate.plateId}`);
    try {
      const res = await exportMultiPlate3mf(
        `${project.title}_v${version.version}`,
        plan,
        plate.plateId,
        {
          filamentChoice: filament,
          aiProfile: project.printProfile,
          inspection: version.inspection,
        }
      );
      onNotify?.(`Esportato ${res.fileName} (${res.material})`);
    } finally {
      setExportingKey(null);
    }
  };

  const handleExportPlateStl = async (plate: BuildPlateLayout) => {
    if (exportingKey) return;
    setExportingKey(`plate-stl-${plate.plateId}`);
    try {
      await exportSinglePlateStl(`${project.title}_v${version.version}`, plate);
      onNotify?.(`Esportato STL Piatto ${plate.plateId}`);
    } finally {
      setExportingKey(null);
    }
  };

  const handleDownloadPython = () => {
    const blob = new Blob([editableCode], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug =
      project.title.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'model';
    a.href = url;
    a.download = `${slug}_v${version.version}.py`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    onNotify?.(`Script Python v${version.version} scaricato`);
  };

  return (
    <aside className="inspector-pane scroller-thin" aria-label="Ispettore Versioni, Piatti, Metrologia ed Export">
      {/* 0. Project Version History & Time-Travel Card */}
      <section className={`insp-card version-history-card ${isOlderVersion ? 'is-time-travel' : ''}`}>
        <div className="insp-card-header">
          <h3 className="heading-with-icon">
            <History size={14} aria-hidden="true" />
            <span>Versioni ({project.versions.length})</span>
          </h3>
          <span className="mono-badge">
            v{version.version}
            {isOlderVersion ? ` su v${latestVersionNumber}` : ' · ultima'}
          </span>
        </div>

        <div className="version-timeline-scroll scroller-thin">
          <ol className="vtimeline-list" aria-label="Linea temporale delle versioni">
            {timelineRows.map((row) => {
              const v = row.ver;
              const isActive = v.version === version.version;
              const isLatest = latestVersionNumber === v.version;
              const nodeColor =
                TIMELINE_LANE_COLORS[row.lane % TIMELINE_LANE_COLORS.length];
              const cx = laneX(row.lane);

              return (
                <li
                  key={v.version}
                  ref={isActive ? activeVersionRowRef : undefined}
                  className="vtimeline-row"
                >
                  <button
                    type="button"
                    className={`vtimeline-btn ${isActive ? 'is-active' : ''}`}
                    aria-current={isActive ? 'step' : undefined}
                    onClick={() => onSelectVersion(v.version)}
                    title={
                      v.note
                        ? `v${v.version}${row.parentVersion ? ` (da v${row.parentVersion})` : ''}: ${v.note}`
                        : `Versione v${v.version}`
                    }
                  >
                    <svg
                      className="vtimeline-graph"
                      width={graphWidth}
                      height={30}
                      viewBox={`0 0 ${graphWidth} 30`}
                      aria-hidden="true"
                    >
                      {/* Pass-through vertical lines for parallel branches */}
                      {row.passThroughLanes.map((pl) => (
                        <line
                          key={`pt_${pl}`}
                          x1={laneX(pl)}
                          y1={0}
                          x2={laneX(pl)}
                          y2={30}
                          stroke={TIMELINE_LANE_COLORS[pl % TIMELINE_LANE_COLORS.length]}
                          strokeWidth={1.6}
                          opacity={0.55}
                        />
                      ))}

                      {/* Incoming vertical line from above on this lane */}
                      {row.parentRowIndex !== null && (
                        <line
                          x1={cx}
                          y1={0}
                          x2={cx}
                          y2={15}
                          stroke={nodeColor}
                          strokeWidth={1.8}
                          opacity={0.8}
                        />
                      )}

                      {/* Outgoing vertical line downward on this lane */}
                      {row.continuesDown && (
                        <line
                          x1={cx}
                          y1={15}
                          x2={cx}
                          y2={30}
                          stroke={nodeColor}
                          strokeWidth={1.8}
                          opacity={0.8}
                        />
                      )}

                      {/* Smooth fork curves for branches spawned from this version */}
                      {row.spawningChildLanes.map((cl) => {
                        const targetX = laneX(cl);
                        const branchColor =
                          TIMELINE_LANE_COLORS[cl % TIMELINE_LANE_COLORS.length];
                        return (
                          <path
                            key={`fork_${cl}`}
                            d={`M ${cx} 15 C ${cx} 24, ${targetX} 20, ${targetX} 30`}
                            fill="none"
                            stroke={branchColor}
                            strokeWidth={1.7}
                            opacity={0.85}
                          />
                        );
                      })}

                      {/* Version node dot */}
                      <circle
                        cx={cx}
                        cy={15}
                        r={isActive ? 4.4 : 3.5}
                        fill={
                          isActive
                            ? isOlderVersion
                              ? '#fbbf24'
                              : '#38bdf8'
                            : isLatest
                            ? '#4ade80'
                            : nodeColor
                        }
                        stroke="#161f2f"
                        strokeWidth={1.6}
                      />
                    </svg>

                    <span className="vtree-ver">v{v.version}</span>
                    {row.isBranchStart && row.parentVersion && (
                      <span
                        className="vtimeline-from-pill"
                        title={`Diramata da v${row.parentVersion}`}
                      >
                        ↱v{row.parentVersion}
                      </span>
                    )}
                    <span className="vtree-note">
                      {v.note || `${v.parts.length} ${v.parts.length === 1 ? 'parte' : 'parti'}`}
                    </span>
                    {isLatest ? (
                      <span className="vtree-latest-tag">ultima</span>
                    ) : (
                      v.createdAt > 0 && (
                        <span className="vtree-time">{formatVersionTime(v.createdAt)}</span>
                      )
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="version-active-meta">
          <div className="version-meta-line">
            {version.parentVersion && (
              <span className="ver-parent-pill">
                <GitBranch size={11} aria-hidden="true" /> da v{version.parentVersion}
              </span>
            )}
            {version.createdAt > 0 && (
              <span className="mono-dim">ore {formatVersionTime(version.createdAt)}</span>
            )}
            <span className="mono-dim">
              · {version.parts.length} {version.parts.length === 1 ? 'parte' : 'parti'}
            </span>
          </div>
          {version.note && <p className="version-note-text">&ldquo;{version.note}&rdquo;</p>}
        </div>

        {isOlderVersion && latestVersionNumber !== null && (
          <div className="version-branch-actions">
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={agentRunning}
              onClick={() => onResumeFromVersion(version.version)}
            >
              <GitBranch size={13} aria-hidden="true" />
              <span>Riprendi e modifica da v{version.version}</span>
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onSelectVersion(latestVersionNumber)}
            >
              <CornerUpLeft size={13} aria-hidden="true" />
              <span>v{latestVersionNumber}</span>
            </button>
          </div>
        )}
      </section>

      {/* 1. Bambu Studio-Style Multi-Plate Manager */}
      {plan && (
        <section className="insp-card">
          <div className="insp-card-header">
            <h3>Piatti di stampa ({plates.length})</h3>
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
              const plateVol = plate.items.reduce(
                (s, it) => s + (it.partMeta.volumeCm3 || 0),
                0
              );
              const plateWeight = estimateMaterialWeightGrams(
                plateVol,
                effPrint.material,
                effPrint.infillPercent
              );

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
                      <span className="mono-dim">
                        {plate.utilizationPct}% · ~{plateWeight.practicalGrams}g {effPrint.material}
                      </span>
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
                              title="Ruota 90° (tasto R)"
                              aria-label={`Ruota ${inst.partName} di 90 gradi`}
                              onClick={() => onRotateInstance(inst.instanceId)}
                            >
                              <RotateCw size={11} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="mini-icon-btn"
                              title="Duplica (+1 copia · tasto D)"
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
          <h3>File CAD Singoli (v{version.version})</h3>
          <span className="mono-badge">
            {version.parts.length} {version.parts.length === 1 ? 'parte' : 'parti'}
          </span>
        </div>

        <div className="export-parts-list">
          {version.parts.map((p) => {
            const wEst = estimateMaterialWeightGrams(
              p.volumeCm3,
              effPrint.material,
              effPrint.infillPercent
            );
            return (
              <div key={p.name} className="export-part-row">
                <div className="export-part-info">
                  <strong>{p.name}</strong>
                  <span className="mono-dim">
                    {p.widthMm} × {p.depthMm} × {p.heightMm} mm · ~{wEst.practicalGrams}g{' '}
                    {effPrint.material}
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
            );
          })}
        </div>

        {version.parts.length > 1 && version.combinedStepUrl && (
          <a
            className="btn-secondary btn-sm btn-link"
            href={version.combinedStepUrl}
            download={`assembly_v${version.version}.step`}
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
            <img src={version.renderUrl} alt="Scheda ingegneristica a 4 viste" loading="lazy" />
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

          <div className="print-profile-box">
            <div className="print-profile-top">
              <div className="print-profile-title">
                <span className="filament-badge">{effPrint.material}</span>
                {effPrint.isAiRecommended && (
                  <span className="ai-rec-tag">Consigliato AI</span>
                )}
              </div>
              <span className="mono-dim">incluso nel .3MF</span>
            </div>

            <p className="profile-reason">
              {effPrint.reason || effPrint.spec.summary}
            </p>

            {aiSuggestedOtherMaterial && project.printProfile && (
              <button
                type="button"
                className="btn-secondary btn-sm btn-apply-ai-fil"
                onClick={() => onChangeFilament(project.printProfile!.recommendedFilament)}
              >
                Usa consiglio AI: {project.printProfile.recommendedFilament}
              </button>
            )}

            <div className="profile-override-chips">
              <span className="profile-chip">Layer {effPrint.layerHeightMm} mm</span>
              <span className="profile-chip">{effPrint.wallLoops} pareti</span>
              <span className="profile-chip">
                {effPrint.infillPercent}% {effPrint.infillPattern}
              </span>
              <span className="profile-chip">
                Supporti: {effPrint.enableSupport ? 'Albero Auto' : 'No'}
              </span>
              <span className="profile-chip">
                Brim: {effPrint.brimType === 'outer_only' ? 'Esterno' : 'No'}
              </span>
            </div>

            {effPrint.printerWarnings.length > 0 && (
              <div className="inline-callout callout-warning">
                <AlertTriangle size={14} aria-hidden="true" />
                <div className="callout-lines">
                  {effPrint.printerWarnings.map((w, idx) => (
                    <span key={idx}>{w}</span>
                  ))}
                </div>
              </div>
            )}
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
          <span>Codice Python build123d (v{version.version})</span>
        </summary>
        <div className="code-disclosure-body">
          <div className="code-editor-toolbar">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                navigator.clipboard?.writeText(editableCode).catch(() => {});
                setCodeCopied(true);
                setTimeout(() => setCodeCopied(false), 1200);
                onNotify?.('Codice Python copiato');
              }}
            >
              <Copy size={12} aria-hidden="true" />
              <span>{codeCopied ? 'Copiato' : 'Copia'}</span>
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleDownloadPython}
            >
              <FileCode size={12} aria-hidden="true" />
              <span>Scarica .py</span>
            </button>
          </div>
          <textarea
            className="python-editor scroller-thin"
            rows={14}
            value={editableCode}
            onChange={(e) => setEditableCode(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                if (!recompiling && editableCode.trim()) {
                  void onRecompileCode(editableCode);
                }
              }
            }}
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
            onClick={() => void onRecompileCode(editableCode)}
            title="Ricompila creando una nuova versione (Cmd+Invio)"
          >
            <RefreshCw size={13} className={recompiling ? 'spin' : ''} aria-hidden="true" />
            <span>
              {recompiling
                ? 'Compilazione OpenCASCADE...'
                : `Ricompila come v${(latestVersionNumber ?? version.version) + 1} (⌘↵)`}
            </span>
          </button>
        </div>
      </details>
    </aside>
  );
};
