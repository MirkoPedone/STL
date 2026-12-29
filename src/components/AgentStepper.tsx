import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  HelpCircle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { AgentToolTraceItem, LiveToolStep } from '../types';

export type StepPhaseStatus = 'pending' | 'in_progress' | 'done' | 'error' | 'waiting';

export interface DerivedStepperPhase {
  id: string;
  title: string;
  status: StepPhaseStatus;
  detail?: string;
  durationMs?: number;
  retries?: number;
  renderUrl?: string;
}

interface NormalizedStep {
  tool: string;
  status: 'running' | 'ok' | 'error';
  message: string;
  durationMs?: number;
  renderUrl?: string;
}

function deriveCadStepperPhases(
  rawSteps: NormalizedStep[],
  running: boolean,
  hasClarification: boolean,
  liveStatus?: string
): DerivedStepperPhase[] {
  const byTool = (name: string) => rawSteps.filter((s) => s.tool === name);

  const clarifSteps = byTool('ask_user_clarification');
  const stdSteps = byTool('lookup_standard_engineering');
  const traceSteps = byTool('trace_image_to_3d');
  const compileSteps = [...traceSteps, ...byTool('compile_build123d')];
  const inspectSteps = byTool('inspect_printability_and_fit');
  const renderSteps = byTool('render_inspection_sheet');
  const deliverSteps = byTool('finish_and_deliver');

  const lastOf = <T,>(arr: T[]): T | undefined =>
    arr.length > 0 ? arr[arr.length - 1] : undefined;

  const phases: DerivedStepperPhase[] = [];

  // Phase 1: Specification & engineering analysis
  const p1LastClarif = lastOf(clarifSteps);
  const p1LastStd = lastOf(stdSteps);
  const hasStartedModeling =
    compileSteps.length > 0 || inspectSteps.length > 0 || renderSteps.length > 0 || deliverSteps.length > 0;

  let p1Status: StepPhaseStatus = 'pending';
  let p1Detail: string | undefined;
  if (hasClarification || p1LastClarif) {
    p1Status = 'waiting';
    p1Detail = 'In attesa della tua scelta per procedere';
  } else if (hasStartedModeling) {
    p1Status = 'done';
    p1Detail = p1LastStd?.message || 'Specifica e quote analizzate';
  } else if (p1LastStd?.status === 'running' || running) {
    p1Status = 'in_progress';
    p1Detail = p1LastStd?.message || liveStatus || 'Analisi specifica e vincoli...';
  } else if (!running && rawSteps.length === 0) {
    p1Status = 'done';
  }

  phases.push({
    id: 'analyze',
    title: 'Analisi specifica e quote',
    status: p1Status,
    detail: p1Detail,
    durationMs: p1LastStd?.durationMs,
  });

  // Phase 2: B-Rep modeling & compilation (build123d)
  const lastCompile = lastOf(compileSteps);
  const compileFailedCount = compileSteps.filter((s) => s.status === 'error').length;
  let p2Status: StepPhaseStatus = 'pending';
  if (lastCompile) {
    p2Status =
      lastCompile.status === 'running'
        ? 'in_progress'
        : lastCompile.status === 'ok'
        ? 'done'
        : 'error';
  }
  phases.push({
    id: 'compile',
    title: traceSteps.length > 0 ? 'Vettorializzazione immagine → 3D' : 'Modellazione B-Rep (build123d)',
    status: p2Status,
    detail: lastCompile?.message,
    durationMs: lastCompile?.durationMs,
    retries: compileFailedCount > 0 ? compileFailedCount : undefined,
  });

  // Phase 3: Metrology & FDM printability (trimesh)
  const lastInspect = lastOf(inspectSteps);
  let p3Status: StepPhaseStatus = 'pending';
  if (lastInspect) {
    p3Status =
      lastInspect.status === 'running'
        ? 'in_progress'
        : lastInspect.status === 'ok'
        ? 'done'
        : 'error';
  } else if (p2Status === 'done' && running && renderSteps.length === 0) {
    p3Status = 'in_progress';
  }
  phases.push({
    id: 'inspect',
    title: 'Metrologia e stampabilità',
    status: p3Status,
    detail: lastInspect?.message,
    durationMs: lastInspect?.durationMs,
  });

  // Phase 4: 4-view render & visual verification
  const lastRender = lastOf(renderSteps);
  let p4Status: StepPhaseStatus = 'pending';
  if (lastRender) {
    p4Status =
      lastRender.status === 'running'
        ? 'in_progress'
        : lastRender.status === 'ok'
        ? 'done'
        : 'error';
  } else if (p3Status === 'done' && running && deliverSteps.length === 0) {
    p4Status = 'in_progress';
  }
  phases.push({
    id: 'render',
    title: 'Scheda 4 viste e verifica visiva',
    status: p4Status,
    detail: lastRender?.message,
    durationMs: lastRender?.durationMs,
    renderUrl: lastRender?.renderUrl,
  });

  // Phase 5: Delivery & plate auto-arrange
  const lastDeliver = lastOf(deliverSteps);
  let p5Status: StepPhaseStatus = 'pending';
  if (lastDeliver) {
    p5Status =
      lastDeliver.status === 'running'
        ? 'in_progress'
        : lastDeliver.status === 'ok'
        ? 'done'
        : 'error';
  } else if (!running && !hasClarification && p2Status === 'done' && p4Status === 'done') {
    p5Status = 'done';
    // Even if model concluded via text fallback after render, delivery succeeded
  } else if (running && p4Status === 'done') {
    p5Status = 'in_progress';
    // Agent is visually reviewing the 4-view sheet and finalizing
  }

  phases.push({
    id: 'deliver',
    title: 'Consegna STL · STEP · Piatti',
    status: p5Status,
    detail:
      lastDeliver?.message ||
      (p5Status === 'in_progress'
        ? 'Ispezione visiva della scheda 4 viste in corso...'
        : p5Status === 'done'
        ? 'Pronto sul piatto 3D'
        : undefined),
    durationMs: lastDeliver?.durationMs,
  });

  return phases;
}

interface AgentStepperProps {
  mode: 'live' | 'completed';
  liveSteps?: LiveToolStep[];
  completedTrace?: AgentToolTraceItem[];
  liveStatus?: string;
  liveThought?: string;
  hasClarification?: boolean;
  onOpenRenderLightbox?: (url: string) => void;
}

export const AgentStepper: React.FC<AgentStepperProps> = ({
  mode,
  liveSteps,
  completedTrace,
  liveStatus,
  liveThought,
  hasClarification = false,
  onOpenRenderLightbox,
}) => {
  const isLive = mode === 'live';
  const [expanded, setExpanded] = useState(isLive);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!isLive) return;
    setExpanded(true);
    const startedAt = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((Date.now() - startedAt) / 1000);
    }, 250);
    return () => window.clearInterval(id);
  }, [isLive]);

  const normalized: NormalizedStep[] = isLive
    ? (liveSteps ?? []).map((s) => ({
        tool: s.tool,
        status: s.status,
        message: s.message,
        durationMs: s.durationMs,
        renderUrl: s.renderUrl,
      }))
    : (completedTrace ?? []).map((t) => ({
        tool: t.tool,
        status: t.ok ? 'ok' : 'error',
        message: t.summary,
        durationMs: t.durationMs,
        renderUrl: t.renderUrl,
      }));

  const phases = deriveCadStepperPhases(normalized, isLive, hasClarification, liveStatus);
  const doneCount = phases.filter((p) => p.status === 'done').length;
  const activePhase =
    phases.find((p) => p.status === 'in_progress') ||
    phases.find((p) => p.status === 'waiting') ||
    phases.find((p) => p.status === 'error');

  const totalTraceMs = (completedTrace ?? []).reduce((acc, t) => acc + (t.durationMs || 0), 0);

  const headerFocusText = isLive
    ? activePhase?.detail || activePhase?.title || liveStatus || 'Agente CAD in esecuzione...'
    : hasClarification
    ? 'In attesa di chiarimento'
    : `${doneCount}/${phases.length} fasi completate${
        totalTraceMs > 0 ? ` · ${(totalTraceMs / 1000).toFixed(1)}s tool` : ''
      }`;

  return (
    <div
      className={`agy-stepper ${isLive ? 'agy-stepper-live' : 'agy-stepper-done'}`}
      role={isLive ? 'status' : undefined}
      aria-live={isLive ? 'polite' : undefined}
    >
      <button
        type="button"
        className="agy-stepper-header"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="agy-stepper-chevron" aria-hidden="true">
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>

        <span className="agy-stepper-icon-lead" aria-hidden="true">
          {isLive ? (
            <Loader2 size={14} className="spin" />
          ) : hasClarification ? (
            <HelpCircle size={14} />
          ) : (
            <Sparkles size={14} />
          )}
        </span>

        <span className="agy-stepper-focus">{headerFocusText}</span>

        <span className="agy-stepper-meta">
          {isLive ? `${elapsedSec.toFixed(1)}s` : `${doneCount}/${phases.length}`}
        </span>
      </button>

      {/* Thin Antigravity progress track */}
      <div className="agy-stepper-bar-track" aria-hidden="true">
        <div
          className={`agy-stepper-bar-fill ${isLive ? 'is-live' : ''}`}
          style={{
            width: `${Math.max(
              isLive ? 10 : 0,
              Math.round(((doneCount + (activePhase?.status === 'in_progress' ? 0.45 : 0)) / phases.length) * 100)
            )}%`,
          }}
        />
      </div>

      {expanded && (
        <ol className="agy-stepper-list">
          {phases.map((phase) => (
            <li key={phase.id} className={`agy-step agy-step-${phase.status}`}>
              <span className="agy-step-rail" aria-hidden="true">
                <span className="agy-step-dot">
                  {phase.status === 'done' ? (
                    <Check size={10} strokeWidth={3} />
                  ) : phase.status === 'in_progress' ? (
                    <Loader2 size={11} className="spin" />
                  ) : phase.status === 'error' ? (
                    <AlertCircle size={11} />
                  ) : phase.status === 'waiting' ? (
                    <HelpCircle size={11} />
                  ) : (
                    <Circle size={8} />
                  )}
                </span>
              </span>

              <div className="agy-step-content">
                <div className="agy-step-title-row">
                  <span className="agy-step-title">{phase.title}</span>
                  {phase.retries && (
                    <span className="agy-step-retry-badge">
                      auto-fix ×{phase.retries}
                    </span>
                  )}
                  {typeof phase.durationMs === 'number' && phase.durationMs > 0 && (
                    <span className="agy-step-time">
                      {(phase.durationMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>
                {phase.detail && <p className="agy-step-detail">{phase.detail}</p>}
                {phase.renderUrl && onOpenRenderLightbox && (
                  <button
                    type="button"
                    className="agy-step-thumb"
                    onClick={() => onOpenRenderLightbox(phase.renderUrl!)}
                  >
                    <img src={phase.renderUrl} alt="Anteprima scheda 4 viste" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {isLive && expanded && liveThought && (
        <div className="agy-stepper-thought">{liveThought}</div>
      )}
    </div>
  );
};
