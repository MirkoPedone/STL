import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  X,
} from 'lucide-react';
import type {
  LiveToolStep,
  ProjectListItem,
  ProjectRecord,
  ServerStatusV2,
} from './types';
import {
  deleteProjectApi,
  fetchProjectApi,
  fetchStatusV2,
  listProjectsApi,
  loadBrowserGeminiKey,
  recompileProjectCodeApi,
  saveBrowserGeminiKey,
  streamAgentRunApi,
} from './lib/apiClient';
import {
  addEmptyPlateToPlan,
  createInitialMultiPlatePlan,
  duplicatePartInPlan,
  moveInstanceToPlate,
  rearrangeEntirePlan,
  removeInstanceFromPlan,
  rotateInstanceInPlan,
  type MultiPlatePlan,
  type PlatePartInstance,
} from './lib/platePacker';
import { AgentChatPane } from './components/AgentChatPane';
import { CadViewport3D } from './components/CadViewport3D';
import { ProjectInspector } from './components/ProjectInspector';

/**
 * Light-dismiss fallback for browsers without native HTMLDialogElement closedby="any" (e.g. Safari).
 */
function handleDialogBackdropFallback(e: React.MouseEvent<HTMLDialogElement>) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const dialog = e.currentTarget;
  if (e.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  const inside =
    rect.top <= e.clientY &&
    e.clientY <= rect.top + rect.height &&
    rect.left <= e.clientX &&
    e.clientX <= rect.left + rect.width;
  if (!inside) {
    dialog.close();
  }
}

export const App: React.FC = () => {
  const [status, setStatus] = useState<ServerStatusV2 | null>(null);
  const [offline, setOffline] = useState(false);
  const [projectList, setProjectList] = useState<ProjectListItem[]>([]);
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [bedMm, setBedMm] = useState<{ x: number; y: number }>({ x: 256, y: 256 });

  const [platePlan, setPlatePlan] = useState<MultiPlatePlan | null>(null);
  const [activePlateId, setActivePlateId] = useState<number | 'all'>('all');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveSteps, setLiveSteps] = useState<LiveToolStep[]>([]);
  const [liveThought, setLiveThought] = useState('');
  const [runError, setRunError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [recompiling, setRecompiling] = useState(false);
  const [recompileError, setRecompileError] = useState<string | null>(null);

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const lightboxDialogRef = useRef<HTMLDialogElement | null>(null);

  const [browserKey, setBrowserKey] = useState(() => loadBrowserGeminiKey());
  const [keyDraft, setKeyDraft] = useState(browserKey);
  const [showKey, setShowKey] = useState(false);
  const keysDialogRef = useRef<HTMLDialogElement | null>(null);
  const keyInputId = useId();

  const latestVersion =
    project && project.versions.length > 0
      ? project.versions[project.versions.length - 1]
      : null;

  const refreshProjects = async () => {
    const list = await listProjectsApi();
    setProjectList(list);
  };

  useEffect(() => {
    fetchStatusV2()
      .then((s) => {
        setStatus(s);
        setOffline(false);
      })
      .catch(() => setOffline(true));
    refreshProjects().catch(() => {});
  }, []);

  // Rebuild automatic multi-plate layout whenever a new version or project loads
  useEffect(() => {
    if (!latestVersion || latestVersion.parts.length === 0) {
      setPlatePlan(null);
      setActivePlateId('all');
      setSelectedInstanceId(null);
      return;
    }
    const nextPlan = createInitialMultiPlatePlan(latestVersion.parts, bedMm);
    setPlatePlan(nextPlan);
    setActivePlateId('all');
    setSelectedInstanceId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, latestVersion?.version]);

  // Live Bambu-style auto-rearrange when user switches printer bed size
  const handleChangeBed = (nextBed: { x: number; y: number }) => {
    setBedMm(nextBed);
    setPlatePlan((prev) => {
      if (!prev) return null;
      return rearrangeEntirePlan(prev, nextBed);
    });
    setActivePlateId('all');
  };

  const handleAutoArrange = () => {
    setPlatePlan((prev) => (prev ? rearrangeEntirePlan(prev) : null));
    setActivePlateId('all');
  };

  const handleAddEmptyPlate = () => {
    setPlatePlan((prev) => {
      if (!prev) return null;
      const next = addEmptyPlateToPlan(prev);
      setActivePlateId(next.plates[next.plates.length - 1].plateId);
      return next;
    });
  };

  const handleRotateInstance = (instanceId: string) => {
    setPlatePlan((prev) => (prev ? rotateInstanceInPlan(prev, instanceId) : null));
  };

  const handleDuplicatePart = (instance: PlatePartInstance) => {
    setPlatePlan((prev) => (prev ? duplicatePartInPlan(prev, instance.partMeta) : null));
    setActivePlateId('all');
  };

  const handleMoveInstanceToPlate = (instanceId: string, targetPlateId: number) => {
    setPlatePlan((prev) => {
      if (!prev) return null;
      const next = moveInstanceToPlate(prev, instanceId, targetPlateId);
      const destPlate = next.plates.find((pl) =>
        pl.items.some((i) => i.instanceId === instanceId)
      );
      if (destPlate) setActivePlateId(destPlate.plateId);
      return next;
    });
  };

  const handleRemoveInstance = (instanceId: string) => {
    setPlatePlan((prev) => (prev ? removeInstanceFromPlan(prev, instanceId) : null));
    if (selectedInstanceId === instanceId) setSelectedInstanceId(null);
  };

  const openLightbox = (url: string) => {
    setLightboxUrl(url);
    requestAnimationFrame(() => {
      lightboxDialogRef.current?.showModal();
    });
  };

  const handleSelectProject = async (id: string) => {
    try {
      const rec = await fetchProjectApi(id);
      setBedMm(rec.bedMm || { x: 256, y: 256 });
      setProject(rec);
      setSelectedInstanceId(null);
      setRunError(null);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Errore caricamento progetto.');
    }
  };

  const handleNewProject = () => {
    setProject(null);
    setPlatePlan(null);
    setActivePlateId('all');
    setSelectedInstanceId(null);
    setRunError(null);
    setLiveSteps([]);
    setLiveThought('');
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProjectApi(id);
    if (project?.id === id) {
      setProject(null);
      setPlatePlan(null);
    }
    await refreshProjects();
  };

  const handleSendMessage = async (message: string, files: File[]) => {
    if (running) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setRunError(null);
    setLiveStatus('Connessione all’agente CAD...');
    setLiveSteps([]);
    setLiveThought('');

    try {
      const updatedProject = await streamAgentRunApi(
        {
          projectId: project?.id,
          message,
          files,
          bedX: bedMm.x,
          bedY: bedMm.y,
        },
        (ev) => {
          if (ev.type === 'status' && ev.message) {
            setLiveStatus(ev.message);
          } else if (ev.type === 'thought' && ev.message) {
            setLiveThought(ev.message);
          } else if (ev.type === 'tool_start' && ev.tool) {
            const newStep: LiveToolStep = {
              id: `ls_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              step: ev.step || 1,
              tool: ev.tool,
              status: 'running',
              message: ev.message || `Esecuzione ${ev.tool}...`,
            };
            setLiveSteps((prev) => [...prev, newStep]);
          } else if (ev.type === 'tool_result' && ev.tool) {
            setLiveSteps((prev) => {
              const copy = [...prev];
              for (let i = copy.length - 1; i >= 0; i--) {
                if (copy[i].tool === ev.tool && copy[i].status === 'running') {
                  copy[i] = {
                    ...copy[i],
                    status: ev.ok ? 'ok' : 'error',
                    message: ev.summary || copy[i].message,
                    durationMs: ev.durationMs,
                    renderUrl: ev.renderUrl,
                  };
                  return copy;
                }
              }
              return [
                ...copy,
                {
                  id: `ls_${Date.now()}`,
                  step: ev.step || 1,
                  tool: ev.tool!,
                  status: ev.ok ? 'ok' : 'error',
                  message: ev.summary || ev.tool!,
                  durationMs: ev.durationMs,
                  renderUrl: ev.renderUrl,
                },
              ];
            });
          } else if ((ev.type === 'done' || ev.type === 'clarification') && ev.project) {
            setProject(ev.project);
          }
        },
        ctrl.signal
      );

      if (updatedProject) {
        setProject(updatedProject);
      }
      await refreshProjects();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setRunError(err instanceof Error ? err.message : 'Errore durante la generazione CAD.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleAskAgentSplitForBed = (oversizedNames: string[]) => {
    const prompt = `Le seguenti parti superano il piatto ${bedMm.x} × ${bedMm.y} mm: ${oversizedNames.join(
      ', '
    )}. Dividile in sotto-parti separate che entrino comodamente nel piatto ${bedMm.x} × ${
      bedMm.y
    } mm aggiungendo un incastro meccanico pulito (coda di rondine o spine di allineamento con tolleranza FDM 0.25 mm) senza rovinare la funzionalità delle superfici attive. Restituisci ogni sotto-parte come chiave separata nel dict così verranno distribuite automaticamente su più piatti.`;
    handleSendMessage(prompt, []);
  };

  const handleAbortRun = () => {
    abortRef.current?.abort();
  };

  const handleRecompileCode = async (code: string) => {
    if (!project) return;
    setRecompiling(true);
    setRecompileError(null);
    try {
      const updated = await recompileProjectCodeApi(project.id, code);
      setProject(updated);
      await refreshProjects();
    } catch (err) {
      setRecompileError(err instanceof Error ? err.message : 'Errore compilazione.');
    } finally {
      setRecompiling(false);
    }
  };

  const hasGemini = Boolean(browserKey || status?.hasGeminiKey);

  return (
    <div className="v2-shell">
      <header className="v2-header">
        <div className="v2-brand">
          <Box size={21} className="brand-icon" aria-hidden="true" />
          <div>
            <h1>STL Workbench v2</h1>
            <span className="brand-sub">
              Agente CAD B-Rep (build123d) · Gestione Automatica Multi-Piatto stile Bambu Studio
            </span>
          </div>
        </div>

        <div className="v2-status-bar">
          {offline ? (
            <span className="status-pill pill-err">
              <AlertCircle size={13} aria-hidden="true" /> Backend v2 offline (:3002)
            </span>
          ) : (
            <>
              <span className={`status-pill ${status?.pythonKernelReady ? 'pill-ok' : 'pill-err'}`}>
                <Cpu size={13} aria-hidden="true" />
                <span>Kernel build123d: {status?.pythonKernelReady ? 'Pronto' : 'Mancante'}</span>
              </span>
              <span className={`status-pill ${hasGemini ? 'pill-ok' : 'pill-warn'}`}>
                {hasGemini ? <CheckCircle2 size={13} aria-hidden="true" /> : <AlertCircle size={13} aria-hidden="true" />}
                <span>
                  Gemini ({status?.agentModel || '3-flash'}): {hasGemini ? 'Attiva' : 'Mancante'}
                </span>
              </span>
            </>
          )}

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              setKeyDraft(browserKey);
              setShowKey(false);
              keysDialogRef.current?.showModal();
            }}
          >
            <KeyRound size={13} aria-hidden="true" />
            <span>Chiavi API</span>
          </button>
        </div>
      </header>

      <main className="v2-main">
        <AgentChatPane
          project={project}
          projectList={projectList}
          running={running}
          liveStatus={liveStatus}
          liveSteps={liveSteps}
          liveThought={liveThought}
          error={runError}
          onSelectProject={handleSelectProject}
          onNewProject={handleNewProject}
          onDeleteProject={handleDeleteProject}
          onSendMessage={handleSendMessage}
          onAbortRun={handleAbortRun}
          onOpenRenderLightbox={openLightbox}
        />

        <CadViewport3D
          plan={platePlan}
          activePlateId={activePlateId}
          onSelectPlate={setActivePlateId}
          selectedInstanceId={selectedInstanceId}
          onSelectInstance={setSelectedInstanceId}
          bedMm={bedMm}
          onChangeBed={handleChangeBed}
          onAutoArrange={handleAutoArrange}
          onAddEmptyPlate={handleAddEmptyPlate}
          onRotateInstance={handleRotateInstance}
          onDuplicatePart={handleDuplicatePart}
          onMoveInstanceToPlate={handleMoveInstanceToPlate}
          onRemoveInstance={handleRemoveInstance}
          versionTag={latestVersion ? `${project?.id}_v${latestVersion.version}` : undefined}
        />

        <ProjectInspector
          project={project}
          version={latestVersion}
          plan={platePlan}
          activePlateId={activePlateId}
          selectedInstanceId={selectedInstanceId}
          onSelectPlate={setActivePlateId}
          onSelectInstance={setSelectedInstanceId}
          onAutoArrange={handleAutoArrange}
          onAddEmptyPlate={handleAddEmptyPlate}
          onRotateInstance={handleRotateInstance}
          onDuplicatePart={handleDuplicatePart}
          onMoveInstanceToPlate={handleMoveInstanceToPlate}
          onRemoveInstance={handleRemoveInstance}
          onAskAgentSplitForBed={handleAskAgentSplitForBed}
          onOpenRenderLightbox={openLightbox}
          onRecompileCode={handleRecompileCode}
          recompiling={recompiling}
          recompileError={recompileError}
          agentRunning={running}
        />
      </main>

      {/* 4-View Inspection Sheet Lightbox (<dialog closedby="any"> + Safari fallback) */}
      <dialog
        ref={lightboxDialogRef}
        className="v2-dialog lightbox-dialog"
        aria-label="Scheda di ispezione ingegneristica a 4 viste"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClick={handleDialogBackdropFallback}
      >
        <div className="dialog-header">
          <h2>Scheda di Ispezione 4 Viste (Isometrica · Pianta XY · Sezione XZ · Laterale YZ)</h2>
          <button
            type="button"
            className="btn-icon-subtle"
            aria-label="Chiudi anteprima"
            onClick={() => lightboxDialogRef.current?.close()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {lightboxUrl && (
          <div className="lightbox-img-wrap">
            <img src={lightboxUrl} alt="Scheda ingegneristica a 4 viste" />
          </div>
        )}
      </dialog>

      {/* Browser API Key Modal (<dialog closedby="any"> + Safari fallback) */}
      <dialog
        ref={keysDialogRef}
        className="v2-dialog keys-dialog"
        aria-labelledby="v2-keys-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClick={handleDialogBackdropFallback}
      >
        <form
          className="keys-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveBrowserGeminiKey(keyDraft);
            setBrowserKey(keyDraft.trim());
            keysDialogRef.current?.close();
          }}
        >
          <div className="dialog-header">
            <h2 id="v2-keys-title">Gemini API Key (opzionale, solo browser)</h2>
            <button
              type="button"
              className="btn-icon-subtle"
              aria-label="Chiudi finestra chiavi API"
              onClick={() => keysDialogRef.current?.close()}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <p className="dialog-note">
            Se il file <code>.env</code> della cartella padre ha già <code>GEMINI_API_KEY</code> configurata, non serve
            inserirla qui. Un’eventuale chiave inserita resta salvata solo nel tuo browser.
          </p>
          <label htmlFor={keyInputId} className="field-label">
            Gemini API Key
          </label>
          <input
            id={keyInputId}
            type={showKey ? 'text' : 'password'}
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder="AIza..."
            autoComplete="off"
            spellCheck={false}
          />
          <div className="keys-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setShowKey((v) => !v)}
            >
              {showKey ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
              <span>{showKey ? 'Nascondi' : 'Mostra'}</span>
            </button>
            <div className="keys-right">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => keysDialogRef.current?.close()}
              >
                Annulla
              </button>
              <button type="submit" className="btn-primary btn-sm">
                Salva
              </button>
            </div>
          </div>
        </form>
      </dialog>
    </div>
  );
};
