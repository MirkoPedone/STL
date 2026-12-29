import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  MessageSquare,
  X,
} from 'lucide-react';
import type {
  AgentStreamEvent,
  FilamentChoice,
  LiveToolStep,
  ProjectListItem,
  ProjectRecord,
  ServerStatusV2,
} from './types';
import {
  abortAgentRunApi,
  attachAgentRunStreamApi,
  deleteProjectApi,
  fetchProjectApi,
  fetchStatusV2,
  listProjectsApi,
  loadBrowserGeminiKey,
  recompileProjectCodeApi,
  saveBrowserGeminiKey,
  streamAgentRunApi,
  updateProjectMetaApi,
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
import {
  getProjectIdFromUrl,
  loadGlobalSession,
  loadPerProjectUiState,
  loadWorkspaceLayout,
  removePerProjectUiState,
  saveGlobalSession,
  savePerProjectUiState,
  saveWorkspaceLayout,
  syncProjectIdToUrl,
  type WorkspaceLayoutPrefs,
} from './lib/workspaceState';
import { AgentChatPane } from './components/AgentChatPane';
import { BrandLogo } from './components/BrandLogo';
import { CadViewport3D } from './components/CadViewport3D';
import { ProjectInspector } from './components/ProjectInspector';

type MobileTab = 'chat' | 'viewport' | 'inspector';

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
  const [initialSession] = useState(() => loadGlobalSession());
  const [layout, setLayout] = useState<WorkspaceLayoutPrefs>(() => loadWorkspaceLayout());
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');

  const [status, setStatus] = useState<ServerStatusV2 | null>(null);
  const [offline, setOffline] = useState(false);
  const [hydrating, setHydrating] = useState<boolean>(() => {
    const { projectId, isNewFlag } = getProjectIdFromUrl();
    if (isNewFlag) return false;
    return Boolean(projectId || (!initialSession.explicitNewDraft && initialSession.activeProjectId));
  });

  const [projectList, setProjectList] = useState<ProjectListItem[]>([]);
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [viewedVersionNum, setViewedVersionNum] = useState<number | null>(null);
  const [bedMm, setBedMm] = useState<{ x: number; y: number }>(initialSession.defaultBedMm);
  const [filament, setFilament] = useState<FilamentChoice>(initialSession.defaultFilament);

  const [platePlan, setPlatePlan] = useState<MultiPlatePlan | null>(null);
  const [activePlateId, setActivePlateId] = useState<number | 'all'>('all');
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [initialScrollTop, setInitialScrollTop] = useState<number>(0);
  const [focusComposerTick, setFocusComposerTick] = useState<number>(0);

  const [running, setRunning] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveSteps, setLiveSteps] = useState<LiveToolStep[]>([]);
  const [liveThought, setLiveThought] = useState('');
  const [runError, setRunError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [recompiling, setRecompiling] = useState(false);
  const [recompileError, setRecompileError] = useState<string | null>(null);

  const [noticeText, setNoticeText] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [lightboxDragging, setLightboxDragging] = useState(false);
  const lightboxDragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null
  );
  const lightboxDialogRef = useRef<HTMLDialogElement | null>(null);

  const [browserKey, setBrowserKey] = useState(() => loadBrowserGeminiKey());
  const [keyDraft, setKeyDraft] = useState(browserKey);
  const [showKey, setShowKey] = useState(false);
  const keysDialogRef = useRef<HTMLDialogElement | null>(null);
  const keyInputId = useId();

  const notify = useCallback((msg: string) => {
    setNoticeText(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeText(null);
    }, 3200);
  }, []);

  const latestVersionObj =
    project && project.versions.length > 0
      ? project.versions[project.versions.length - 1]
      : null;

  const activeVersionObj =
    project && project.versions.length > 0
      ? project.versions.find((v) => v.version === viewedVersionNum) ?? latestVersionObj
      : null;

  // Dynamic document title
  useEffect(() => {
    document.title = project
      ? `${project.title}${activeVersionObj ? ` (v${activeVersionObj.version})` : ''} · FormaLab`
      : 'FormaLab — Studio CAD AI & Multi-Piatto 3D';
  }, [project, activeVersionObj]);

  const applyLoadedProject = useCallback((rec: ProjectRecord, replaceUrl = false) => {
    const savedUi = loadPerProjectUiState(rec.id);
    const latestVer = rec.versions[rec.versions.length - 1]?.version ?? null;
    const targetVerNum =
      savedUi?.version && rec.versions.some((v) => v.version === savedUi.version)
        ? savedUi.version
        : latestVer;
    const targetVerObj =
      rec.versions.find((v) => v.version === targetVerNum) ??
      rec.versions[rec.versions.length - 1] ??
      null;

    const effectiveBed = savedUi?.bedMm ?? rec.bedMm ?? { x: 256, y: 256 };
    const effectiveFilament: FilamentChoice = savedUi?.filament ?? rec.filament ?? 'auto';

    setProject(rec);
    setViewedVersionNum(targetVerObj?.version ?? null);
    setBedMm(effectiveBed);
    setFilament(effectiveFilament);
    setInitialScrollTop(savedUi?.chatScrollTop ?? 0);
    setSelectedInstanceId(null);

    if (targetVerObj && targetVerObj.parts.length > 0) {
      // Restore user's custom plate arrangement if it matches the same version & part set
      const savedPlan = savedUi?.platePlan;
      const savedPartNames = new Set(
        savedPlan?.plates.flatMap((p) => p.items.map((i) => i.partName)) ?? []
      );
      const canReuseSavedPlan =
        Boolean(savedPlan) &&
        savedUi?.version === targetVerObj.version &&
        targetVerObj.parts.every((p) => savedPartNames.has(p.name));

      if (canReuseSavedPlan && savedPlan) {
        setPlatePlan(savedPlan);
        setActivePlateId(savedUi?.activePlateId ?? 'all');
      } else {
        setPlatePlan(createInitialMultiPlatePlan(targetVerObj.parts, effectiveBed));
        setActivePlateId('all');
      }
    } else {
      setPlatePlan(null);
      setActivePlateId('all');
    }

    saveGlobalSession({
      activeProjectId: rec.id,
      explicitNewDraft: false,
      defaultBedMm: effectiveBed,
    });
    syncProjectIdToUrl(rec.id, replaceUrl);
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await listProjectsApi();
    setProjectList(list);
    return list;
  }, []);

  // Initial load: restore exact project, version, chat scroll, and plate arrangement on refresh!
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        const s = await fetchStatusV2();
        if (!cancelled) {
          setStatus(s);
          setOffline(false);
        }
      } catch {
        if (!cancelled) setOffline(true);
      }

      try {
        const list = await refreshProjects();
        if (cancelled) return;

        const { projectId: urlPrjId, isNewFlag } = getProjectIdFromUrl();
        if (isNewFlag) {
          setHydrating(false);
          return;
        }

        const session = loadGlobalSession();
        let targetId: string | null = urlPrjId;
        if (!targetId && !session.explicitNewDraft) {
          targetId = session.activeProjectId || (list[0]?.id ?? null);
        }

        if (targetId) {
          try {
            const rec = await fetchProjectApi(targetId);
            if (!cancelled) {
              applyLoadedProject(rec, true);
              void reattachIfRunning(rec.id);
            }
          } catch {
            // Stale project ID -> fall back to most recent available project if not explicit new
            if (!session.explicitNewDraft && list[0] && list[0].id !== targetId) {
              const fallback = await fetchProjectApi(list[0].id);
              if (!cancelled) {
                applyLoadedProject(fallback, true);
                void reattachIfRunning(fallback.id);
              }
            } else {
              saveGlobalSession({ activeProjectId: null });
              syncProjectIdToUrl(null, true);
            }
          }
        }
      } finally {
        if (!cancelled) setHydrating(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [applyLoadedProject, refreshProjects]);

  // Auto-reconnect polling when backend is temporarily offline
  useEffect(() => {
    if (!offline) return;
    const id = window.setInterval(() => {
      fetchStatusV2()
        .then((s) => {
          setStatus(s);
          setOffline(false);
          void refreshProjects();
        })
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, [offline, refreshProjects]);

  // Browser Back / Forward navigation support (?project=...)
  useEffect(() => {
    const onPopState = () => {
      const { projectId, isNewFlag } = getProjectIdFromUrl();
      if (isNewFlag || !projectId) {
        setProject(null);
        setPlatePlan(null);
        setViewedVersionNum(null);
        saveGlobalSession({ activeProjectId: null, explicitNewDraft: true });
        return;
      }
      fetchProjectApi(projectId)
        .then((rec) => applyLoadedProject(rec, true))
        .catch(() => {});
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyLoadedProject]);

  // Persist per-project UI state (viewedVersion, bedMm, filament, platePlan, activePlateId)
  useEffect(() => {
    if (!project || !activeVersionObj) return;
    savePerProjectUiState(project.id, {
      version: activeVersionObj.version,
      bedMm,
      filament,
      activePlateId,
      platePlan,
    });
  }, [project, activeVersionObj, bedMm, filament, activePlateId, platePlan]);

  // Switch viewed version (Time-Travel!)
  const handleSelectVersion = (verNum: number) => {
    if (!project) return;
    const target = project.versions.find((v) => v.version === verNum);
    if (!target) return;
    setViewedVersionNum(target.version);
    setSelectedInstanceId(null);
    if (target.parts.length > 0) {
      setPlatePlan(createInitialMultiPlatePlan(target.parts, bedMm));
      setActivePlateId('all');
    } else {
      setPlatePlan(null);
    }
    notify(`Visualizzazione versione v${target.version}`);
  };

  const handleResumeFromVersion = (verNum: number) => {
    handleSelectVersion(verNum);
    setMobileTab('chat');
    setFocusComposerTick((t) => t + 1);
    notify(`Pronto a modificare partendo da v${verNum}`);
  };

  const handleChangeBed = (nextBed: { x: number; y: number }) => {
    setBedMm(nextBed);
    saveGlobalSession({ defaultBedMm: nextBed });
    setPlatePlan((prev) => (prev ? rearrangeEntirePlan(prev, nextBed) : null));
    setActivePlateId('all');
    if (project) {
      updateProjectMetaApi(project.id, { bedMm: nextBed }).catch(() => {});
    }
  };

  const handleChangeFilament = (nextFil: FilamentChoice) => {
    setFilament(nextFil);
    saveGlobalSession({ defaultFilament: nextFil });
    if (project) {
      updateProjectMetaApi(project.id, { filament: nextFil }).catch(() => {});
    }
    notify(nextFil === 'auto' ? 'Filamento: Auto (consigliato dall’AI)' : `Filamento impostato: ${nextFil}`);
  };

  const handleAutoArrange = () => {
    setPlatePlan((prev) => (prev ? rearrangeEntirePlan(prev) : null));
    setActivePlateId('all');
    notify('Piatti riorganizzati automaticamente');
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
    notify(`Aggiunta copia di ${instance.partName}`);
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
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    requestAnimationFrame(() => {
      lightboxDialogRef.current?.showModal();
    });
  };

  const adjustLightboxZoom = (nextZoom: number) => {
    const clamped = Math.min(5, Math.max(1, Number(nextZoom.toFixed(2))));
    setLightboxZoom(clamped);
    if (clamped <= 1) {
      setLightboxPan({ x: 0, y: 0 });
    }
  };

  // Isolate pinch-to-zoom, wheel zoom, and Cmd/Ctrl +/- inside the lightbox modal so the page never zooms
  useEffect(() => {
    const dlg = lightboxDialogRef.current;
    if (!dlg || !lightboxUrl) return;

    const onWheel = (e: WheelEvent) => {
      if (!dlg.open) return;
      e.preventDefault();
      e.stopPropagation();
      // Trackpad pinch sets ctrlKey=true with smaller deltaY; regular wheel has larger deltaY
      const factor = e.ctrlKey ? 1 - e.deltaY * 0.01 : e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setLightboxZoom((prev) => {
        const next = Math.min(5, Math.max(1, Number((prev * factor).toFixed(3))));
        if (next <= 1) setLightboxPan({ x: 0, y: 0 });
        return next;
      });
    };

    const onGesture = (e: Event) => {
      if (!dlg.open) return;
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!dlg.open) return;
      if ((e.metaKey || e.ctrlKey) && ['+', '=', '-', '_', '0'].includes(e.key)) {
        e.preventDefault();
        if (e.key === '0') {
          adjustLightboxZoom(1);
        } else if (e.key === '+' || e.key === '=') {
          setLightboxZoom((z) => Math.min(5, Number((z + 0.35).toFixed(2))));
        } else {
          setLightboxZoom((z) => {
            const next = Math.max(1, Number((z - 0.35).toFixed(2)));
            if (next <= 1) setLightboxPan({ x: 0, y: 0 });
            return next;
          });
        }
      }
    };

    dlg.addEventListener('wheel', onWheel, { passive: false });
    dlg.addEventListener('gesturestart', onGesture, { passive: false } as AddEventListenerOptions);
    dlg.addEventListener('gesturechange', onGesture, { passive: false } as AddEventListenerOptions);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      dlg.removeEventListener('wheel', onWheel);
      dlg.removeEventListener('gesturestart', onGesture);
      dlg.removeEventListener('gesturechange', onGesture);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [lightboxUrl]);

  const handleSelectProject = async (id: string) => {
    try {
      const rec = await fetchProjectApi(id);
      applyLoadedProject(rec, false);
      setRunError(null);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Errore caricamento progetto.');
    }
  };

  const handleRenameProject = async (projectId: string, newTitle: string) => {
    try {
      const updated = await updateProjectMetaApi(projectId, { title: newTitle });
      setProject(updated);
      await refreshProjects();
      notify('Progetto rinominato');
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Errore rinomina progetto.');
    }
  };

  const handleNewProject = () => {
    setProject(null);
    setViewedVersionNum(null);
    setPlatePlan(null);
    setActivePlateId('all');
    setSelectedInstanceId(null);
    setInitialScrollTop(0);
    setRunError(null);
    setLiveSteps([]);
    setLiveThought('');
    saveGlobalSession({ activeProjectId: null, explicitNewDraft: true });
    syncProjectIdToUrl(null, false);
    setFocusComposerTick((t) => t + 1);
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProjectApi(id);
    removePerProjectUiState(id);
    const list = await refreshProjects();
    if (project?.id === id) {
      if (list.length > 0) {
        const nextRec = await fetchProjectApi(list[0].id);
        applyLoadedProject(nextRec, true);
      } else {
        handleNewProject();
      }
    }
    notify('Progetto eliminato');
  };

  const handleScrollPositionChange = useCallback(
    (scrollTop: number) => {
      if (!project) return;
      savePerProjectUiState(project.id, { chatScrollTop: scrollTop });
    },
    [project]
  );

  const activeRunProjectIdRef = useRef<string | null>(null);

  const handleAgentStreamEvent = useCallback(
    (ev: AgentStreamEvent) => {
      if (ev.projectId) {
        activeRunProjectIdRef.current = ev.projectId;
        saveGlobalSession({
          activeProjectId: ev.projectId,
          explicitNewDraft: false,
        });
        syncProjectIdToUrl(ev.projectId, false);
      }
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
        const nextPrj = ev.project;
        const newest = nextPrj.versions[nextPrj.versions.length - 1] ?? null;
        setProject(nextPrj);
        setViewedVersionNum(newest?.version ?? null);
        if (newest && newest.parts.length > 0) {
          setPlatePlan(createInitialMultiPlatePlan(newest.parts, nextPrj.bedMm));
          setActivePlateId('all');
        }
        saveGlobalSession({
          activeProjectId: nextPrj.id,
          explicitNewDraft: false,
        });
        syncProjectIdToUrl(nextPrj.id, false);
      }
    },
    []
  );

  // Seamlessly re-attach to an in-flight AI run after a browser refresh (F5)
  const reattachIfRunning = useCallback(
    async (projectId: string) => {
      const ctrl = new AbortController();
      let started = false;
      try {
        const res = await attachAgentRunStreamApi(
          projectId,
          (ev) => {
            if (!started) {
              started = true;
              abortRef.current = ctrl;
              activeRunProjectIdRef.current = projectId;
              setRunning(true);
              setRunError(null);
              setLiveSteps([]);
              setLiveThought('');
              setLiveStatus('Riconnesso all’elaborazione in corso...');
            }
            handleAgentStreamEvent(ev);
          },
          ctrl.signal
        );
        if (res.attached) {
          if (res.project) {
            const newest = res.project.versions[res.project.versions.length - 1] ?? null;
            setProject(res.project);
            setViewedVersionNum(newest?.version ?? null);
            if (newest && newest.parts.length > 0) {
              setPlatePlan(createInitialMultiPlatePlan(newest.parts, res.project.bedMm));
              setActivePlateId('all');
            }
          }
          await refreshProjects();
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' && started) {
          setRunError(err instanceof Error ? err.message : 'Errore durante la generazione CAD.');
        }
      } finally {
        if (started) {
          setRunning(false);
          abortRef.current = null;
          activeRunProjectIdRef.current = null;
        }
      }
    },
    [handleAgentStreamEvent, refreshProjects]
  );

  const handleSendMessage = async (message: string, files: File[]) => {
    if (running) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    activeRunProjectIdRef.current = project?.id ?? null;
    setRunning(true);
    setRunError(null);
    setLiveStatus('Connessione all’agente CAD...');
    setLiveSteps([]);
    setLiveThought('');

    const baseVerToUse = activeVersionObj?.version;

    try {
      const updatedProject = await streamAgentRunApi(
        {
          projectId: project?.id,
          message,
          files,
          bedX: bedMm.x,
          bedY: bedMm.y,
          filament,
          baseVersion: baseVerToUse,
        },
        handleAgentStreamEvent,
        ctrl.signal
      );

      if (updatedProject) {
        const newest = updatedProject.versions[updatedProject.versions.length - 1] ?? null;
        setProject(updatedProject);
        setViewedVersionNum(newest?.version ?? null);
        if (newest && newest.parts.length > 0) {
          setPlatePlan(createInitialMultiPlatePlan(newest.parts, bedMm));
          setActivePlateId('all');
        }
        saveGlobalSession({
          activeProjectId: updatedProject.id,
          explicitNewDraft: false,
        });
        syncProjectIdToUrl(updatedProject.id, false);
      }
      await refreshProjects();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setRunError(err instanceof Error ? err.message : 'Errore durante la generazione CAD.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
      activeRunProjectIdRef.current = null;
    }
  };

  const handleAskAgentSplitForBed = (oversizedNames: string[]) => {
    setMobileTab('chat');
    const prompt = `Le seguenti parti superano il piatto ${bedMm.x} × ${bedMm.y} mm: ${oversizedNames.join(
      ', '
    )}. Dividile in sotto-parti separate che entrino comodamente nel piatto ${bedMm.x} × ${
      bedMm.y
    } mm aggiungendo un incastro meccanico pulito (coda di rondine o spine di allineamento con tolleranza FDM 0.25 mm) senza rovinare la funzionalità delle superfici attive. Restituisci ogni sotto-parte come chiave separata nel dict così verranno distribuite automaticamente su più piatti.`;
    void handleSendMessage(prompt, []);
  };

  const handleAbortRun = () => {
    const pid = activeRunProjectIdRef.current || project?.id;
    if (pid) {
      void abortAgentRunApi(pid);
    }
    abortRef.current?.abort();
    notify('Esecuzione interrotta');
  };

  const handleRecompileCode = async (code: string) => {
    if (!project) return;
    setRecompiling(true);
    setRecompileError(null);
    try {
      const updated = await recompileProjectCodeApi(
        project.id,
        code,
        activeVersionObj?.version
      );
      const newest = updated.versions[updated.versions.length - 1] ?? null;
      setProject(updated);
      setViewedVersionNum(newest?.version ?? null);
      if (newest && newest.parts.length > 0) {
        setPlatePlan(createInitialMultiPlatePlan(newest.parts, bedMm));
        setActivePlateId('all');
      }
      await refreshProjects();
      notify(`Ricompilato come versione v${newest?.version ?? updated.currentVersion}`);
    } catch (err) {
      setRecompileError(err instanceof Error ? err.message : 'Errore compilazione.');
    } finally {
      setRecompiling(false);
    }
  };

  // Draggable split pane resizers
  const startResize = (side: 'left' | 'right', startEvent: React.PointerEvent) => {
    startEvent.preventDefault();
    const startX = startEvent.clientX;
    const startChatW = layout.chatWidthPx;
    const startInspW = layout.inspectorWidthPx;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') {
        const nextW = Math.min(580, Math.max(310, startChatW + dx));
        setLayout((prev) => ({ ...prev, chatWidthPx: nextW }));
      } else {
        const nextW = Math.min(520, Math.max(300, startInspW - dx));
        setLayout((prev) => ({ ...prev, inspectorWidthPx: nextW }));
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('is-resizing-panes');
      setLayout((cur) => saveWorkspaceLayout(cur));
    };

    document.body.classList.add('is-resizing-panes');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const hasGemini = Boolean(browserKey || status?.hasGeminiKey);

  const gridTemplateColumns = [
    layout.chatCollapsed ? '0px' : `${layout.chatWidthPx}px`,
    layout.chatCollapsed ? '0px' : '5px',
    'minmax(0, 1fr)',
    layout.inspectorCollapsed ? '0px' : '5px',
    layout.inspectorCollapsed ? '0px' : `${layout.inspectorWidthPx}px`,
  ].join(' ');

  return (
    <div className="v2-shell">
      <header className="v2-header">
        <div className="v2-brand">
          <BrandLogo size={28} className="brand-logo" />
          <div className="brand-copy">
            <div className="brand-title-row">
              <h1>FormaLab</h1>
              <span className="brand-badge">CAD AI</span>
            </div>
            <span className="brand-sub">B-Rep · Multi-Piatto · Versioning</span>
          </div>
        </div>

        {/* Mobile / Narrow-Screen Segmented Switcher */}
        <nav className="mobile-pane-tabs" aria-label="Sezioni area di lavoro">
          <button
            type="button"
            className={`mobile-pane-tab ${mobileTab === 'chat' ? 'active' : ''}`}
            onClick={() => setMobileTab('chat')}
          >
            <MessageSquare size={13} aria-hidden="true" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className={`mobile-pane-tab ${mobileTab === 'viewport' ? 'active' : ''}`}
            onClick={() => setMobileTab('viewport')}
          >
            <Box size={13} aria-hidden="true" />
            <span>3D ({platePlan?.plates.length ?? 1})</span>
          </button>
          <button
            type="button"
            className={`mobile-pane-tab ${mobileTab === 'inspector' ? 'active' : ''}`}
            onClick={() => setMobileTab('inspector')}
          >
            <Layers size={13} aria-hidden="true" />
            <span>Versioni &amp; Export</span>
          </button>
        </nav>

        <div className="v2-status-bar">
          {noticeText && (
            <span className="live-toast-pill" role="status" aria-live="polite">
              <CheckCircle2 size={12} aria-hidden="true" />
              <span>{noticeText}</span>
            </span>
          )}

          {offline ? (
            <span className="status-pill pill-err" title="Backend non raggiungibile, riconnessione automatica in corso">
              <AlertCircle size={13} aria-hidden="true" /> Backend offline...
            </span>
          ) : (
            <>
              <span
                className={`status-pill ${status?.pythonKernelReady ? 'pill-ok' : 'pill-err'}`}
                title="Motore CAD parametrico Python build123d / OpenCASCADE (locale e gratuito)"
              >
                <span className={`status-dot ${status?.pythonKernelReady ? 'dot-ok' : 'dot-err'}`} />
                <span>build123d</span>
              </span>
              <span
                className={`status-pill ${hasGemini ? 'pill-ok' : 'pill-warn'}`}
                title={`Modello agente: ${status?.agentModel || 'gemini-3-flash-preview'}`}
              >
                <span className={`status-dot ${hasGemini ? 'dot-ok' : 'dot-warn'}`} />
                <span>{status?.agentModel?.replace(/^gemini-/, '').replace(/-preview$/, '') || '3-flash'}</span>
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

      <main
        className={`v2-main mobile-active-${mobileTab}`}
        style={{ '--desktop-grid-cols': gridTemplateColumns } as React.CSSProperties}
      >
        <div className={`pane-slot slot-chat ${layout.chatCollapsed ? 'is-collapsed' : ''}`}>
          <AgentChatPane
            project={project}
            projectList={projectList}
            hydrating={hydrating}
            viewedVersion={activeVersionObj?.version ?? null}
            latestVersionNumber={latestVersionObj?.version ?? null}
            focusComposerTick={focusComposerTick}
            initialScrollTop={initialScrollTop}
            running={running}
            liveStatus={liveStatus}
            liveSteps={liveSteps}
            liveThought={liveThought}
            error={runError}
            onSelectProject={handleSelectProject}
            onNewProject={handleNewProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onSelectVersion={handleSelectVersion}
            onReturnToLatestVersion={
              latestVersionObj ? () => handleSelectVersion(latestVersionObj.version) : undefined
            }
            onScrollPositionChange={handleScrollPositionChange}
            onSendMessage={handleSendMessage}
            onAbortRun={handleAbortRun}
            onOpenRenderLightbox={openLightbox}
          />
        </div>

        {/* Left Resizer Divider */}
        <div
          className={`pane-resizer ${layout.chatCollapsed ? 'is-collapsed' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Ridimensiona pannello chat"
          title="Trascina per ridimensionare (doppio click per reset)"
          onPointerDown={(e) => startResize('left', e)}
          onDoubleClick={() =>
            setLayout((cur) => saveWorkspaceLayout({ ...cur, chatWidthPx: 400 }))
          }
        />

        <div className="pane-slot slot-viewport">
          <CadViewport3D
            plan={platePlan}
            activePlateId={activePlateId}
            onSelectPlate={setActivePlateId}
            selectedInstanceId={selectedInstanceId}
            onSelectInstance={setSelectedInstanceId}
            bedMm={bedMm}
            onChangeBed={handleChangeBed}
            filament={filament}
            onChangeFilament={handleChangeFilament}
            aiPrintProfile={project?.printProfile}
            onAutoArrange={handleAutoArrange}
            onAddEmptyPlate={handleAddEmptyPlate}
            onRotateInstance={handleRotateInstance}
            onDuplicatePart={handleDuplicatePart}
            onMoveInstanceToPlate={handleMoveInstanceToPlate}
            onRemoveInstance={handleRemoveInstance}
            chatCollapsed={layout.chatCollapsed}
            inspectorCollapsed={layout.inspectorCollapsed}
            onToggleChatCollapsed={() =>
              setLayout((cur) =>
                saveWorkspaceLayout({ ...cur, chatCollapsed: !cur.chatCollapsed })
              )
            }
            onToggleInspectorCollapsed={() =>
              setLayout((cur) =>
                saveWorkspaceLayout({ ...cur, inspectorCollapsed: !cur.inspectorCollapsed })
              )
            }
            versionTag={
              activeVersionObj ? `${project?.id}_v${activeVersionObj.version}` : undefined
            }
          />
        </div>

        {/* Right Resizer Divider */}
        <div
          className={`pane-resizer ${layout.inspectorCollapsed ? 'is-collapsed' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Ridimensiona pannello ispettore"
          title="Trascina per ridimensionare (doppio click per reset)"
          onPointerDown={(e) => startResize('right', e)}
          onDoubleClick={() =>
            setLayout((cur) => saveWorkspaceLayout({ ...cur, inspectorWidthPx: 356 }))
          }
        />

        <div className={`pane-slot slot-inspector ${layout.inspectorCollapsed ? 'is-collapsed' : ''}`}>
          <ProjectInspector
            project={project}
            version={activeVersionObj}
            latestVersionNumber={latestVersionObj?.version ?? null}
            plan={platePlan}
            bedMm={bedMm}
            filament={filament}
            onChangeFilament={handleChangeFilament}
            activePlateId={activePlateId}
            selectedInstanceId={selectedInstanceId}
            onSelectVersion={handleSelectVersion}
            onResumeFromVersion={handleResumeFromVersion}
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
            onNotify={notify}
            recompiling={recompiling}
            recompileError={recompileError}
            agentRunning={running}
          />
        </div>
      </main>

      {/* 4-View Inspection Sheet / Reference Image Lightbox */}
      <dialog
        ref={lightboxDialogRef}
        className="v2-dialog lightbox-dialog"
        aria-label="Anteprima ingrandita"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClick={handleDialogBackdropFallback}
        onClose={() => {
          setLightboxZoom(1);
          setLightboxPan({ x: 0, y: 0 });
          setLightboxDragging(false);
        }}
      >
        <div className="dialog-header">
          <h2>Ispezione Ingrandita</h2>
          <div className="lightbox-controls">
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-label="Riduci zoom"
              disabled={lightboxZoom <= 1}
              onClick={() => adjustLightboxZoom(lightboxZoom - 0.35)}
            >
              −
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm lightbox-zoom-readout"
              title="Ripristina zoom 100%"
              onClick={() => adjustLightboxZoom(1)}
            >
              {Math.round(lightboxZoom * 100)}%
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-label="Aumenta zoom"
              disabled={lightboxZoom >= 5}
              onClick={() => adjustLightboxZoom(lightboxZoom + 0.35)}
            >
              +
            </button>
            <button
              type="button"
              className="btn-icon-subtle"
              aria-label="Chiudi anteprima"
              onClick={() => lightboxDialogRef.current?.close()}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {lightboxUrl && (
          <div
            className={`lightbox-img-wrap ${lightboxZoom > 1 ? 'is-zoomed' : ''} ${
              lightboxDragging ? 'is-dragging' : ''
            }`}
            onDoubleClick={() => adjustLightboxZoom(lightboxZoom > 1.1 ? 1 : 2.25)}
            onPointerDown={(e) => {
              if (lightboxZoom <= 1) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setLightboxDragging(true);
              lightboxDragStartRef.current = {
                x: e.clientX,
                y: e.clientY,
                panX: lightboxPan.x,
                panY: lightboxPan.y,
              };
            }}
            onPointerMove={(e) => {
              const start = lightboxDragStartRef.current;
              if (!start || !lightboxDragging) return;
              setLightboxPan({
                x: start.panX + (e.clientX - start.x),
                y: start.panY + (e.clientY - start.y),
              });
            }}
            onPointerUp={() => {
              setLightboxDragging(false);
              lightboxDragStartRef.current = null;
            }}
            onPointerCancel={() => {
              setLightboxDragging(false);
              lightboxDragStartRef.current = null;
            }}
          >
            <img
              src={lightboxUrl}
              alt="Anteprima tecnica ingrandita"
              draggable={false}
              style={{
                transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
              }}
            />
          </div>
        )}
      </dialog>

      {/* Browser API Key Modal */}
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
            notify('Chiave API salvata');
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
