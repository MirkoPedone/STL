import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronDown,
  Copy,
  Eraser,
  HelpCircle,
  ImagePlus,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { LiveToolStep, ProjectListItem, ProjectRecord } from '../types';
import {
  loadActiveDraft,
  loadPromptHistory,
  recordPromptHistoryEntry,
  saveActiveDraft,
  stepPromptHistory,
  type PromptHistoryEntry,
} from '../lib/promptHistory';
import { AgentStepper } from './AgentStepper';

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

/**
 * Lightweight inline formatting for assistant summaries (bold **...**, inline `code`, bullet lines).
 */
function renderInlineFormatted(line: string): React.ReactNode[] {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code key={i} className="inline-code-span">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function FormattedMessageText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="msg-body-rich">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return <div key={idx} className="msg-line-gap" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} className="msg-h4">
              {renderInlineFormatted(trimmed.slice(4))}
            </h4>
          );
        }
        if (/^[-*•]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="msg-bullet-line">
              <span className="msg-bullet-dot" aria-hidden="true">
                •
              </span>
              <span>{renderInlineFormatted(trimmed.replace(/^[-*•]\s+/, ''))}</span>
            </div>
          );
        }
        return (
          <p key={idx} className="msg-p">
            {renderInlineFormatted(rawLine)}
          </p>
        );
      })}
    </div>
  );
}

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
  const [input, setInput] = useState<string>(() => loadActiveDraft());
  const [historyEntries, setHistoryEntries] = useState<PromptHistoryEntry[]>(() =>
    loadPromptHistory()
  );
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const stashedDraftRef = useRef<string>('');
  const inputLatestRef = useRef<string>(input);
  inputLatestRef.current = input;

  const [attached, setAttached] = useState<AttachedFile[]>([]);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const lastCompEndRef = useRef<number | null>(null);

  const projectSelectId = useId();
  const promptInputId = useId();

  // Persist current unsent draft as user types
  useEffect(() => {
    saveActiveDraft(input);
  }, [input]);

  // Save any non-empty unsent text into the Up/Down draft history before tab close/reload
  useEffect(() => {
    const onBeforeUnload = () => {
      const txt = inputLatestRef.current.trim();
      if (txt.length >= 3) {
        recordPromptHistoryEntry(loadPromptHistory(), txt, 'draft');
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Auto-scroll feed unless user intentionally scrolled up
  useEffect(() => {
    if (!showScrollBottom) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [project?.messages.length, liveSteps.length, liveThought, running, showScrollBottom]);

  const stashCurrentUnsentAsDraft = (textToSave: string) => {
    const trimmed = textToSave.trim();
    if (trimmed.length >= 3) {
      setHistoryEntries((prev) => recordPromptHistoryEntry(prev, trimmed, 'draft'));
    }
  };

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 90);
  };

  const addImageFiles = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (imgs.length === 0) return;
    setAttached((prev) => {
      const remaining = Math.max(0, 4 - prev.length);
      const next = imgs.slice(0, remaining).map((file) => ({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      return [...prev, ...next];
    });
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    addImageFiles(Array.from(fileList));
  };

  const handleRemoveAttached = (id: string) => {
    setAttached((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  const handleNavigateHistory = (direction: 'up' | 'down') => {
    // If leaving a freshly typed unsent draft for the first time, also record it into history
    // so it survives future edits and page reloads!
    let workingEntries = historyEntries;
    if (direction === 'up' && historyCursor === -1 && input.trim().length >= 3) {
      const alreadyLast =
        workingEntries.length > 0 &&
        workingEntries[workingEntries.length - 1].text.trim() === input.trim();
      if (!alreadyLast) {
        // Keep live draft stashed for Down-arrow restoration AND save it as a draft entry behind the step
        stashedDraftRef.current = input;
      }
    }

    const res = stepPromptHistory({
      entries: workingEntries,
      cursor: historyCursor,
      currentText: input,
      stashedDraft: stashedDraftRef.current,
      direction,
    });

    if (!res.changed) return;
    stashedDraftRef.current = res.stashedDraft;
    setHistoryCursor(res.cursor);
    setInput(res.text);

    // Smart caret placement so repeated Up/Down presses work effortlessly on multiline prompts:
    // Up -> caret at 0 (first line); Down -> caret at end (last line)
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      const pos = direction === 'up' ? 0 : res.text.length;
      ta.setSelectionRange(pos, pos);
    });
  };

  const handleClearInput = () => {
    if (input.trim().length >= 3) {
      stashCurrentUnsentAsDraft(input);
    }
    setInput('');
    setHistoryCursor(-1);
    stashedDraftRef.current = '';
    textareaRef.current?.focus();
  };

  const handleSelectExample = (ex: string) => {
    if (input.trim().length >= 3 && input.trim() !== ex.trim()) {
      stashCurrentUnsentAsDraft(input);
    }
    setInput(ex);
    setHistoryCursor(-1);
    textareaRef.current?.focus();
  };

  const handleSwitchProject = (id: string) => {
    if (input.trim().length >= 3) {
      stashCurrentUnsentAsDraft(input);
    }
    onSelectProject(id);
  };

  const handleStartNewProject = () => {
    if (input.trim().length >= 3) {
      stashCurrentUnsentAsDraft(input);
    }
    onNewProject();
  };

  const submitCurrent = (overrideText?: string) => {
    const text = (overrideText !== undefined ? overrideText : input).trim();
    if ((!text && attached.length === 0) || running) return;

    if (text) {
      setHistoryEntries((prev) => recordPromptHistoryEntry(prev, text, 'sent'));
    }

    // If user had a different unsent stashed draft before browsing history and submitting an older item, keep the stashed draft too!
    if (
      overrideText === undefined &&
      historyCursor !== -1 &&
      stashedDraftRef.current.trim().length >= 3 &&
      stashedDraftRef.current.trim() !== text
    ) {
      const leftover = stashedDraftRef.current.trim();
      setHistoryEntries((prev) => recordPromptHistoryEntry(prev, leftover, 'draft'));
    }

    const filesToSend = attached.map((a) => a.file);
    attached.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    setAttached([]);
    if (overrideText === undefined) {
      setInput('');
      saveActiveDraft('');
      setHistoryCursor(-1);
      stashedDraftRef.current = '';
    }
    setShowScrollBottom(false);
    onSendMessage(text, filesToSend);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitCurrent();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;

    // 1. IME-safe Enter to send (Shift+Enter inserts newline)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (
        lastCompEndRef.current !== null &&
        Math.abs(e.timeStamp - lastCompEndRef.current) < 50
      ) {
        return;
      }
      formRef.current?.requestSubmit();
      return;
    }

    // 2. Escape restores live unsent draft when browsing history
    if (e.key === 'Escape' && historyCursor !== -1) {
      e.preventDefault();
      setInput(stashedDraftRef.current);
      setHistoryCursor(-1);
      return;
    }

    // 3. ArrowUp: recall previous sent prompt or unsent draft
    if (e.key === 'ArrowUp' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      const selStart = ta.selectionStart ?? 0;
      const selEnd = ta.selectionEnd ?? 0;
      const onFirstLine = selStart === selEnd && !ta.value.slice(0, selStart).includes('\n');
      if (e.altKey || ta.value.length === 0 || onFirstLine) {
        if (historyEntries.length > 0 && (historyCursor === -1 || historyCursor > 0)) {
          e.preventDefault();
          handleNavigateHistory('up');
        }
      }
      return;
    }

    // 4. ArrowDown: step forward in history back toward live unsent draft
    if (e.key === 'ArrowDown' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      if (historyCursor === -1) return;
      const selStart = ta.selectionStart ?? 0;
      const selEnd = ta.selectionEnd ?? 0;
      const onLastLine = selStart === selEnd && !ta.value.slice(selEnd).includes('\n');
      if (e.altKey || onLastLine) {
        e.preventDefault();
        handleNavigateHistory('down');
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) pastedImages.push(f);
      }
    }
    if (pastedImages.length > 0) {
      addImageFiles(pastedImages);
    }
  };

  const messages = project?.messages ?? [];
  const activeHistoryEntry =
    historyCursor >= 0 && historyCursor < historyEntries.length
      ? historyEntries[historyCursor]
      : null;

  const canStepUp =
    historyEntries.length > 0 && (historyCursor === -1 || historyCursor > 0);
  const canStepDown = historyCursor !== -1;

  return (
    <aside className="chat-pane" aria-label="Chat Agente CAD">
      {/* Top Project Bar */}
      <div className="pane-top-bar">
        <label htmlFor={projectSelectId} className="visually-hidden">
          Seleziona progetto salvato
        </label>
        <select
          id={projectSelectId}
          className="project-select"
          value={project?.id || ''}
          onChange={(e) => {
            if (e.target.value) handleSwitchProject(e.target.value);
          }}
        >
          <option value="">
            {project ? project.title : 'Nuovo progetto CAD...'}
          </option>
          {projectList.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} (v{p.currentVersion} · {p.partCount}{' '}
              {p.partCount === 1 ? 'parte' : 'parti'})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={handleStartNewProject}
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

      {/* Chat & Antigravity Stepper Feed */}
      <div className="chat-feed-wrapper">
        <div
          ref={feedRef}
          className="chat-feed"
          role="log"
          aria-live="polite"
          onScroll={handleFeedScroll}
        >
          {messages.length === 0 && !running && (
            <div className="chat-empty-state">
              <Bot size={26} className="empty-bot-icon" aria-hidden="true" />
              <h2>Agente CAD B-Rep (build123d)</h2>
              <p>
                Descrivi il pezzo o l’assieme in millimetri (puoi anche incollare disegni/screenshot con{' '}
                <code>Cmd+V</code>). L’agente modella in <strong>OpenCASCADE (.STL + .STEP)</strong>, verifica le
                quote sulle 4 viste e organizza automaticamente i piatti.
              </p>
              <div className="example-prompts">
                <span className="example-label">Esempi pronti:</span>
                {EXAMPLE_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    className="example-chip"
                    onClick={() => handleSelectExample(ex)}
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
                {turn.role === 'user' && (
                  <div className="msg-quick-actions">
                    <button
                      type="button"
                      className="msg-micro-btn"
                      title="Riporta questo prompt nella chatbox per modificarlo"
                      onClick={() => {
                        if (input.trim().length >= 3 && input.trim() !== turn.text.trim()) {
                          stashCurrentUnsentAsDraft(input);
                        }
                        setInput(turn.text);
                        setHistoryCursor(-1);
                        textareaRef.current?.focus();
                      }}
                    >
                      <RotateCcw size={11} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="msg-micro-btn"
                      title="Copia testo"
                      onClick={() => {
                        navigator.clipboard?.writeText(turn.text).catch(() => {});
                        setCopiedId(turn.id);
                        setTimeout(() => setCopiedId((cur) => (cur === turn.id ? null : cur)), 1200);
                      }}
                    >
                      <Copy size={11} aria-hidden="true" />
                      {copiedId === turn.id && <span className="copied-tag">Copiato</span>}
                    </button>
                  </div>
                )}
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

              {/* Compact Antigravity-style Stepper summary inside assistant turns */}
              {turn.role === 'assistant' && turn.toolTrace && turn.toolTrace.length > 0 && (
                <AgentStepper
                  mode="completed"
                  completedTrace={turn.toolTrace}
                  hasClarification={Boolean(turn.clarification)}
                  onOpenRenderLightbox={onOpenRenderLightbox}
                />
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
              ) : turn.role === 'assistant' ? (
                <FormattedMessageText text={turn.text} />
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

          {/* Live Antigravity-Style Stepper during active run */}
          {running && (
            <AgentStepper
              mode="live"
              liveSteps={liveSteps}
              liveStatus={liveStatus}
              liveThought={liveThought}
              onOpenRenderLightbox={onOpenRenderLightbox}
            />
          )}

          {error && (
            <div className="inline-callout callout-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div ref={feedEndRef} />
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="scroll-bottom-pill"
            onClick={() => {
              setShowScrollBottom(false);
              feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
            }}
          >
            <ChevronDown size={14} aria-hidden="true" />
            <span>Torna in fondo</span>
          </button>
        )}
      </div>

      {/* Optimized Unified Composer Card */}
      <form
        ref={formRef}
        className={`chat-composer-shell ${dragOverComposer ? 'is-drag-over' : ''}`}
        onSubmit={handleFormSubmit}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragOverComposer) setDragOverComposer(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOverComposer(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverComposer(false);
          if (e.dataTransfer?.files?.length) {
            addImageFiles(Array.from(e.dataTransfer.files));
          }
        }}
      >
        <div className="composer-card">
          {/* Active history recall indicator bar */}
          {activeHistoryEntry && (
            <div className="history-banner">
              <span
                className={`history-kind-badge ${
                  activeHistoryEntry.kind === 'draft' ? 'is-draft' : 'is-sent'
                }`}
              >
                {activeHistoryEntry.kind === 'draft' ? 'Bozza non inviata' : 'Inviato'}
              </span>
              <span className="history-pos">
                {historyCursor + 1} / {historyEntries.length}
              </span>
              <button
                type="button"
                className="history-exit-btn"
                onClick={() => {
                  setInput(stashedDraftRef.current);
                  setHistoryCursor(-1);
                  textareaRef.current?.focus();
                }}
              >
                Esc per bozza attuale
              </button>
            </div>
          )}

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
            ref={textareaRef}
            id={promptInputId}
            name="message"
            className="composer-textarea-clean"
            rows={2}
            placeholder={
              project && project.currentVersion > 0
                ? 'Chiedi una modifica (↑/↓ cronologia & bozze · Cmd+V per incollare immagini)...'
                : 'Descrivi il pezzo in mm o incolla un disegno (↑/↓ recupera testi e bozze)...'
            }
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (historyCursor !== -1) {
                setHistoryCursor(-1);
              }
            }}
            onBlur={() => {
              if (input.trim().length >= 3 && historyCursor === -1) {
                stashCurrentUnsentAsDraft(input);
              }
            }}
            onCompositionEnd={(e) => {
              lastCompEndRef.current = e.timeStamp;
            }}
            onKeyDown={handleTextareaKeyDown}
            onPaste={handlePaste}
            disabled={running}
          />

          <div className="composer-toolbar">
            <div className="composer-tools-left">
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
                className="composer-icon-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={running || attached.length >= 4}
                title="Allega disegno tecnico o foto (oppure incolla con Cmd+V)"
                aria-label="Allega immagine"
              >
                <ImagePlus size={15} aria-hidden="true" />
                {attached.length > 0 && <span className="composer-badge">{attached.length}</span>}
              </button>

              <div className="history-arrows-group" role="group" aria-label="Cronologia prompt e bozze">
                <button
                  type="button"
                  className="composer-icon-btn"
                  disabled={running || !canStepUp}
                  onClick={() => handleNavigateHistory('up')}
                  title="Prompt o bozza precedente (↑ oppure Alt+↑)"
                  aria-label="Recupera testo precedente"
                >
                  <ArrowUp size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="composer-icon-btn"
                  disabled={running || !canStepDown}
                  onClick={() => handleNavigateHistory('down')}
                  title="Testo successivo / torna alla bozza attuale (↓ oppure Alt+↓)"
                  aria-label="Testo successivo"
                >
                  <ArrowDown size={14} aria-hidden="true" />
                </button>
              </div>

              {input.trim().length > 0 && !running && (
                <button
                  type="button"
                  className="composer-icon-btn"
                  onClick={handleClearInput}
                  title="Pulisci campo (salva il testo come bozza recuperabile con ↑)"
                  aria-label="Pulisci e salva come bozza"
                >
                  <Eraser size={14} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="composer-tools-right">
              <span className="composer-kbd-hint" aria-hidden="true">
                ↑↓ bozze · ↵ invia
              </span>
              {running ? (
                <button type="button" className="btn-danger btn-sm composer-submit-btn" onClick={onAbortRun}>
                  <Square size={12} aria-hidden="true" />
                  <span>Ferma</span>
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn-primary btn-sm composer-submit-btn"
                  disabled={!input.trim() && attached.length === 0}
                  aria-label="Invia richiesta all’agente CAD"
                >
                  <Send size={13} aria-hidden="true" />
                  <span>Invia</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </aside>
  );
};
