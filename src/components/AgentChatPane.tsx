import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bot,
  Box,
  Check,
  ChevronDown,
  Copy,
  Eraser,
  GitBranch,
  HelpCircle,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { LiveToolStep, ProjectListItem, ProjectRecord } from '../types';
import { CAD_SKILLS, type CadSkillDef } from '../lib/cadSkills';
import {
  loadActiveDraft,
  loadPromptHistory,
  recordPromptHistoryEntry,
  saveActiveDraft,
  stepPromptHistory,
  type PromptHistoryEntry,
} from '../lib/promptHistory';
import { AgentStepper } from './AgentStepper';
import { BrandLogo } from './BrandLogo';

interface AttachedFile {
  id: string;
  file: File;
  kind: 'image' | 'model3d';
  previewUrl?: string;
}

interface AgentChatPaneProps {
  project: ProjectRecord | null;
  projectList: ProjectListItem[];
  hydrating: boolean;
  viewedVersion: number | null;
  latestVersionNumber: number | null;
  focusComposerTick?: number;
  initialScrollTop?: number;
  running: boolean;
  liveStatus: string;
  liveSteps: LiveToolStep[];
  liveThought: string;
  error: string | null;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onRenameProject: (projectId: string, newTitle: string) => Promise<void>;
  onDeleteProject: (id: string) => void;
  onSelectVersion: (version: number) => void;
  onReturnToLatestVersion?: () => void;
  onScrollPositionChange?: (scrollTop: number) => void;
  onSendMessage: (message: string, files: File[]) => void;
  onAbortRun: () => void;
  onOpenRenderLightbox: (url: string) => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg)$/i;
const MODEL_3D_EXT_RE = /\.(3mf|stl)$/i;

function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  if (file.name && IMAGE_EXT_RE.test(file.name)) return true;
  return false;
}

function is3dRefFile(file: File): boolean {
  return Boolean(file.name && MODEL_3D_EXT_RE.test(file.name));
}

function normalizePastedImageFile(file: File, idx: number): File {
  if (file.name && IMAGE_EXT_RE.test(file.name)) return file;
  const extFromMime = (file.type || 'image/png').split('/')[1]?.split(';')[0] || 'png';
  const ext = extFromMime === 'jpeg' ? 'jpg' : extFromMime.replace(/[^a-z0-9]/gi, '') || 'png';
  return new File([file], `incollata_${Date.now()}_${idx + 1}.${ext}`, {
    type: file.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    lastModified: Date.now(),
  });
}

function extractImagesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const collected: File[] = [];
  const seen = new Set<string>();

  const pushUnique = (f: File) => {
    if (!isImageFile(f)) return;
    const key = `${f.name}:${f.size}:${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(normalizePastedImageFile(f, collected.length));
  };

  // 1. Standard clipboardData.items (screenshots, Copy Image in Chrome/Firefox/macOS)
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) pushUnique(f);
    }
  }

  // 2. Fallback clipboardData.files (Finder Cmd+C on photo files / Safari)
  for (const f of Array.from(clipboardData.files ?? [])) {
    pushUnique(f);
  }

  // 3. Fallback data:image/... inside text/html (some rich editors / web apps)
  if (collected.length === 0) {
    const html = clipboardData.getData('text/html');
    const dataUriMatch = html?.match(/src=["'](data:image\/([a-zA-Z0-9+.-]+);base64,([^"']+))["']/i);
    if (dataUriMatch) {
      try {
        const mimeSub = dataUriMatch[2].toLowerCase();
        const b64 = dataUriMatch[3];
        const binStr = atob(b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        const ext = mimeSub === 'jpeg' ? 'jpg' : mimeSub.replace(/[^a-z0-9]/g, '') || 'png';
        const blobFile = new File([bytes], `incollata_${Date.now()}.${ext}`, {
          type: `image/${mimeSub}`,
        });
        collected.push(blobFile);
      } catch {
        // ignore malformed data URI
      }
    }
  }

  return collected;
}

const EXAMPLE_PROMPTS = [
  {
    title: 'Tagliapalle Dango Cutter Ø36',
    badge: '2 parti · Assieme',
    prompt:
      'Tagliapalle per impasto (dango cutter) Ø 36 mm in 2 parti: Base 300×288×28 mm con 8 scanalature semicircolari R=18 mm (passo 36 mm, creste vive) e sponde laterali 20×40 mm; Coperchio 150×286×28 mm con 8 scanalature speculari R=18 mm e 2 maniglie 140×20×20 mm smussate.',
  },
  {
    title: 'Staffa a L rinforzata M5',
    badge: 'Meccanica · Fori',
    prompt:
      'Staffa a L rinforzata 80×50×50 mm spessore 5 mm con 2 fori passanti M5 svasati sulla base, 1 asola 20×6 mm sulla parete verticale e 2 nervature triangolari laterali.',
  },
  {
    title: 'Custodia 2 parti + inserti M3',
    badge: 'Enclosure · Gioco 0.35 mm',
    prompt:
      'Custodia in 2 parti (scatola + coperchio a incastro con gioco 0.35 mm) interna 90×60×28 mm, pareti 3 mm, 4 colonnine con fori per inserti termici M3.',
  },
];

function formatTimeHHMM(ts: number): string {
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

/**
 * Inline formatting (**bold**, *italic*, `code`).
 */
function renderInlineFormatted(line: string): React.ReactNode[] {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g);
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
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function parseTableCells(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparatorRow(row: string): boolean {
  const cells = parseTableCells(row);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/**
 * Structured Markdown renderer supporting headings, tables, fenced code blocks,
 * numbered & bulleted lists, and inline emphasis without external dependencies.
 */
function FormattedMessageText({ text }: { text: string }) {
  const [copiedBlockIdx, setCopiedBlockIdx] = useState<number | null>(null);
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      blocks.push(<div key={`gap_${i}`} className="msg-line-gap" />);
      i++;
      continue;
    }

    // 1. Fenced code block ```lang ... ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim() || 'code';
      const codeLines: string[] = [];
      const blockStart = i;
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing ```
      const codeContent = codeLines.join('\n');
      blocks.push(
        <div key={`code_${blockStart}`} className="md-code-block">
          <div className="md-code-header">
            <span>{lang}</span>
            <button
              type="button"
              className="msg-micro-btn"
              onClick={() => {
                navigator.clipboard?.writeText(codeContent).catch(() => {});
                setCopiedBlockIdx(blockStart);
                setTimeout(
                  () => setCopiedBlockIdx((c) => (c === blockStart ? null : c)),
                  1200
                );
              }}
            >
              <Copy size={11} aria-hidden="true" />
              <span>{copiedBlockIdx === blockStart ? 'Copiato' : 'Copia'}</span>
            </button>
          </div>
          <pre>
            <code>{codeContent}</code>
          </pre>
        </div>
      );
      continue;
    }

    // 2. Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1].trim().includes('|') &&
      isTableSeparatorRow(lines[i + 1].trim())
    ) {
      const tableStart = i;
      const headers = parseTableCells(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableCells(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl_${tableStart}`}
          className="md-table-wrap scroller-thin"
          tabIndex={0}
          role="region"
          aria-label="Tabella quote e parametri"
        >
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} scope="col">
                    {renderInlineFormatted(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_h, cIdx) => (
                    <td key={cIdx}>{renderInlineFormatted(r[cIdx] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // 3. Headings
    const headingMatch = trimmed.match(/^(#{2,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <h4 key={`h_${i}`} className="msg-h4">
          {renderInlineFormatted(headingMatch[2])}
        </h4>
      );
      i++;
      continue;
    }

    // 4. Ordered list item (1. ...)
    const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      blocks.push(
        <div key={`ol_${i}`} className="msg-bullet-line">
          <span className="msg-num-dot">{orderedMatch[1]}.</span>
          <span>{renderInlineFormatted(orderedMatch[2])}</span>
        </div>
      );
      i++;
      continue;
    }

    // 5. Unordered bullet item (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      blocks.push(
        <div key={`ul_${i}`} className="msg-bullet-line">
          <span className="msg-bullet-dot" aria-hidden="true">
            •
          </span>
          <span>{renderInlineFormatted(trimmed.replace(/^[-*•]\s+/, ''))}</span>
        </div>
      );
      i++;
      continue;
    }

    // 6. Standard paragraph
    blocks.push(
      <p key={`p_${i}`} className="msg-p">
        {renderInlineFormatted(rawLine)}
      </p>
    );
    i++;
  }

  return <div className="msg-body-rich">{blocks}</div>;
}

export const AgentChatPane: React.FC<AgentChatPaneProps> = ({
  project,
  projectList,
  hydrating,
  viewedVersion,
  latestVersionNumber,
  focusComposerTick,
  initialScrollTop,
  running,
  liveStatus,
  liveSteps,
  liveThought,
  error,
  onSelectProject,
  onNewProject,
  onRenameProject,
  onDeleteProject,
  onSelectVersion,
  onReturnToLatestVersion,
  onScrollPositionChange,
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
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [pendingUserImages, setPendingUserImages] = useState<
    Array<{ previewUrl: string; name: string; photoNum: number }>
  >([]);
  const [pendingUserModels, setPendingUserModels] = useState<string[]>([]);
  const [skillsMenuOpen, setSkillsMenuOpen] = useState(false);
  const [dragOverComposer, setDragOverComposer] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clarifCustomInputs, setClarifCustomInputs] = useState<Record<string, string>>({});

  // Project rename & safe 2-step delete states
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const lastCompEndRef = useRef<number | null>(null);
  const restoredForProjectRef = useRef<string | null>(null);
  const prevMsgCountRef = useRef<number>(0);

  const projectSelectId = useId();
  const promptInputId = useId();

  // Clear optimistic pending user message & revoke temporary preview URLs once run finishes
  useEffect(() => {
    if (!running) {
      setPendingUserText(null);
      setPendingUserModels([]);
      setPendingUserImages((prev) => {
        prev.forEach((img) => URL.revokeObjectURL(img.previewUrl));
        return [];
      });
    }
  }, [running]);

  // Reset rename / delete confirmations when project changes
  useEffect(() => {
    setIsRenaming(false);
    setConfirmingDelete(false);
  }, [project?.id]);

  // Focus composer when user clicks "Riprendi da questa versione" in Inspector
  useEffect(() => {
    if (focusComposerTick && focusComposerTick > 0) {
      textareaRef.current?.focus();
    }
  }, [focusComposerTick]);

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

  // Restore exact chat scroll position when project loads (e.g. after F5 refresh!)
  useLayoutEffect(() => {
    const el = feedRef.current;
    if (!el || !project) return;
    if (restoredForProjectRef.current !== project.id) {
      restoredForProjectRef.current = project.id;
      prevMsgCountRef.current = project.messages.length;
      if (typeof initialScrollTop === 'number' && initialScrollTop > 0) {
        el.scrollTop = initialScrollTop;
      } else {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [project, initialScrollTop]);

  // Auto-scroll smoothly ONLY when new messages/live steps arrive during active conversation
  useEffect(() => {
    if (!project && !running) return;
    const msgCount = project?.messages.length ?? 0;
    const hasNewActivity = running || msgCount > prevMsgCountRef.current;
    prevMsgCountRef.current = msgCount;

    if (hasNewActivity && !showScrollBottom) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [project, project?.messages.length, liveSteps.length, liveThought, running, showScrollBottom]);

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
    onScrollPositionChange?.(Math.round(el.scrollTop));
  };

  const addImageFiles = (files: File[]) => {
    const valid = files.filter((f) => isImageFile(f) || is3dRefFile(f));
    if (valid.length === 0) return;
    setAttached((prev) => {
      const remaining = Math.max(0, 6 - prev.length);
      const next: AttachedFile[] = valid.slice(0, remaining).map((file, idx) => {
        if (is3dRefFile(file)) {
          return {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            kind: 'model3d',
          };
        }
        const normalized = normalizePastedImageFile(file, idx);
        return {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          file: normalized,
          kind: 'image',
          previewUrl: URL.createObjectURL(normalized),
        };
      });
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
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  const handlePickSkill = (skill: CadSkillDef) => {
    setSkillsMenuOpen(false);
    const trimmed = input.trim();
    // If user already wrote text (other than a partial /cmd), prepend the skill command cleanly
    if (trimmed && !/^\/[a-z0-9-]*$/i.test(trimmed)) {
      const withoutOldCmd = trimmed.replace(/^\/[a-z0-9-]+\s*/i, '');
      setInput(`${skill.command} ${withoutOldCmd}`);
    } else {
      setInput(skill.template);
    }
    setHistoryCursor(-1);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  };

  const handleNavigateHistory = (direction: 'up' | 'down') => {
    if (direction === 'up' && historyCursor === -1 && input.trim().length >= 3) {
      const alreadyLast =
        historyEntries.length > 0 &&
        historyEntries[historyEntries.length - 1].text.trim() === input.trim();
      if (!alreadyLast) {
        stashedDraftRef.current = input;
      }
    }

    const res = stepPromptHistory({
      entries: historyEntries,
      cursor: historyCursor,
      currentText: input,
      stashedDraft: stashedDraftRef.current,
      direction,
    });

    if (!res.changed) return;
    stashedDraftRef.current = res.stashedDraft;
    setHistoryCursor(res.cursor);
    setInput(res.text);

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
    restoredForProjectRef.current = null;
    onSelectProject(id);
  };

  const handleStartNewProject = () => {
    if (input.trim().length >= 3) {
      stashCurrentUnsentAsDraft(input);
    }
    restoredForProjectRef.current = null;
    onNewProject();
  };

  const startRenaming = () => {
    if (!project) return;
    setRenameDraft(project.title);
    setIsRenaming(true);
    setConfirmingDelete(false);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const commitRename = async () => {
    if (!project) return;
    const trimmed = renameDraft.trim();
    setIsRenaming(false);
    if (trimmed && trimmed !== project.title) {
      await onRenameProject(project.id, trimmed);
    }
  };

  const submitCurrent = (overrideText?: string) => {
    const text = (overrideText !== undefined ? overrideText : input).trim();
    if ((!text && attached.length === 0) || running) return;

    if (text) {
      setHistoryEntries((prev) => recordPromptHistoryEntry(prev, text, 'sent'));
    }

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
    let imgCounter = 0;
    const optimisticImgs: Array<{ previewUrl: string; name: string; photoNum: number }> = [];
    const optimisticModels: string[] = [];
    for (const a of attached) {
      if (a.kind === 'model3d') {
        optimisticModels.push(a.file.name);
      } else if (a.previewUrl) {
        imgCounter += 1;
        optimisticImgs.push({
          previewUrl: a.previewUrl,
          name: a.file.name,
          photoNum: existingPhotoCount + imgCounter,
        });
      }
    }
    setAttached([]);
    setSkillsMenuOpen(false);
    if (overrideText === undefined) {
      setInput('');
      saveActiveDraft('');
      setHistoryCursor(-1);
      stashedDraftRef.current = '';
    }
    setShowScrollBottom(false);
    setPendingUserImages((prev) => {
      prev.forEach((img) => URL.revokeObjectURL(img.previewUrl));
      return optimisticImgs;
    });
    setPendingUserModels(optimisticModels);
    setPendingUserText(text || (filesToSend.length > 0 ? '[Allegati caricati]' : null));
    onSendMessage(text, filesToSend);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitCurrent();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;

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

    if (e.key === 'Escape') {
      if (skillsMenuOpen) {
        e.preventDefault();
        setSkillsMenuOpen(false);
        return;
      }
      if (historyCursor !== -1) {
        e.preventDefault();
        setInput(stashedDraftRef.current);
        setHistoryCursor(-1);
        return;
      }
    }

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
    if (running) return;
    const pastedImages = extractImagesFromClipboard(e.clipboardData);
    if (pastedImages.length > 0) {
      // Prevent pasting filename garbage (e.g. Finder Cmd+C) when an image is present
      const plainText = (e.clipboardData?.getData('text/plain') || '').trim();
      const looksLikeOnlyFilename =
        !plainText || pastedImages.some((f) => plainText === f.name || IMAGE_EXT_RE.test(plainText));
      if (looksLikeOnlyFilename) {
        e.preventDefault();
      }
      addImageFiles(pastedImages);
    }
  };

  // Global Cmd+V / Ctrl+V image paste anywhere in the app (even when textarea is not focused)
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      if (running) return;
      // Textarea has its own onPaste handler — skip to avoid double-attaching
      if (e.target === textareaRef.current) return;
      const pastedImages = extractImagesFromClipboard(e.clipboardData);
      if (pastedImages.length > 0) {
        e.preventDefault();
        addImageFiles(pastedImages);
        textareaRef.current?.focus();
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [running]);

  const messages = project?.messages ?? [];
  // Compute chronological 1-based reference photo index for every message & upcoming attachments
  let runningPhotoOffset = 0;
  const msgPhotoBaseIndex = messages.map((m) => {
    const base = runningPhotoOffset;
    const count = m.imageUrls?.length ?? m.imageNames?.length ?? 0;
    runningPhotoOffset += count;
    return base;
  });
  const existingPhotoCount = runningPhotoOffset;

  const activeHistoryEntry =
    historyCursor >= 0 && historyCursor < historyEntries.length
      ? historyEntries[historyCursor]
      : null;

  const canStepUp =
    historyEntries.length > 0 && (historyCursor === -1 || historyCursor > 0);
  const canStepDown = historyCursor !== -1;

  return (
    <aside className="chat-pane" aria-label="Chat Agente CAD">
      {/* Top Project Bar with Inline Rename & Safe Delete */}
      <div className="pane-top-bar">
        {isRenaming && project ? (
          <div className="inline-rename-row">
            <input
              ref={renameInputRef}
              type="text"
              className="rename-input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              aria-label="Nuovo titolo progetto"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!e.nativeEvent.isComposing) void commitRename();
                } else if (e.key === 'Escape') {
                  setIsRenaming(false);
                }
              }}
            />
            <button
              type="button"
              className="btn-icon-subtle btn-confirm-ok"
              onClick={() => void commitRename()}
              aria-label="Salva nuovo nome"
            >
              <Check size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn-icon-subtle"
              onClick={() => setIsRenaming(false)}
              aria-label="Annulla rinomina"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : confirmingDelete && project ? (
          <div className="inline-delete-confirm" role="alertdialog" aria-label="Conferma eliminazione">
            <span>Eliminare &ldquo;{project.title.slice(0, 24)}&rdquo;?</span>
            <div className="inline-delete-btns">
              <button
                type="button"
                className="btn-danger btn-sm"
                onClick={() => {
                  setConfirmingDelete(false);
                  onDeleteProject(project.id);
                }}
              >
                Elimina
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setConfirmingDelete(false)}
              >
                Annulla
              </button>
            </div>
          </div>
        ) : (
          <>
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
                {hydrating
                  ? 'Ripristino sessione...'
                  : project
                  ? project.title
                  : 'Nuovo progetto CAD...'}
              </option>
              {projectList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} (v{p.currentVersion} · {p.partCount}{' '}
                  {p.partCount === 1 ? 'parte' : 'parti'})
                </option>
              ))}
            </select>

            {project && (
              <button
                type="button"
                className="btn-icon-subtle"
                onClick={startRenaming}
                disabled={running}
                aria-label="Rinomina progetto"
                title="Rinomina progetto"
              >
                <Pencil size={13} aria-hidden="true" />
              </button>
            )}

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
                onClick={() => setConfirmingDelete(true)}
                disabled={running}
                aria-label="Elimina progetto corrente"
                title="Elimina progetto corrente"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Chat & Antigravity Stepper Feed */}
      <div className="chat-feed-wrapper">
        <div
          ref={feedRef}
          className="chat-feed scroller-thin"
          role="log"
          aria-live="polite"
          onScroll={handleFeedScroll}
        >
          {hydrating ? (
            <div className="chat-hydrating-card" role="status">
              <Loader2 size={18} className="spin" aria-hidden="true" />
              <span>Ripristino conversazione e modello 3D...</span>
            </div>
          ) : (
            messages.length === 0 &&
            !running && (
              <div className="chat-empty-state">
                <div className="empty-hero">
                  <BrandLogo size={34} />
                  <div>
                    <h2>Cosa vuoi modellare oggi?</h2>
                    <p>
                      Descrivi quote in mm o incolla un disegno (<code>Cmd+V</code>). Compilazione B-Rep{' '}
                      <strong>.STL + .STEP</strong> e piatti automatici.
                    </p>
                  </div>
                </div>
                <div className="example-prompts">
                  <span className="example-label">Spunti pronti all’uso</span>
                  {EXAMPLE_PROMPTS.map((ex, i) => (
                    <button
                      key={i}
                      type="button"
                      className="example-card"
                      onClick={() => handleSelectExample(ex.prompt)}
                    >
                      <div className="example-card-top">
                        <strong>{ex.title}</strong>
                        <span className="example-card-badge">{ex.badge}</span>
                      </div>
                      <span className="example-card-preview">{ex.prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            )
          )}

          {!hydrating &&
            messages.map((turn, msgIdx) => {
              const isViewedVersion =
                typeof turn.version === 'number' && viewedVersion === turn.version;
              const nextUserTurn = turn.clarification
                ? messages.slice(msgIdx + 1).find((m) => m.role === 'user')
                : undefined;
              const isLatestMsg = msgIdx === messages.length - 1;
              const isClarifAnswered = Boolean(
                turn.clarification &&
                  (nextUserTurn || (running && pendingUserText !== null && isLatestMsg))
              );
              const answeredText = (
                nextUserTurn?.text ||
                (running && isLatestMsg ? pendingUserText || '' : '')
              ).trim();
              const customDraft = clarifCustomInputs[turn.id] ?? '';
              return (
                <div key={turn.id} className={`msg-card msg-${turn.role}`}>
                  <div className="msg-header">
                    {turn.role === 'user' ? (
                      <User size={13} aria-hidden="true" />
                    ) : (
                      <Bot size={13} aria-hidden="true" />
                    )}
                    <span>{turn.role === 'user' ? 'Tu' : 'Agente CAD'}</span>
                    {turn.timestamp > 0 && (
                      <time className="msg-time">{formatTimeHHMM(turn.timestamp)}</time>
                    )}

                    {turn.version && (
                      <button
                        type="button"
                        className={`version-pill version-pill-btn ${
                          isViewedVersion ? 'is-active' : ''
                        }`}
                        onClick={() => onSelectVersion(turn.version!)}
                        title={`Visualizza versione v${turn.version} nel Viewport 3D`}
                      >
                        v{turn.version}
                      </button>
                    )}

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
                            setTimeout(
                              () => setCopiedId((cur) => (cur === turn.id ? null : cur)),
                              1200
                            );
                          }}
                        >
                          <Copy size={11} aria-hidden="true" />
                          {copiedId === turn.id && <span className="copied-tag">Copiato</span>}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Persistent Reference Image Thumbnails (or fallback filename pills) */}
                  {turn.imageUrls && turn.imageUrls.length > 0 ? (
                    <div className="msg-ref-thumbs">
                      {turn.imageUrls.map((url, idx) => {
                        const photoNum = (msgPhotoBaseIndex[msgIdx] ?? 0) + idx + 1;
                        return (
                          <button
                            key={idx}
                            type="button"
                            className="msg-ref-thumb-btn"
                            onClick={() => onOpenRenderLightbox(url)}
                            title={`Foto ${photoNum} — ${turn.imageNames?.[idx] || 'Apri immagine di riferimento'}`}
                          >
                            <img
                              src={url}
                              alt={`Foto ${photoNum}: ${turn.imageNames?.[idx] || `Allegato ${idx + 1}`}`}
                              loading="lazy"
                            />
                            <span className="photo-index-badge">Foto {photoNum}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    turn.imageNames &&
                    turn.imageNames.length > 0 && (
                      <div className="msg-attachments">
                        {turn.imageNames.map((name, idx) => {
                          const photoNum = (msgPhotoBaseIndex[msgIdx] ?? 0) + idx + 1;
                          return (
                            <span key={idx} className="att-pill">
                              Foto {photoNum}: {name}
                            </span>
                          );
                        })}
                      </div>
                    )
                  )}

                  {turn.modelNames && turn.modelNames.length > 0 && (
                    <div className="msg-attachments">
                      {turn.modelNames.map((name, idx) => (
                        <span key={idx} className="att-pill att-pill-3d">
                          <Box size={11} aria-hidden="true" />
                          <span>{name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Compact Antigravity-style Stepper summary inside assistant turns */}
                  {turn.role === 'assistant' &&
                    turn.toolTrace &&
                    turn.toolTrace.length > 0 && (
                      <AgentStepper
                        mode="completed"
                        completedTrace={turn.toolTrace}
                        hasClarification={Boolean(turn.clarification)}
                        onOpenRenderLightbox={onOpenRenderLightbox}
                      />
                    )}

                  {/* Clarification interactive card */}
                  {turn.clarification ? (
                    <div
                      className={`clarification-box ${
                        isClarifAnswered ? 'is-answered' : ''
                      }`}
                    >
                      <div className="clarif-title">
                        {isClarifAnswered ? (
                          <Check size={15} aria-hidden="true" />
                        ) : (
                          <HelpCircle size={15} aria-hidden="true" />
                        )}
                        <strong>
                          {isClarifAnswered
                            ? 'Chiarimento risposto'
                            : 'Chiarimento richiesto prima di modellare'}
                        </strong>
                        {isClarifAnswered && (
                          <span className="clarif-answered-badge">Risposto</span>
                        )}
                      </div>
                      {turn.clarification.reason && (
                        <p className="clarif-reason">{turn.clarification.reason}</p>
                      )}
                      <p className="clarif-question">{turn.clarification.question}</p>
                      {turn.clarification.options &&
                        turn.clarification.options.length > 0 && (
                          <div className="clarif-options">
                            {turn.clarification.options.map((opt, idx) => {
                              const isChosen =
                                isClarifAnswered &&
                                answeredText.toLowerCase() === opt.trim().toLowerCase();
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  className={`btn-secondary btn-sm clarif-opt-btn ${
                                    isChosen ? 'is-chosen' : ''
                                  }`}
                                  disabled={running || isClarifAnswered}
                                  aria-pressed={isChosen || undefined}
                                  onClick={() => {
                                    if (running || isClarifAnswered) return;
                                    submitCurrent(opt);
                                  }}
                                >
                                  {isChosen && (
                                    <Check
                                      size={13}
                                      className="clarif-chosen-icon"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>{opt}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                      {!isClarifAnswered && (
                        <div className="clarif-custom-row">
                          <input
                            type="text"
                            className="clarif-custom-input"
                            placeholder="Oppure scrivi la tua risposta personalizzata..."
                            value={customDraft}
                            disabled={running}
                            aria-label="Risposta personalizzata al chiarimento"
                            onChange={(e) =>
                              setClarifCustomInputs((prev) => ({
                                ...prev,
                                [turn.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                if (e.nativeEvent.isComposing) return;
                                const trimmed = customDraft.trim();
                                if (trimmed && !running) {
                                  setClarifCustomInputs((prev) => ({
                                    ...prev,
                                    [turn.id]: '',
                                  }));
                                  submitCurrent(trimmed);
                                }
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="btn-primary btn-sm clarif-custom-send"
                            disabled={running || !customDraft.trim()}
                            onClick={() => {
                              const trimmed = customDraft.trim();
                              if (!trimmed || running) return;
                              setClarifCustomInputs((prev) => ({
                                ...prev,
                                [turn.id]: '',
                              }));
                              submitCurrent(trimmed);
                            }}
                            aria-label="Invia risposta personalizzata"
                          >
                            <Send size={12} aria-hidden="true" />
                            <span>Invia</span>
                          </button>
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
                      <img
                        src={turn.renderUrl}
                        alt="Scheda di ispezione 4 viste del modello"
                        loading="lazy"
                      />
                      <span>Apri scheda 4 viste (Iso · Pianta · Sezione XZ · Laterale)</span>
                    </button>
                  )}
                </div>
              );
            })}

          {/* Optimistic user turn immediately visible while AI is thinking */}
          {running && (pendingUserText || pendingUserImages.length > 0 || pendingUserModels.length > 0) && (
            <div className="msg-card msg-user msg-optimistic">
              <div className="msg-header">
                <User size={13} aria-hidden="true" />
                <span>Tu</span>
                <span className="msg-time">ora</span>
              </div>
              {pendingUserImages.length > 0 && (
                <div className="msg-ref-thumbs">
                  {pendingUserImages.map((img, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="msg-ref-thumb-btn"
                      onClick={() => onOpenRenderLightbox(img.previewUrl)}
                      title={`Foto ${img.photoNum} — ${img.name}`}
                    >
                      <img src={img.previewUrl} alt={`Foto ${img.photoNum}: ${img.name}`} />
                      <span className="photo-index-badge">Foto {img.photoNum}</span>
                    </button>
                  ))}
                </div>
              )}
              {pendingUserModels.length > 0 && (
                <div className="msg-attachments">
                  {pendingUserModels.map((name, idx) => (
                    <span key={idx} className="att-pill att-pill-3d">
                      <Box size={11} aria-hidden="true" />
                      <span>{name}</span>
                    </span>
                  ))}
                </div>
              )}
              {pendingUserText && <p className="msg-body">{pendingUserText}</p>}
            </div>
          )}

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
        <div className={`composer-card ${running ? 'is-thinking' : ''}`}>
          {running && (
            <div className="composer-thinking-banner" role="status" aria-live="polite">
              <span className="thinking-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="composer-thinking-label">
                {liveStatus || 'L’AI sta pensando...'}
              </span>
            </div>
          )}

          {viewedVersion !== null &&
            latestVersionNumber !== null &&
            viewedVersion !== latestVersionNumber && (
              <div className="branch-version-banner" role="status">
                <GitBranch size={13} aria-hidden="true" />
                <span>
                  Riprendi da <strong>v{viewedVersion}</strong> (creerà{' '}
                  <strong>v{latestVersionNumber + 1}</strong> da v{viewedVersion})
                </span>
                {onReturnToLatestVersion && (
                  <button
                    type="button"
                    className="history-exit-btn"
                    onClick={onReturnToLatestVersion}
                  >
                    Torna a v{latestVersionNumber}
                  </button>
                )}
              </div>
            )}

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
              {(() => {
                let imgSeq = 0;
                return attached.map((a) => {
                  if (a.kind === 'model3d') {
                    return (
                      <div key={a.id} className="composer-model-chip" title={`Template 3D: ${a.file.name}`}>
                        <Box size={13} aria-hidden="true" />
                        <span className="composer-model-name">{a.file.name}</span>
                        <button
                          type="button"
                          className="composer-model-remove"
                          aria-label={`Rimuovi ${a.file.name}`}
                          onClick={() => handleRemoveAttached(a.id)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  }
                  imgSeq += 1;
                  const photoNum = existingPhotoCount + imgSeq;
                  return (
                    <div key={a.id} className="composer-thumb">
                      <img src={a.previewUrl} alt={`Foto ${photoNum}: ${a.file.name}`} />
                      <span className="photo-index-badge">Foto {photoNum}</span>
                      <button
                        type="button"
                        className="btn-remove-thumb"
                        aria-label={`Rimuovi Foto ${photoNum} (${a.file.name})`}
                        onClick={() => handleRemoveAttached(a.id)}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {/* Slash-command Skills Palette (/...) */}
          {!running &&
            (skillsMenuOpen || /^\/[a-z0-9-]*$/i.test(input.trim())) && (
              <div className="skills-palette scroller-thin" role="listbox" aria-label="Skill e comandi CAD">
                <div className="skills-palette-header">
                  <span>
                    <Sparkles size={12} aria-hidden="true" /> Skill disponibili (<code>/...</code>)
                  </span>
                  <button
                    type="button"
                    className="btn-icon-subtle"
                    aria-label="Chiudi menu skill"
                    onClick={() => setSkillsMenuOpen(false)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
                {CAD_SKILLS.filter((sk) => {
                  const q = input.trim().toLowerCase();
                  if (!q.startsWith('/')) return true;
                  return (
                    sk.command.includes(q) ||
                    sk.label.toLowerCase().includes(q.slice(1))
                  );
                }).map((sk) => (
                  <button
                    key={sk.command}
                    type="button"
                    className="skill-item-btn"
                    onClick={() => handlePickSkill(sk)}
                  >
                    <div className="skill-item-top">
                      <code className="skill-cmd">{sk.command}</code>
                      <strong className="skill-label">{sk.label}</strong>
                      <span className="skill-badge">{sk.badge}</span>
                    </div>
                    <span className="skill-desc">{sk.description}</span>
                  </button>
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
            className="composer-textarea-clean scroller-thin"
            rows={2}
            placeholder={
              running
                ? 'L’AI sta ragionando e compilando il modello 3D...'
                : project && project.currentVersion > 0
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
                accept="image/*,.3mf,.stl"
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
                disabled={running || attached.length >= 6}
                title="Allega foto, disegni o file .3mf/.stl di riferimento (oppure Cmd+V / drag & drop)"
                aria-label="Allega immagine o file 3D"
              >
                <ImagePlus size={15} aria-hidden="true" />
                {attached.length > 0 && <span className="composer-badge">{attached.length}</span>}
              </button>

              <button
                type="button"
                className={`composer-skill-btn ${skillsMenuOpen ? 'is-open' : ''}`}
                onClick={() => setSkillsMenuOpen((v) => !v)}
                disabled={running}
                title="Apri elenco skill /... (segnalibro AMS, silhouette, da .3MF, rilievo, meccanico)"
              >
                <Sparkles size={12} aria-hidden="true" />
                <span>/ Skill</span>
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
                <button
                  type="button"
                  className="btn-danger btn-sm composer-submit-btn"
                  onClick={onAbortRun}
                >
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
