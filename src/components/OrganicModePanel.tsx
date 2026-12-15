import React, { useEffect, useId, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  ScanEye,
  Square,
  AlertTriangle,
} from 'lucide-react';
import type {
  ApiConfigStatus,
  PrecheckResult,
  SpaceInspection,
  SpacePreset,
  UploadedPhoto,
} from '../types';
import { loadOrganicPrefs, saveOrganicPrefs } from '../lib/storage';
import { PhotoDropzone } from './PhotoDropzone';
import {
  generateMissingViewsApi,
  inspectSpaceApi,
  runPhotoPrecheckApi,
  streamOrganic3DGeneration,
  type MissingViewAngle,
} from '../lib/apiClient';
import { base64ToArrayBuffer, parse3DBufferToGeometry } from '../lib/meshUtils';

const SPACE_PRESETS: SpacePreset[] = [
  {
    id: 'tencent/Hunyuan3D-2',
    label: 'tencent/Hunyuan3D-2',
    description: 'Consigliato per foto singola: geometria solida e veloce (/shape_generation)',
    supportsMultiView: false,
    badge: 'Attivo · ZeroGPU',
  },
  {
    id: 'tencent/Hunyuan3D-2mv',
    label: 'tencent/Hunyuan3D-2mv (Multi-Vista)',
    description: 'Supporta da 1 a 4 foto (Fronte, Retro, Sinistra, Destra) per ricostruzione completa',
    supportsMultiView: true,
    badge: '1–4 Foto',
  },
  {
    id: 'trellis-community/TRELLIS',
    label: 'trellis-community/TRELLIS',
    description: 'Ottimo dettaglio organico, supporta 1 o più angolazioni dello stesso soggetto',
    supportsMultiView: true,
    badge: 'Multi-foto',
  },
  {
    id: 'microsoft/TRELLIS.2',
    label: 'microsoft/TRELLIS.2',
    description: 'Nuova pipeline TRELLIS 2 ad alta risoluzione per singola foto',
    supportsMultiView: false,
    badge: 'HD',
  },
];

interface OrganicModePanelProps {
  apiStatus: ApiConfigStatus | null;
  onModelGenerated: (
    geometry: THREE.BufferGeometry,
    name: string,
    sourceLabel: string,
    autoScaledNotice: boolean
  ) => void;
}

export const OrganicModePanel: React.FC<OrganicModePanelProps> = ({
  apiStatus,
  onModelGenerated,
}) => {
  const [initialOrganicPrefs] = useState(() => loadOrganicPrefs());
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [selectedPreset, setSelectedPreset] = useState<string>(
    initialOrganicPrefs?.selectedPreset ?? 'tencent/Hunyuan3D-2'
  );
  const [customSpaceId, setCustomSpaceId] = useState<string>(
    initialOrganicPrefs?.customSpaceId ?? ''
  );
  const [autoPrecheck, setAutoPrecheck] = useState<boolean>(
    initialOrganicPrefs?.autoPrecheck ?? false
  );
  const [removeBackground, setRemoveBackground] = useState<boolean>(
    initialOrganicPrefs?.removeBackground ?? true
  );
  const [steps, setSteps] = useState<number>(initialOrganicPrefs?.steps ?? 15);

  useEffect(() => {
    saveOrganicPrefs({
      selectedPreset,
      customSpaceId,
      autoPrecheck,
      removeBackground,
      steps,
    });
  }, [selectedPreset, customSpaceId, autoPrecheck, removeBackground, steps]);

  const [precheckLoading, setPrecheckLoading] = useState(false);
  const [precheckResult, setPrecheckResult] = useState<PrecheckResult | null>(null);
  const [precheckError, setPrecheckError] = useState<string | null>(null);

  const [inspectLoading, setInspectLoading] = useState(false);
  const [spaceInspection, setSpaceInspection] = useState<SpaceInspection | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [progressStage, setProgressStage] = useState<string>('');
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [generationError, setGenerationError] = useState<string | null>(null);

  const [generatingViews, setGeneratingViews] = useState(false);
  const [generateViewsError, setGenerateViewsError] = useState<string | null>(null);
  const [generateViewsNotice, setGenerateViewsNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!generating) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [generating]);

  const spaceSelectId = useId();
  const customSpaceInputId = useId();
  const autoPrecheckId = useId();
  const rembgId = useId();
  const stepsId = useId();
  const progressId = useId();

  const effectiveSpaceId =
    selectedPreset === 'custom' ? customSpaceId.trim() : selectedPreset;

  const activePresetObj = SPACE_PRESETS.find((p) => p.id === selectedPreset);
  const supportsMultiView =
    spaceInspection?.spaceId === effectiveSpaceId
      ? spaceInspection.supportsMultiView
      : Boolean(activePresetObj?.supportsMultiView);

  const handleAddFiles = (newFiles: File[]) => {
    setPhotos((prev) => {
      const remaining = Math.max(0, 4 - prev.length);
      const added = newFiles.slice(0, remaining).map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name,
      }));
      return [...prev, ...added];
    });
    setPrecheckResult(null);
    setPrecheckError(null);
    setGenerationError(null);
    setGenerateViewsError(null);
    setGenerateViewsNotice(null);
  };

  const handleGenerateMissingViews = async () => {
    if (photos.length === 0 || photos.length >= 4 || generatingViews || generating) return;
    const allAdditionalAngles: MissingViewAngle[] = ['back', 'left', 'right'];
    // Existing photos occupy slots [0 .. photos.length-1], where slot 0 = Fronte, 1 = Retro, 2 = Sinistra, 3 = Destra
    const targetAngles = allAdditionalAngles.slice(Math.max(0, photos.length - 1));
    if (targetAngles.length === 0) return;

    setGeneratingViews(true);
    setGenerateViewsError(null);
    setGenerateViewsNotice(null);
    try {
      const { views, modelUsed } = await generateMissingViewsApi(
        photos.map((p) => p.file),
        targetAngles
      );
      if (views.length > 0) {
        setPhotos((prev) => {
          const remaining = Math.max(0, 4 - prev.length);
          const added = views.slice(0, remaining).map((v) => ({
            id: `${Date.now()}-${v.role}-${Math.random().toString(36).slice(2, 6)}`,
            file: v.file,
            previewUrl: URL.createObjectURL(v.file),
            name: v.file.name,
            viewRole: v.role,
          }));
          return [...prev, ...added];
        });
        setGenerateViewsNotice(
          `Generate ${views.length} nuove viste (${views.map((v) => v.label).join(', ')}) con ${modelUsed}!`
        );
      }
    } catch (err) {
      setGenerateViewsError(
        err instanceof Error ? err.message : 'Impossibile generare le altre angolazioni con Gemini.'
      );
    } finally {
      setGeneratingViews(false);
    }
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
    setPrecheckResult(null);
  };

  const handleRunPrecheck = async (): Promise<PrecheckResult | null> => {
    if (photos.length === 0) return null;
    setPrecheckLoading(true);
    setPrecheckError(null);
    try {
      const res = await runPhotoPrecheckApi(photos.map((p) => p.file));
      setPrecheckResult(res);
      return res;
    } catch (err) {
      setPrecheckError(err instanceof Error ? err.message : 'Errore pre-check Gemini.');
      return null;
    } finally {
      setPrecheckLoading(false);
    }
  };

  const handleInspectSpace = async () => {
    if (!effectiveSpaceId) {
      setInspectError('Specifica un ID Space valido (es. tencent/Hunyuan3D-2).');
      return;
    }
    setInspectLoading(true);
    setInspectError(null);
    setSpaceInspection(null);
    try {
      const info = await inspectSpaceApi(effectiveSpaceId);
      setSpaceInspection(info);
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Errore verifica Space.');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photos.length === 0 || generating) return;
    if (!effectiveSpaceId) {
      setGenerationError('Inserisci o seleziona uno Space Hugging Face valido.');
      return;
    }

    setGenerationError(null);
    setGenerating(true);
    setProgressPercent(null);

    try {
      if (autoPrecheck && apiStatus?.hasGeminiKey && !precheckResult) {
        setProgressStage('Analisi preliminare qualità foto con Gemini...');
        await handleRunPrecheck();
      }

      const controller = new AbortController();
      abortRef.current = controller;

      setProgressStage(`Connessione a ${effectiveSpaceId}...`);

      const finalEvent = await streamOrganic3DGeneration(
        {
          files: photos.map((p) => p.file),
          spaceId: effectiveSpaceId,
          removeBackground,
          steps,
        },
        (ev) => {
          if (ev.type === 'progress') {
            if (ev.message) setProgressStage(ev.message);
            setProgressPercent(typeof ev.progressPercent === 'number' ? ev.progressPercent : null);
          }
        },
        controller.signal
      );

      let buffer: ArrayBuffer;
      if (finalEvent.downloadUrl) {
        setProgressStage('Trasferimento binario della mesh 3D nel viewer...');
        setProgressPercent(96);
        const meshRes = await fetch(finalEvent.downloadUrl, { signal: controller.signal });
        if (!meshRes.ok) {
          throw new Error(`Impossibile scaricare la mesh dal backend (HTTP ${meshRes.status}).`);
        }
        buffer = await meshRes.arrayBuffer();
      } else if (finalEvent.fileBase64) {
        buffer = base64ToArrayBuffer(finalEvent.fileBase64);
      } else {
        throw new Error('Dati binari della mesh assenti nella risposta.');
      }

      setProgressStage('Conversione e posizionamento mesh sul piatto di stampa...');
      setProgressPercent(98);

      const format = finalEvent.format || 'glb';
      const { geometry, autoScaledFromNormalized } = await parse3DBufferToGeometry(buffer, format, {
        autoScaleTinyModelsToMm: 80,
      });

      const baseName = photos[0]?.name.replace(/\.[^.]+$/, '') || 'modello_organico';
      onModelGenerated(
        geometry,
        `${baseName}_3d`,
        `${finalEvent.spaceUsed || effectiveSpaceId}`,
        autoScaledFromNormalized
      );
      setProgressStage('Modello 3D generato e pronto sul piatto!');
      setProgressPercent(100);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setGenerationError('Generazione annullata dall\'utente.');
      } else {
        setGenerationError(err instanceof Error ? err.message : 'Errore imprevisto nella generazione 3D.');
      }
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  };

  return (
    <form className="panel-form" onSubmit={handleGenerate} aria-label="Generazione Foto a 3D Organico">
      <PhotoDropzone
        photos={photos}
        maxPhotos={4}
        label="1. Foto dell'oggetto"
        hint={
          supportsMultiView
            ? 'Carica da 1 a 4 angolazioni (Fronte, Retro, Sinistra, Destra) su sfondo uniforme e ben illuminato.'
            : 'Carica 1 foto nitida dell\'oggetto intero (oppure genera le altre angolazioni con Gemini per i motori Multi-Vista).'
        }
        showViewRoles={photos.length > 1}
        onAddFiles={handleAddFiles}
        onRemovePhoto={handleRemovePhoto}
        onGenerateMissingViews={handleGenerateMissingViews}
        generatingViews={generatingViews}
        generateViewsDisabled={!apiStatus?.hasGeminiKey || generating}
        generateViewsLabel={
          photos.length === 1
            ? 'Genera Retro, Sinistra e Destra con Gemini'
            : `Genera le ${4 - photos.length} angolazioni mancanti con Gemini`
        }
        generateViewsError={generateViewsError}
        generateViewsNotice={generateViewsNotice}
      />

      {photos.length > 1 && !supportsMultiView && (
        <div className="inline-callout callout-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <div className="multiview-switch-callout">
            <span>
              Hai {photos.length} foto, ma <strong>{effectiveSpaceId}</strong> usa una sola vista. Passa a un motore Multi-Vista per sfruttarle tutte:
            </span>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                setSelectedPreset('tencent/Hunyuan3D-2mv');
                setSpaceInspection(null);
              }}
            >
              Usa Hunyuan3D-2mv (1–4 Foto)
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Optional Gemini Photo Quality Pre-Check */}
      <div className="panel-block">
        <div className="block-header-row">
          <span className="field-label">2. Pre-check fotografico con Gemini (opzionale)</span>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={photos.length === 0 || precheckLoading || generating}
            onClick={handleRunPrecheck}
          >
            <ScanEye size={14} aria-hidden="true" />
            <span>{precheckLoading ? 'Analisi in corso...' : 'Analizza foto'}</span>
          </button>
        </div>

        <div className="checkbox-row">
          <input
            type="checkbox"
            id={autoPrecheckId}
            checked={autoPrecheck}
            onChange={(e) => setAutoPrecheck(e.target.checked)}
          />
          <label htmlFor={autoPrecheckId}>
            Esegui automaticamente il controllo qualità con Gemini prima di avviare la generazione 3D
          </label>
        </div>

        {precheckError && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{precheckError}</span>
          </div>
        )}

        {precheckResult && (
          <div
            className={`precheck-card score-${precheckResult.overallScore}`}
            role="status"
          >
            <div className="precheck-top">
              <span className="score-pill">
                {precheckResult.overallScore === 'ottimo'
                  ? 'Qualità ottima per 3D'
                  : precheckResult.overallScore === 'accettabile'
                  ? 'Qualità accettabile'
                  : 'Foto problematica'}
              </span>
              <span className="ready-tag">
                {precheckResult.readyFor3D ? 'Pronta per ricostruzione' : 'Rischio artefatti'}
              </span>
            </div>
            <p className="precheck-subject">{precheckResult.subjectDescription}</p>

            {precheckResult.issues.length > 0 && (
              <ul className="precheck-issues">
                {precheckResult.issues.map((iss, idx) => (
                  <li key={idx} className={`issue-item severity-${iss.severity}`}>
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>
                      <strong>[{iss.type}]</strong> {iss.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {precheckResult.tips.length > 0 && (
              <ul className="precheck-tips">
                {precheckResult.tips.map((tip, idx) => (
                  <li key={idx}>💡 {tip}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Step 3: Hugging Face Space Selection & Signature Verification */}
      <div className="panel-block">
        <div className="block-header-row">
          <label htmlFor={spaceSelectId} className="field-label">
            3. Motore Hugging Face Space (Gradio)
          </label>
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={inspectLoading || !effectiveSpaceId}
            onClick={handleInspectSpace}
          >
            <RefreshCw size={13} className={inspectLoading ? 'spin' : ''} aria-hidden="true" />
            <span>{inspectLoading ? 'Verifica...' : 'Verifica Space'}</span>
          </button>
        </div>

        <select
          id={spaceSelectId}
          value={selectedPreset}
          onChange={(e) => {
            setSelectedPreset(e.target.value);
            setSpaceInspection(null);
            setInspectError(null);
          }}
        >
          {SPACE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label} — [{preset.badge}]
            </option>
          ))}
          <option value="custom">Altro Space ID personalizzato (es. stabilityai/TripoSR)...</option>
        </select>

        {activePresetObj && (
          <p className="field-hint">{activePresetObj.description}</p>
        )}

        {selectedPreset === 'custom' && (
          <div className="custom-space-field">
            <label htmlFor={customSpaceInputId} className="field-label-sm">
              ID Hugging Face Space (formato <code>autore/nome-space</code>)
            </label>
            <input
              id={customSpaceInputId}
              type="text"
              placeholder="es. tencent/Hunyuan3D-2.1 oppure stabilityai/TripoSR"
              value={customSpaceId}
              onChange={(e) => setCustomSpaceId(e.target.value)}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </div>
        )}

        {inspectError && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{inspectError}</span>
          </div>
        )}

        {spaceInspection && (
          <div
            className={`inline-callout ${spaceInspection.online ? 'callout-success' : 'callout-error'}`}
            role="status"
          >
            {spaceInspection.online ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <AlertCircle size={15} aria-hidden="true" />
            )}
            <div>
              <div>{spaceInspection.message}</div>
              {spaceInspection.online && (
                <div className="space-meta-line">
                  Pipeline: <code>{spaceInspection.detectedPipeline}</code> · Multi-vista:{' '}
                  <strong>{spaceInspection.supportsMultiView ? 'Sì' : 'No'}</strong> · Rimozione sfondo:{' '}
                  <strong>{spaceInspection.supportsRembg ? 'Sì' : 'Automatica'}</strong>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Native disclosure for advanced inference settings */}
        <details className="tech-details">
          <summary>Parametri avanzati ricostruzione</summary>
          <div className="details-body">
            <div className="checkbox-row">
              <input
                type="checkbox"
                id={rembgId}
                checked={removeBackground}
                onChange={(e) => setRemoveBackground(e.target.checked)}
              />
              <label htmlFor={rembgId}>
                Scontorna automaticamente lo sfondo dall&apos;oggetto (consigliato)
              </label>
            </div>

            <div className="slider-field">
              <div className="field-label-row">
                <label htmlFor={stepsId} className="field-label-sm">
                  Step di diffusione geometrica
                </label>
                <span className="mono-val">{steps} step</span>
              </div>
              <input
                id={stepsId}
                type="range"
                min={5}
                max={40}
                step={1}
                value={steps}
                onChange={(e) => setSteps(Number(e.target.value))}
              />
              <span className="field-hint">
                Valori tra 15 e 25 bilanciano ottima definizione della mesh e minor consumo di quota ZeroGPU.
              </span>
            </div>
          </div>
        </details>
      </div>

      {/* Live Streaming Progress & Queue Status */}
      {generating && (
        <div className="generation-progress-box" role="status" aria-live="polite">
          <div className="progress-header">
            <Cpu size={15} className="spin" aria-hidden="true" />
            <label htmlFor={progressId} style={{ flex: 1 }}>
              {progressStage || 'Elaborazione in corso...'}
            </label>
            <span className="mono-val">
              {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:
              {String(elapsedSec % 60).padStart(2, '0')}
            </span>
          </div>
          <progress
            id={progressId}
            max={100}
            {...(progressPercent !== null ? { value: progressPercent } : {})}
          />
          <button
            type="button"
            className="btn-secondary btn-sm btn-cancel"
            onClick={() => abortRef.current?.abort()}
          >
            <Square size={12} aria-hidden="true" />
            <span>Annulla richiesta</span>
          </button>
        </div>
      )}

      {generationError && (
        <div className="inline-callout callout-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{generationError}</span>
        </div>
      )}

      <button
        type="submit"
        className="btn-primary btn-generate-full"
        disabled={photos.length === 0 || generating}
      >
        <Play size={16} aria-hidden="true" />
        <span>{generating ? 'Ricostruzione 3D in corso...' : 'Genera Modello 3D da Foto'}</span>
      </button>
    </form>
  );
};
