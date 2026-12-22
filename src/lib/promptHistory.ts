export interface PromptHistoryEntry {
  id: string;
  text: string;
  kind: 'sent' | 'draft';
  savedAt: number;
}

const HISTORY_STORAGE_KEY = 'stl-workbench-v2:prompt-history:v1';
const ACTIVE_DRAFT_KEY = 'stl-workbench-v2:active-draft:v1';
const MAX_HISTORY_ENTRIES = 60;

function readHistoryRaw(): PromptHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PromptHistoryEntry =>
        Boolean(item) &&
        typeof item.text === 'string' &&
        item.text.trim().length > 0 &&
        (item.kind === 'sent' || item.kind === 'draft')
    );
  } catch {
    return [];
  }
}

function writeHistoryRaw(entries: PromptHistoryEntry[]): void {
  try {
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(entries.slice(-MAX_HISTORY_ENTRIES))
    );
  } catch {
    // ignore storage quota errors
  }
}

export function loadPromptHistory(): PromptHistoryEntry[] {
  return readHistoryRaw();
}

export function loadActiveDraft(): string {
  try {
    return window.localStorage.getItem(ACTIVE_DRAFT_KEY) || '';
  } catch {
    return '';
  }
}

export function saveActiveDraft(text: string): void {
  try {
    if (text.trim().length > 0) {
      window.localStorage.setItem(ACTIVE_DRAFT_KEY, text);
    } else {
      window.localStorage.removeItem(ACTIVE_DRAFT_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Records a prompt (either 'sent' or an unsent 'draft') at the end of history.
 * Deduplicates identical text (promoting an existing draft to 'sent' if now submitted)
 * so Up/Down recall never repeats the exact same text back-to-back.
 */
export function recordPromptHistoryEntry(
  current: PromptHistoryEntry[],
  rawText: string,
  kind: 'sent' | 'draft'
): PromptHistoryEntry[] {
  const text = rawText.trim();
  if (!text) return current;

  const filtered = current.filter((item) => item.text.trim() !== text);
  const next: PromptHistoryEntry[] = [
    ...filtered,
    {
      id: `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      kind,
      savedAt: Date.now(),
    },
  ].slice(-MAX_HISTORY_ENTRIES);

  writeHistoryRaw(next);
  return next;
}

/**
 * Pure helper for navigating history with Up (-1 = older) and Down (+1 = newer).
 * `cursor` is:
 *   -1 => editing live input (not browsing history)
 *   0..entries.length-1 => index in `entries` (entries[entries.length - 1] is most recent!)
 */
export function stepPromptHistory(params: {
  entries: PromptHistoryEntry[];
  cursor: number;
  currentText: string;
  stashedDraft: string;
  direction: 'up' | 'down';
}): {
  cursor: number;
  text: string;
  stashedDraft: string;
  changed: boolean;
  entry?: PromptHistoryEntry;
} {
  const { entries, cursor, currentText, stashedDraft, direction } = params;
  if (entries.length === 0) {
    return { cursor, text: currentText, stashedDraft, changed: false };
  }

  if (direction === 'up') {
    if (cursor === -1) {
      // Entering history from live input: stash whatever unsent draft the user is currently typing
      const nextIdx = entries.length - 1;
      return {
        cursor: nextIdx,
        text: entries[nextIdx].text,
        stashedDraft: currentText,
        changed: true,
        entry: entries[nextIdx],
      };
    }
    if (cursor > 0) {
      const nextIdx = cursor - 1;
      return {
        cursor: nextIdx,
        text: entries[nextIdx].text,
        stashedDraft,
        changed: true,
        entry: entries[nextIdx],
      };
    }
    return { cursor, text: currentText, stashedDraft, changed: false, entry: entries[cursor] };
  }

  // direction === 'down'
  if (cursor === -1) {
    return { cursor: -1, text: currentText, stashedDraft, changed: false };
  }
  if (cursor < entries.length - 1) {
    const nextIdx = cursor + 1;
    return {
      cursor: nextIdx,
      text: entries[nextIdx].text,
      stashedDraft,
      changed: true,
      entry: entries[nextIdx],
    };
  }

  // Stepped past the newest entry -> restore the unsent live draft!
  return {
    cursor: -1,
    text: stashedDraft,
    stashedDraft,
    changed: true,
  };
}
