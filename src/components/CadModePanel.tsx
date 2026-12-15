import React, { useEffect, useId, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertCircle,
  Code2,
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
  UploadedPhoto,
} from '../types';
import { PhotoDropzone } from './PhotoDropzone';
import {
  generateMissingViewsApi,
  generateOrRefineCadApi,
  type MissingViewAngle,
} from '../lib/apiClient';
import { executeJscadToGeometry } from '../lib/jscadRunner';
import { loadCadSession, saveCadSession } from '../lib/storage';

const QUICK_REFINEMENTS = [
  'Allarga tutti i fori di +1 mm',
  'Aumenta lo spessore delle pareti di 1.5 mm',
  'Aggiungi raccordi/smussi sui bordi esterni',
  'Aggiungi una nervatura triangolare di rinforzo',
];

interface CadModePanelProps {
  apiStatus: ApiConfigStatus | null;
  onModelGenerated: (
    geometry: THREE.BufferGeometry,
    name: string,
    sourceLabel: string,
    autoScaledNotice: boolean
  ) => void;
}

export const CadModePanel: React.FC<CadModePanelProps> = ({
  apiStatus,
  onModelGenerated,
}) => {
  const [initialCadSession] = useState(() => loadCadSession());
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [description, setDescription] = useState<string>(initialCadSession?.description ?? '');
  const [measurements, setMeasurements] = useState<CadMeasurement[]>(
    initialCadSession?.measurements && initialCadSession.measurements.length > 0
      ? initialCadSession.measurements
      : [
          { id: 'm1', label: 'Lunghezza totale', valueMm: '60' },
          { id: 'm2', label: 'Larghezza', valueMm: '35' },
          { id: 'm3', label: 'Spessore parete', valueMm: '4' },
        ]
  );

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatingViews, setGeneratingViews] = useState(false);
  const [generateViewsError, setGenerateViewsError] = useState<string | null>(null);
  const [generateViewsNotice, setGenerateViewsNotice] = useState<string | null>(null);

  const [currentCode, setCurrentCode] = useState<string>(initialCadSession?.currentCode ?? '');
  const [editableCode, setEditableCode] = useState<string>(initialCadSession?.currentCode ?? '');
  const [isEditingCode, setIsEditingCode] = useState<boolean>(false);
  const [parameters, setParameters] = useState<CadParameter[]>(initialCadSession?.parameters ?? []);
  const [chatHistory, setChatHistory] = useState<CadChatTurn[]>(initialCadSession?.chatHistory ?? []);
  const [chatInput, setChatInput] = useState<string>('');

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
  const chatInputId = useId();
  const codeRegionId = useId();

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
    if (measurements.length >= 6) return;
    setMeasurements((prev) => [
      ...prev,
      { id: `m-${Date.now()}`, label: 'Diametro foro', valueMm: '5' },
    ]);
  };

  const handleRemoveMeasurement = (id: string) => {
    if (measurements.length <= 1) return;
    setMeasurements((prev) => prev.filter((m) => m.id !== id));
  };

  const compileAndShowCad = (code: string, summary: string) => {
    const geom = executeJscadToGeometry(code);
    const baseName = photos[0]?.name.replace(/\.[^.]+$/, '') || 'pezzo_tecnico_cad';
    onModelGenerated(geom, baseName, `CAD Parametrico (${summary})`, false);
  };

  const handleInitialGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photos.length === 0 || loading) return;

    setLoading(true);
    setError(null);

    try {
      const validMeasures = measurements.filter(
        (m) => m.label.trim() && Number(m.valueMm.replace(',', '.')) > 0
      );

      const res = await generateOrRefineCadApi({
        files: photos.map((p) => p.file),
        description,
        measurements: validMeasures,
        history: [],
      });

      compileAndShowCad(res.code, res.summaryDimensions);
      setCurrentCode(res.code);
      setEditableCode(res.code);
      setParameters(res.parameters || []);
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
    if (!trimmed || !currentCode || loading) return;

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

    try {
      const validMeasures = measurements.filter(
        (m) => m.label.trim() && Number(m.valueMm.replace(',', '.')) > 0
      );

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
      });

      compileAndShowCad(res.code, res.summaryDimensions);
      setCurrentCode(res.code);
      setEditableCode(res.code);
      setParameters(res.parameters || []);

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

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitRefinement(chatInput);
  };

  const handleManualRecompile = () => {
    setError(null);
    try {
      compileAndShowCad(editableCode, 'Modifica manuale codice');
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
            Configura <code>GEMINI_API_KEY</code> nel file <code>.env</code> per abilitare la generazione CAD parametrica da foto.
          </span>
        </div>
      )}

      {/* Initial Photo + Real Measurements Form */}
      <form className="panel-form" onSubmit={handleInitialGenerate} aria-label="Configurazione Pezzo Tecnico CAD">
        <PhotoDropzone
          photos={photos}
          maxPhotos={3}
          label="1. Foto del pezzo tecnico (1–3 viste)"
          hint="Carica da 1 a 3 foto di una staffa, supporto, boccola, adattatore o gancio da ricostruire."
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

        <div className="panel-block">
          <label htmlFor={descId} className="field-label">
            2. Descrizione funzionale del pezzo
          </label>
          <span className="field-hint">
            Indica forma, funzione, presenza di fori passanti/svasati, fessure o raccordi.
          </span>
          <textarea
            id={descId}
            rows={2}
            placeholder="Es. Staffa a L con base 60x35 mm, spessore 4 mm, 2 fori passanti M5 sulla base e asola centrale sul lato verticale..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <fieldset className="panel-block measurements-fieldset">
          <div className="block-header-row">
            <legend className="field-label">3. Quote reali di riferimento (mm)</legend>
            {measurements.length < 6 && (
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
          <span className="field-hint">
            Inserisci 1–3 misure chiave rilevate col calibro o righello: il solido verrà costruito in scala reale 1:1.
          </span>

          <div className="measurements-list">
            {measurements.map((m, index) => (
              <div key={m.id} className="measurement-row">
                <input
                  type="text"
                  aria-label={`Nome quota ${index + 1}`}
                  placeholder="Es. Interasse fori"
                  value={m.label}
                  onChange={(e) => handleMeasurementChange(m.id, 'label', e.target.value)}
                  required
                />
                <div className="input-with-unit">
                  <input
                    type="number"
                    step="0.1"
                    min="0.2"
                    max="2000"
                    aria-label={`Valore in mm per ${m.label || `quota ${index + 1}`}`}
                    value={m.valueMm}
                    onChange={(e) => handleMeasurementChange(m.id, 'valueMm', e.target.value)}
                    required
                  />
                  <span className="unit-suffix">mm</span>
                </div>
                {measurements.length > 1 && (
                  <button
                    type="button"
                    className="btn-icon-subtle"
                    aria-label={`Rimuovi quota ${m.label}`}
                    onClick={() => handleRemoveMeasurement(m.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </fieldset>

        <button
          type="submit"
          className="btn-primary btn-generate-full"
          disabled={photos.length === 0 || loading}
        >
          <Hammer size={16} aria-hidden="true" />
          <span>
            {loading && !currentCode
              ? 'Analisi quote e generazione solido CSG...'
              : currentCode
              ? 'Rigenera da zero dalle foto'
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
              {loading && <span className="badge-working">Aggiornamento CSG...</span>}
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
                          compileAndShowCad(turn.code!, turn.summaryDimensions || 'Versione ripristinata');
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
                  disabled={loading}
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
                rows={2}
                placeholder='Es. "Allarga il foro centrale di 2 mm" oppure "Aumenta lo spessore a 5 mm" (Invio per inviare)'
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
                disabled={loading}
              />
              <button
                type="submit"
                className="btn-primary btn-send-chat"
                disabled={loading || !chatInput.trim()}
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
