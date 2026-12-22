import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  HelpCircle,
  ImagePlus,
  Loader2,
  Plus,
  Send,
  Square,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import type { LiveToolStep, ProjectListItem, ProjectRecord } from '../types';

interface AttachedFile {
  id: string;
  file: File;
  previewUrl: string;
}

interface AgentChatPaneProps {
  project: ProjectRecord | null;
  projectList: ProjectListItem[];
  running: boolean;
  liveStatus: string;
  liveSteps: LiveToolStep[];
  liveThought: string;
  error: string | null;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onDeleteProject: (id: string) => void;
  onSendMessage: (message: string, files: File[]) => void;
  onAbortRun: () => void;
  onOpenRenderLightbox: (url: string) => void;
}

const EXAMPLE_PROMPTS = [
  'Tagliapalle dango cutter Ø24 mm (2 parti): Base 300×288×22 mm con 12 scanalature semicircolari R=12 mm e sponde laterali 20×34 mm; Coperchio 150×286×22 mm con 12 scanalature speculari e 2 maniglie 140×20×20 mm smussate.',
  'Staffa a L rinforzata 80×50×50 mm spessore 5 mm con 2 fori passanti M5 svasati sulla base, 1 asola 20×6 mm sulla parete verticale e 2 nervature triangolari laterali.',
  'Custodia in 2 parti (scatola + coperchio a incastro con gioco 0.35 mm) interna 90×60×28 mm, pareti 3 mm, 4 colonnine con fori per inserti termici M3.',
];

export const AgentChatPane: React.FC<AgentChatPaneProps> = ({
  project,
  projectList,
  running,
  liveStatus,
  liveSteps,
  liveThought,
  error,
  onSelectProject,
  onNewProject,
  onDeleteProject,
  onSendMessage,
  onAbortRun,
  onOpenRenderLightbox,
}) => {
  const [input, setInput] = useState('');
  const [attached, setAttached] = useState<AttachedFile[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const lastCompEndRef = useRef<number | null>(null);

  const projectSelectId = useId();
  const promptInputId = useId();

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [project?.messages.length, liveSteps.length, liveThought, running]);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    setAttached((prev) => {
      const remaining = Math.max(0, 4 - prev.length);
      const next = incoming.slice(0, remaining).map((file) => ({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      return [...prev, ...next];
    });
  };

  const handleRemoveAttached = (id: string) => {
    setAttached((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  const submitCurrent = (overrideText?: string) => {
    const text = (overrideText !== undefined ? overrideText : input).trim();
    if ((!text && attached.length === 0) || running) return;
    const filesToSend = attached.map((a) => a.file);
    attached.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    setAttached([]);
    if (overrideText === undefined) setInput('');
    onSendMessage(text, filesToSend);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitCurrent();
  };

  const messages = project?.messages ?? [];

  return (
    <aside className="chat-pane" aria-label="Chat Agente CAD">
      {/* Project bar */}
      <div className="pane-top-bar">
        <label htmlFor={projectSelectId} className="visually-hidden">
          Seleziona progetto salvato
        </label>
        <select
          id={projectSelectId}
          className="project-select"
          value={project?.id || ''}
          onChange={(e) => {
            if (e.target.value) onSelectProject(e.target.value);
          }}
        >
          <option value="">
            {project ? project.title : 'Nuovo progetto CAD...'}
          </option>
          {projectList.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} (v{p.currentVersion} · {p.partCount} {p.partCount === 1 ? 'parte' : 'parti'})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={onNewProject}
          disabled={running}
          title="Inizia un nuovo progetto CAD"
        >
          <Plus size={14} aria-hidden="true" />
          <span>Nuovo</span>
        </button>
        {project && (
          <button
            type="button"
            className="btn-icon-subtle"
            onClick={() => onDeleteProject(project.id)}
            disabled={running}
            aria-label="Elimina progetto corrente"
            title="Elimina progetto corrente"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Chat & Tool Timeline Feed */}
      <div className="chat-feed" role="log" aria-live="polite">
        {messages.length === 0 && !running && (
          <div className="chat-empty-state">
            <Bot size={28} className="empty-bot-icon" aria-hidden="true" />
            <h2>Agente CAD B-Rep (build123d)</h2>
            <p>
              Descrivi il pezzo o l’assieme in millimetri (e allega disegni/foto se utili). L’agente progetta in
              <strong> OpenCASCADE (.STL + .STEP)</strong>, misura le tolleranze, genera 4 viste ortografiche/sezioni e si
              auto-corregge prima di consegnare.
            </p>
            <div className="example-prompts">
              <span className="example-label">Prova un esempio:</span>
              {EXAMPLE_PROMPTS.map((ex, i) => (
                <button
                  key={i}
                  type="button"
                  className="example-chip"
                  onClick={() => setInput(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((turn) => (
          <div key={turn.id} className={`msg-card msg-${turn.role}`}>
            <div className="msg-header">
              {turn.role === 'user' ? (
                <User size={13} aria-hidden="true" />
              ) : (
                <Bot size={13} aria-hidden="true" />
              )}
              <span>{turn.role === 'user' ? 'Tu' : 'Agente CAD'}</span>
              {turn.version && <span className="version-pill">v{turn.version}</span>}
            </div>

            {turn.imageNames && turn.imageNames.length > 0 && (
              <div className="msg-attachments">
                {turn.imageNames.map((name, idx) => (
                  <span key={idx} className="att-pill">
                    {name}
                  </span>
                ))}
              </div>
            )}

            {/* Tool Execution Trace */}
            {turn.toolTrace && turn.toolTrace.length > 0 && (
              <details className="tool-trace-details">
                <summary>
                  <Wrench size={13} aria-hidden="true" />
                  <span>{turn.toolTrace.length} operazioni tool eseguite</span>
                </summary>
                <ol className="tool-trace-list">
                  {turn.toolTrace.map((t) => (
                    <li key={t.id} className={`trace-row ${t.ok ? 'trace-ok' : 'trace-err'}`}>
                      <div className="trace-main">
                        {t.ok ? (
                          <CheckCircle2 size={13} aria-hidden="true" />
                        ) : (
                          <AlertCircle size={13} aria-hidden="true" />
                        )}
                        <span className="trace-tool">{t.tool}</span>
                        <span className="trace-ms">{(t.durationMs / 1000).toFixed(1)}s</span>
                      </div>
                      <p className="trace-summary">{t.summary}</p>
                      {t.renderUrl && (
                        <button
                          type="button"
                          className="trace-thumb-btn"
                          onClick={() => onOpenRenderLightbox(t.renderUrl!)}
                        >
                          <img src={t.renderUrl} alt="Scheda ispezione 4 viste" />
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            )}

            {/* Clarification interactive card */}
            {turn.clarification ? (
              <div className="clarification-box">
                <div className="clarif-title">
                  <HelpCircle size={15} aria-hidden="true" />
                  <strong>Chiarimento richiesto prima di modellare</strong>
                </div>
                {turn.clarification.reason && (
                  <p className="clarif-reason">{turn.clarification.reason}</p>
                )}
                <p className="clarif-question">{turn.clarification.question}</p>
                {turn.clarification.options && turn.clarification.options.length > 0 && (
                  <div className="clarif-options">
                    {turn.clarification.options.map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="btn-secondary btn-sm clarif-opt-btn"
                        disabled={running}
                        onClick={() => submitCurrent(opt)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="msg-body">{turn.text}</p>
            )}

            {turn.renderUrl && (
              <button
                type="button"
                className="msg-render-preview"
                onClick={() => onOpenRenderLightbox(turn.renderUrl!)}
                title="Ingrandisci la scheda di ispezione a 4 viste"
              >
                <img src={turn.renderUrl} alt="Scheda di ispezione 4 viste del modello" />
                <span>Apri scheda 4 viste (Iso · Pianta · Sezione XZ · Laterale)</span>
              </button>
            )}
          </div>
        ))}

        {/* Live Running Agent Timeline */}
        {running && (
          <div className="msg-card msg-assistant live-run-card" role="status">
            <div className="msg-header">
              <Loader2 size={13} className="spin" aria-hidden="true" />
              <span>Agente al lavoro...</span>
            </div>
            <p className="live-status-text">{liveStatus}</p>

            {liveSteps.length > 0 && (
              <ol className="tool-trace-list live-trace-list">
                {liveSteps.map((s) => (
                  <li
                    key={s.id}
                    className={`trace-row ${
                      s.status === 'running'
                        ? 'trace-running'
                        : s.status === 'ok'
                        ? 'trace-ok'
                        : 'trace-err'
                    }`}
                  >
                    <div className="trace-main">
                      {s.status === 'running' ? (
                        <Loader2 size={13} className="spin" aria-hidden="true" />
                      ) : s.status === 'ok' ? (
                        <CheckCircle2 size={13} aria-hidden="true" />
                      ) : (
                        <AlertCircle size={13} aria-hidden="true" />
                      )}
                      <span className="trace-tool">{s.tool}</span>
                      {typeof s.durationMs === 'number' && (
                        <span className="trace-ms">{(s.durationMs / 1000).toFixed(1)}s</span>
                      )}
                    </div>
                    <p className="trace-summary">{s.message}</p>
                    {s.renderUrl && (
                      <button
                        type="button"
                        className="trace-thumb-btn"
                        onClick={() => onOpenRenderLightbox(s.renderUrl!)}
                      >
                        <img src={s.renderUrl} alt="Anteprima scheda 4 viste" />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            )}

            {liveThought && <p className="live-thought">{liveThought}</p>}
          </div>
        )}

        {error && (
          <div className="inline-callout callout-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div ref={feedEndRef} />
      </div>

      {/* Composer */}
      <form ref={formRef} className="chat-composer" onSubmit={handleFormSubmit}>
        {attached.length > 0 && (
          <div className="composer-thumbs">
            {attached.map((a) => (
              <div key={a.id} className="composer-thumb">
                <img src={a.previewUrl} alt={a.file.name} />
                <button
                  type="button"
                  className="btn-remove-thumb"
                  aria-label={`Rimuovi ${a.file.name}`}
                  onClick={() => handleRemoveAttached(a.id)}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        <label htmlFor={promptInputId} className="visually-hidden">
          Specifica CAD o richiesta di modifica
        </label>
        <textarea
          id={promptInputId}
          name="message"
          className="composer-textarea"
          rows={3}
          placeholder={
            project && project.currentVersion > 0
              ? 'Chiedi una modifica (es. "Aumenta il gioco laterale a 1.5 mm", "Dividi la base in 2 pezzi a coda di rondine") — Invio per inviare'
              : 'Descrivi il pezzo o l’assieme in millimetri (o allega disegni/foto) — Invio per avviare l’agente'
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onCompositionEnd={(e) => {
            lastCompEndRef.current = e.timeStamp;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (lastCompEndRef.current !== null && Math.abs(e.timeStamp - lastCompEndRef.current) < 50) {
                return;
              }
              formRef.current?.requestSubmit();
            }
          }}
          disabled={running}
        />

        <div className="composer-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="visually-hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={running || attached.length >= 4}
          >
            <ImagePlus size={14} aria-hidden="true" />
            <span>Allega disegno/foto ({attached.length}/4)</span>
          </button>

          {running ? (
            <button type="button" className="btn-danger btn-sm" onClick={onAbortRun}>
              <Square size={13} aria-hidden="true" />
              <span>Ferma</span>
            </button>
          ) : (
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={!input.trim() && attached.length === 0}
            >
              <Send size={14} aria-hidden="true" />
              <span>Avvia Agente</span>
            </button>
          )}
        </div>
      </form>
    </aside>
  );
};
