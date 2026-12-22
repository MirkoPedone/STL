import React, { useEffect, useId, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Eye,
  Hammer,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  ApiConfigStatus,
  CadChatTurn,
  CadMeasurement,
  CadParameter,
  CadPartMetrics,
  CadQualityMode,
  UploadedPhoto,
} from '../types';
import { PhotoDropzone } from './PhotoDropzone';
import {
  generateMissingViewsApi,
  generateOrRefineCadApi,
  visualCheckCadApi,
  type MissingViewAngle,
} from '../lib/apiClient';
import { executeJscadToParts } from '../lib/jscadRunner';
import { loadCadSession, saveCadSession } from '../lib/storage';

const QUICK_REFINEMENTS = [
  'Allarga tutti i fori di +1 mm',
  'Aumenta lo spessore delle pareti di 1.5 mm',
  'Aggiungi raccordi/smussi sui bordi esterni',
  'Separa base e coperchio come due parti distinte su Z=0',
];

function isStaleDefaultMeasurements(list?: CadMeasurement[]): boolean {
  if (!Array.isArray(list) || list.length !== 3) return false;
  return (
    list[0]?.id === 'm1' &&
    list[0]?.valueMm === '60' &&
    list[1]?.id === 'm2' &&
    list[1]?.valueMm === '35' &&
    list[2]?.id === 'm3' &&
    list[2]?.valueMm === '4'
  );
}

export interface GeneratedCadPlateItem {
  geometry: THREE.BufferGeometry;
  name: string;
  sourceLabel: string;
  autoScaledNotice: boolean;
}

interface CadModePanelProps {
  apiStatus: ApiConfigStatus | null;
  onModelsGenerated: (
    items: GeneratedCadPlateItem[],
    hidePreviousIds?: string[]
  ) => string[];
  onCaptureSnapshot?: () => string | null;
}

export const CadModePanel: React.FC<CadModePanelProps> = ({
  apiStatus,
  onModelsGenerated,
  onCaptureSnapshot,
}) => {
  const [initialCadSession] = useState(() => loadCadSession());
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [description, setDescription] = useState<string>(initialCadSession?.description ?? '');
  const [measurements, setMeasurements] = useState<CadMeasurement[]>(() => {
    const saved = initialCadSession?.measurements;
    if (!saved || saved.length === 0) return [];
    // Clear legacy hardcoded 60/35/4 defaults if user hadn't generated anything with them
    if (!initialCadSession?.currentCode && isStaleDefaultMeasurements(saved)) {
      return [];
    }
    return saved;
  });
  const [qualityMode, setQualityMode] = useState<CadQualityMode>('precision');

  const [loading, setLoading] = useState(false);
  const [visualChecking, setVisualChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatingViews, setGeneratingViews] = useState(false);
  const [generateViewsError, setGenerateViewsError] = useState<string | null>(null);
  const [generateViewsNotice, setGenerateViewsNotice] = useState<string | null>(null);

  const [currentCode, setCurrentCode] = useState<string>(initialCadSession?.currentCode ?? '');
  const [editableCode, setEditableCode] = useState<string>(initialCadSession?.currentCode ?? '');
  const [isEditingCode, setIsEditingCode] = useState<boolean>(false);
  const [parameters, setParameters] = useState<CadParameter[]>(initialCadSession?.parameters ?? []);
  const [partsMetrics, setPartsMetrics] = useState<CadPartMetrics[]>([]);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const [visualCheckSummary, setVisualCheckSummary] = useState<{
    matchesSpec: boolean;
    findings: string[];
  } | null>(null);
  const [chatHistory, setChatHistory] = useState<CadChatTurn[]>(initialCadSession?.chatHistory ?? []);
  const [chatInput, setChatInput] = useState<string>('');

  const lastPlateObjectIdsRef = useRef<string[]>([]);

  useEffect(() => {
    saveCadSession({
      description,
      measurements,
      currentCode,
      parameters,
      chatHistory,
    });
  }, [description, measurements, currentCode, parameters, chatHistory]);

  const chatFormRef = useRef<HTMLFormElement | null>(null);
  const lastCompositionEndRef = useRef<number | null>(null);

  const descId = useId();
  const descHintId = useId();
  const chatInputId = useId();
  const codeRegionId = useId();
  const qualityRadioName = useId();
  const precisionRadioId = useId();
  const fastRadioId = useId();

  const handleAddFiles = (newFiles: File[]) => {
    setPhotos((prev) => {
      const remaining = Math.max(0, 3 - prev.length);
      const added = newFiles.slice(0, remaining).map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name,
      }));
      return [...prev, ...added];
    });
    setError(null);
    setGenerateViewsError(null);
    setGenerateViewsNotice(null);
  };

  const handleGenerateMissingViews = async () => {
    if (photos.length === 0 || photos.length >= 3 || generatingViews || loading) return;
    const allAdditionalAngles: MissingViewAngle[] = ['back', 'left'];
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
          const remaining = Math.max(0, 3 - prev.length);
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
          `Generate ${views.length} viste aggiuntive (${views.map((v) => v.label).join(', ')}) con ${modelUsed}!`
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
  };

  const handleMeasurementChange = (id: string, field: 'label' | 'valueMm', val: string) => {
    setMeasurements((prev) =>
      prev.map((m) => (m.id === id ? { ...m, [field]: val } : m))
    );
  };

  const handleAddMeasurement = () => {
    if (measurements.length >= 8) return;
    setMeasurements((prev) => [
      ...prev,
      { id: `m-${Date.now()}`, label: '', valueMm: '' },
    ]);
  };

  const handleRemoveMeasurement = (id: string) => {
    setMeasurements((prev) => prev.filter((m) => m.id !== id));
  };

  const compileAndShowCad = (
    code: string,
    summary: string,
    replacePreviousOnPlate: boolean
  ) => {
    const compiledParts = executeJscadToParts(code);
    const defaultSlug =
      photos[0]?.name.replace(/\.[^.]+$/, '') || 'pezzo_tecnico_cad';

    const items: GeneratedCadPlateItem[] = compiledParts.map((part, idx) => {
      const partName =
        compiledParts.length > 1
          ? part.name || `${defaultSlug}_parte_${idx + 1}`
          : part.name && part.name !== 'Modello'
          ? part.name
          : defaultSlug;
      return {
        geometry: part.geometry,
        name: partName,
        sourceLabel:
          compiledParts.length > 1
            ? `CAD Parte ${idx + 1}/${compiledParts.length} (${summary})`
            : `CAD Parametrico (${summary})`,
        autoScaledNotice: false,
      };
    });

    const createdIds = onModelsGenerated(
      items,
      replacePreviousOnPlate ? lastPlateObjectIdsRef.current : undefined
    );
    lastPlateObjectIdsRef.current = createdIds;
  };

  const getValidMeasurements = () =>
    measurements.filter(
      (m) => m.label.trim() && Number(m.valueMm.replace(',', '.')) > 0
    );

  const canGenerate = photos.length > 0 || description.trim().length > 0;

  const handleInitialGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGenerate || loading || visualChecking) {
      if (!canGenerate) {
        setError('Inserisci una descrizione tecnica con le quote oppure carica almeno una foto/disegno.');
      }
      return;
    }

    setLoading(true);
    setError(null);
    setVisualCheckSummary(null);

    try {
      const validMeasures = getValidMeasurements();

      const res = await generateOrRefineCadApi({
        files: photos.map((p) => p.file),
        description,
        measurements: validMeasures,
        history: [],
        qualityMode,
      });

      compileAndShowCad(res.code, res.summaryDimensions, true);
      setCurrentCode(res.code);
      setEditableCode(res.code);
      setParameters(res.parameters || []);
      setPartsMetrics(res.partsMetrics || []);
      setValidationWarnings(res.validationWarnings || []);
      setLastModelUsed(res.modelUsed || null);
      setChatHistory([
        {
          id: `turn-${Date.now()}`,
          role: 'assistant',
          message: res.explanation,
          summaryDimensions: res.summaryDimensions,
          code: res.code,
          timestamp: Date.now(),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nella generazione CAD.');
    } finally {
      setLoading(false);
    }
  };

  const submitRefinement = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || !currentCode || loading || visualChecking) return;

    const userTurn: CadChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      message: trimmed,
      timestamp: Date.now(),
    };

    setChatHistory((prev) => [...prev, userTurn]);
    setChatInput('');
    setLoading(true);
    setError(null);
    setVisualCheckSummary(null);

    try {
      const validMeasures = getValidMeasurements();

      const res = await generateOrRefineCadApi({
        files: photos.map((p) => p.file),
        description,
        measurements: validMeasures,
        history: [...chatHistory, userTurn].map((t) => ({
          role: t.role,
          message: t.message,
        })),
        currentCode,
        refinementPrompt: trimmed,
        qualityMode,
      });

      compileAndShowCad(res.code, res.summaryDimensions, true);
      setCurrentCode(res.code);
      setEditableCode(res.code);
      setParameters(res.parameters || []);
      setPartsMetrics(res.partsMetrics || []);
      setValidationWarnings(res.validationWarnings || []);
      setLastModelUsed(res.modelUsed || null);

      setChatHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          message: res.explanation,
          summaryDimensions: res.summaryDimensions,
          code: res.code,
          timestamp: Date.now(),
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante la modifica del solido.';
      setError(msg);
      setChatHistory((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          message: `Modifica non applicata: ${msg}`,
          timestamp: Date.now(),
          isError: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleVisualCheck = async () => {
    if (!currentCode || !onCaptureSnapshot || loading || visualChecking) return;
    const snapshot = onCaptureSnapshot();
    if (!snapshot) {
      setError('Impossibile catturare lo screenshot dal Viewer 3D.');
      return;
    }

    setVisualChecking(true);
    setError(null);

    try {
      const res = await visualCheckCadApi({
        snapshotBase64: snapshot,
        files: photos.map((p) => p.file),
        description,
        measurements: getValidMeasurements(),
        currentCode,
        qualityMode,
      });

      setVisualCheckSummary({
        matchesSpec: res.matchesSpec,
        findings: res.visualFindings || [],
      });
      setLastModelUsed(res.modelUsed || lastModelUsed);
      setPartsMetrics(res.partsMetrics || partsMetrics);
      setValidationWarnings(res.validationWarnings || []);

      if (!res.matchesSpec && res.code && res.code !== currentCode) {
        compileAndShowCad(res.code, res.summaryDimensions, true);
        setCurrentCode(res.code);
        setEditableCode(res.code);
        if (res.parameters?.length) setParameters(res.parameters);
      }

      setChatHistory((prev) => [
        ...prev,
        {
          id: `vis-${Date.now()}`,
          role: 'assistant',
          message: res.matchesSpec
            ? `Verifica visiva superata: ${res.explanation}`
            : `Verifica visiva — correzione automatica applicata: ${res.explanation}`,
          summaryDimensions: res.summaryDimensions,
          code: res.code || currentCode,
          timestamp: Date.now(),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore durante la verifica visiva 3D.');
    } finally {
      setVisualChecking(false);
    }
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitRefinement(chatInput);
  };

  const handleManualRecompile = () => {
    setError(null);
    try {
      compileAndShowCad(editableCode, 'Modifica manuale codice', true);
      setCurrentCode(editableCode);
      setIsEditingCode(false);
    } catch (err) {
      setError(
        `Errore nel codice @jscad/modeling modificato: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  return (
    <div className="cad-panel-container">
      {!apiStatus?.hasGeminiKey && (
        <div className="inline-callout callout-warning" role="status">
          <AlertCircle size={15} aria-hidden="true" />
          <span>
            Configura <code>GEMINI_API_KEY</code> nel file <code>.env</code> o in &ldquo;Chiavi API&rdquo; per abilitare la generazione CAD parametrica.
          </span>
        </div>
      )}

      {/* Initial Specification + Optional Photos + Optional Extra Measurements Form */}
      <form className="panel-form" onSubmit={handleInitialGenerate} aria-label="Configurazione Pezzo Tecnico CAD">
        <div className="panel-block">
          <label htmlFor={descId} className="field-label">
            1. Specifica tecnica e dimensioni (anche multi-parte)
          </label>
          <span id={descHintId} className="field-hint">
            Descrivi forma, quote esatte in mm, scanalature/fori ed eventuali parti separate (es. Base + Coperchio). Genera una sola variante per volta.
          </span>
          <textarea
            id={descId}
            name="description"
            className="cad-description-textarea"
            aria-describedby={descHintId}
            rows={5}
            placeholder="Es. Base 300 × 288 × 22 mm con 12 scanalature semicircolari R=12 mm e due sponde laterali alte 34 mm; Coperchio separato 150 × 286 × 22 mm con 12 scanalature speculari e 2 maniglie superiori..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <PhotoDropzone
          photos={photos}
          maxPhotos={3}
          label="2. Disegno tecnico o foto di riferimento (opzionale, 0–3)"
          hint="Opzionale se le quote sono già nel testo. Carica solo immagini coerenti con la specifica (es. la tavola tecnica quotata)."
          showViewRoles={photos.length > 1}
          onAddFiles={handleAddFiles}
          onRemovePhoto={handleRemovePhoto}
          onGenerateMissingViews={handleGenerateMissingViews}
          generatingViews={generatingViews}
          generateViewsDisabled={!apiStatus?.hasGeminiKey || loading}
          generateViewsLabel={
            photos.length === 1
              ? 'Genera Retro e Profilo Laterale con Gemini'
              : 'Genera l’ultima angolazione mancante con Gemini'
          }
          generateViewsError={generateViewsError}
          generateViewsNotice={generateViewsNotice}
        />

        <fieldset className="panel-block measurements-fieldset">
          <legend className="field-label">3. Quote chiave aggiuntive (opzionali, mm)</legend>
          <div className="block-header-row">
            <span className="field-hint">
              Lascia vuoto se tutte le misure sono già nel testo sopra: evita conflitti con quote finte!
            </span>
            {measurements.length < 8 && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={handleAddMeasurement}
              >
                <Plus size={13} aria-hidden="true" />
                <span>Aggiungi quota</span>
              </button>
            )}
          </div>

          {measurements.length > 0 && (
            <div className="measurements-list">
              {measurements.map((m, index) => (
                <div key={m.id} className="measurement-row">
                  <input
                    type="text"
                    name={`measure_label_${index}`}
                    aria-label={`Nome quota ${index + 1}`}
                    placeholder="Es. Lunghezza totale"
                    value={m.label}
                    onChange={(e) => handleMeasurementChange(m.id, 'label', e.target.value)}
                  />
                  <div className="input-with-unit">
                    <input
                      type="number"
                      name={`measure_val_${index}`}
                      inputMode="decimal"
                      step="0.1"
                      min="0.1"
                      max="2000"
                      aria-label={`Valore in mm per ${m.label || `quota ${index + 1}`}`}
                      placeholder="mm"
                      value={m.valueMm}
                      onChange={(e) => handleMeasurementChange(m.id, 'valueMm', e.target.value)}
                    />
                    <span className="unit-suffix">mm</span>
                  </div>
                  <button
                    type="button"
                    className="btn-icon-subtle"
                    aria-label={`Rimuovi quota ${m.label || index + 1}`}
                    onClick={() => handleRemoveMeasurement(m.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="panel-block cad-quality-fieldset">
          <legend className="field-label">4. Motore di generazione CAD</legend>
          <div className="cad-quality-options">
            <label htmlFor={precisionRadioId} className={`cad-quality-option ${qualityMode === 'precision' ? 'selected' : ''}`}>
              <input
                id={precisionRadioId}
                type="radio"
                name={qualityRadioName}
                value="precision"
                checked={qualityMode === 'precision'}
                onChange={() => setQualityMode('precision')}
              />
              <div>
                <strong>Alta precisione ({apiStatus?.geminiCadModel || 'gemini-3-flash-preview'})</strong>
                <span>Ragionamento geometrico esteso per scanalature, assiemi multi-parte e tolleranze.</span>
              </div>
            </label>
            <label htmlFor={fastRadioId} className={`cad-quality-option ${qualityMode === 'fast' ? 'selected' : ''}`}>
              <input
                id={fastRadioId}
                type="radio"
                name={qualityRadioName}
                value="fast"
                checked={qualityMode === 'fast'}
                onChange={() => setQualityMode('fast')}
              />
              <div>
                <strong>Veloce ({apiStatus?.geminiModel || 'Gemini 2.5 Flash'} + Thinking)</strong>
                <span>Più rapido per staffe semplici e iterazioni leggere.</span>
              </div>
            </label>
          </div>
        </fieldset>

        <button
          type="submit"
          className="btn-primary btn-generate-full"
          disabled={loading || visualChecking || !canGenerate}
        >
          <Hammer size={16} aria-hidden="true" />
          <span>
            {loading && !currentCode
              ? 'Progettazione CAD, validazione e compilazione...'
              : currentCode
              ? 'Rigenera da zero dalla specifica'
              : 'Genera Solido CAD in Scala Reale'}
          </span>
        </button>
      </form>

      {error && (
        <div className="inline-callout callout-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Real Measured Geometry Summary & Validation Warnings */}
      {partsMetrics.length > 0 && (
        <div className="panel-block cad-metrics-card" role="status" aria-live="polite">
          <div className="block-header-row">
            <span className="field-label">
              Misure reali verificate ({partsMetrics.length}{' '}
              {partsMetrics.length === 1 ? 'parte' : 'parti separate'})
            </span>
            {lastModelUsed && <span className="mono-val">{lastModelUsed}</span>}
          </div>
          <div className="cad-parts-metrics-list">
            {partsMetrics.map((p, idx) => (
              <div key={`${p.name}-${idx}`} className="cad-part-metric-row">
                <strong>{p.name}</strong>
                <span className="mono-val">
                  {p.widthMm} × {p.depthMm} × {p.heightMm} mm
                </span>
                <span className="cad-part-metric-sub">
                  {p.triangles.toLocaleString('it-IT')} tri · {p.volumeCm3} cm³
                </span>
              </div>
            ))}
          </div>

          {validationWarnings.length > 0 && (
            <div className="inline-callout callout-warning">
              <AlertTriangle size={15} aria-hidden="true" />
              <div>
                {validationWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            </div>
          )}

          {onCaptureSnapshot && currentCode && (
            <button
              type="button"
              className="btn-secondary btn-visual-check"
              disabled={loading || visualChecking}
              onClick={handleVisualCheck}
            >
              <Eye size={15} aria-hidden="true" />
              <span>
                {visualChecking
                  ? 'Ispezione visiva 3D con Gemini in corso...'
                  : 'Verifica visiva 3D e auto-correggi con Gemini'}
              </span>
            </button>
          )}

          {visualCheckSummary && (
            <div
              className={`inline-callout ${
                visualCheckSummary.matchesSpec ? 'callout-success' : 'callout-warning'
              }`}
            >
              {visualCheckSummary.matchesSpec ? (
                <CheckCircle2 size={15} aria-hidden="true" />
              ) : (
                <AlertTriangle size={15} aria-hidden="true" />
              )}
              <div>
                <strong>
                  {visualCheckSummary.matchesSpec
                    ? 'Verifica visiva OK'
                    : 'Difetti rilevati e corretti automaticamente'}
                </strong>
                {visualCheckSummary.findings.length > 0 && (
                  <ul className="visual-findings-list">
                    {visualCheckSummary.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Iterative Refinement Mini-Chat & Collapsible JSCAD Code View */}
      {currentCode && (
        <div className="cad-refinement-section">
          {parameters.length > 0 && (
            <div className="param-chips-wrap" aria-label="Parametri estratti dal modello">
              {parameters.map((p, i) => (
                <span key={i} className="param-chip">
                  {p.label}: <strong>{p.valueMm} mm</strong>
                </span>
              ))}
            </div>
          )}

          {/* Mini-chat iterativa */}
          <div className="cad-chat-card">
            <div className="block-header-row">
              <h3 className="sub-heading">Rifinitura iterativa del pezzo</h3>
              {(loading || visualChecking) && (
                <span className="badge-working">Aggiornamento CSG...</span>
              )}
            </div>

            <div className="chat-messages-list" role="log" aria-live="polite">
              {chatHistory.map((turn) => (
                <div
                  key={turn.id}
                  className={`chat-bubble chat-${turn.role} ${turn.isError ? 'chat-error' : ''}`}
                >
                  <div className="chat-role-label">
                    {turn.role === 'user' ? 'Richiesta modifica' : 'Ingegnere CAD'}
                    {turn.summaryDimensions && (
                      <span className="chat-dim-tag">{turn.summaryDimensions}</span>
                    )}
                  </div>
                  <p>{turn.message}</p>
                  {turn.code && turn.code !== currentCode && (
                    <button
                      type="button"
                      className="btn-restore-version"
                      onClick={() => {
                        try {
                          compileAndShowCad(
                            turn.code!,
                            turn.summaryDimensions || 'Versione ripristinata',
                            true
                          );
                          setCurrentCode(turn.code!);
                          setEditableCode(turn.code!);
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      <RotateCcw size={12} aria-hidden="true" /> Ripristina questa versione
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="quick-chips-row">
              {QUICK_REFINEMENTS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip-btn"
                  disabled={loading || visualChecking}
                  onClick={() => submitRefinement(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>

            <form ref={chatFormRef} className="chat-input-form" onSubmit={handleChatSubmit}>
              <label htmlFor={chatInputId} className="visually-hidden">
                Istruzione per modificare il pezzo CAD
              </label>
              <textarea
                id={chatInputId}
                name="refinementPrompt"
                rows={2}
                placeholder='Es. "Allarga il foro centrale di 2 mm" oppure "Aumenta il gioco laterale del coperchio a 1.5 mm" (Invio per inviare)'
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onCompositionEnd={(e) => {
                  lastCompositionEndRef.current = e.timeStamp;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    // IME-safe Enter-to-submit check (including Safari composition ordering guard)
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return;
                    }
                    if (
                      lastCompositionEndRef.current !== null &&
                      Math.abs(e.timeStamp - lastCompositionEndRef.current) < 50
                    ) {
                      return;
                    }
                    chatFormRef.current?.requestSubmit();
                  }
                }}
                disabled={loading || visualChecking}
              />
              <button
                type="submit"
                className="btn-primary btn-send-chat"
                disabled={loading || visualChecking || !chatInput.trim()}
                aria-label="Applica modifica CAD"
              >
                <Send size={15} aria-hidden="true" />
                <span>Applica</span>
              </button>
            </form>
          </div>

          {/* Collapsible @jscad/modeling Code View */}
          <details className="tech-details code-details">
            <summary>
              <Code2 size={15} aria-hidden="true" />
              <span>Codice geometrico generato (@jscad/modeling)</span>
            </summary>
            <div className="details-body">
              <div className="code-actions-bar">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setIsEditingCode((v) => !v)}
                >
                  {isEditingCode ? 'Annulla modifica manuale' : 'Modifica quote nel codice'}
                </button>
                {isEditingCode && (
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={handleManualRecompile}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>Riesegui nel Viewer 3D</span>
                  </button>
                )}
              </div>

              {isEditingCode ? (
                <textarea
                  className="code-editor-textarea"
                  rows={14}
                  value={editableCode}
                  onChange={(e) => setEditableCode(e.target.value)}
                  spellCheck={false}
                  aria-label="Editor codice JavaScript @jscad/modeling"
                />
              ) : (
                <pre
                  id={codeRegionId}
                  role="region"
                  aria-label="Codice sorgente @jscad/modeling"
                  tabIndex={0}
                  className="code-pre"
                >
                  <code>{currentCode}</code>
                </pre>
              )}
            </div>
          </details>
        </div>
      )}
    </div>
  );
};
