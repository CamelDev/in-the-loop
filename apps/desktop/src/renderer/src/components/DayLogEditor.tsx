import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { DayLogGetResult, MarkdownDoc, Person } from "../api/types";
import { useMeta, usePeople } from "../api/queries";
import {
  findSectionInsertCursor,
  insertDayLogSectionItem,
  insertTokenAtCursor,
} from "../utils/daylogText";
import { formatErrorMessage, getErrorCode } from "../utils/date";
import { renderSafeMarkdown } from "../utils/markdown";
import { extractMarkdownConflict } from "../utils/ui";
import { ConflictBanner } from "./ConflictBanner";

type EditorMode = "edit" | "preview";
type EditorStatus = "Saved" | "Saving…" | "Unsaved" | "Conflict" | "Draft";

export interface DayLogEditorProps {
  date: string;
  initialData: DayLogGetResult;
  draft: string;
  onDraftChange: (next: string) => void;
  onSavedDoc: (doc: MarkdownDoc) => void;
  onConflict: (current: MarkdownDoc) => void;
  conflictDoc?: MarkdownDoc | null;
  onResolveReload: () => void;
  onResolveKeepMine: () => Promise<void>;
  saveRef?: MutableRefObject<(() => Promise<MarkdownDoc | null>) | null>;
  onDirtyChange?: (dirty: boolean) => void;
  readOnly?: boolean;
  /** Forces Preview and disables Edit (e.g. when browsing another day). */
  previewOnly?: boolean;
  people?: readonly Person[];
}

const STATUS_CLASS: Record<EditorStatus, string> = {
  Saved: "chip c-green",
  "Saving…": "chip c-blue",
  Unsaved: "chip c-orange",
  Conflict: "chip c-pink",
  Draft: "chip c-gray",
};

/**
 * Reusable Markdown day-log editor with toolbar inserts, Edit/Preview toggle,
 * 1 s debounced autosave (only when edited), Ctrl/Cmd+S, and conflict banner.
 */
export function DayLogEditor({
  date,
  initialData,
  draft,
  onDraftChange,
  onSavedDoc,
  onConflict,
  conflictDoc = null,
  onResolveReload,
  onResolveKeepMine,
  saveRef,
  onDirtyChange,
  readOnly: readOnlyProp,
  previewOnly = false,
  people: peopleProp,
}: DayLogEditorProps) {
  const editorId = useId();
  const metaQuery = useMeta();
  const peopleQuery = usePeople({ enabled: peopleProp === undefined });

  const readOnly = previewOnly || (readOnlyProp ?? Boolean(metaQuery.data?.readOnly));
  const activePeople = useMemo(
    () =>
      peopleProp ??
      (peopleQuery.data ?? []).map((entry) => entry.data).filter((person) => !person.archived),
    [peopleProp, peopleQuery.data],
  );

  const [modeState, setMode] = useState<EditorMode>("preview");
  const mode: EditorMode = previewOnly ? "preview" : modeState;
  const [saving, setSaving] = useState(false);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dateRef = useRef(date);
  dateRef.current = date;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const initialDataRef = useRef(initialData);
  initialDataRef.current = initialData;
  const conflictRef = useRef(conflictDoc);
  conflictRef.current = conflictDoc;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const savingRef = useRef(saving);
  savingRef.current = saving;

  const isDirty = draft !== initialData.text;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Hold the window open while text is unsaved; the main process asks whether to discard it.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearAutosaveTimer();
    selectionRef.current = null;
    setSaveError(null);
    return () => {
      clearAutosaveTimer();
    };
  }, [date, clearAutosaveTimer]);

  const saveNow = useCallback(async (): Promise<MarkdownDoc | null> => {
    clearAutosaveTimer();
    if (readOnlyRef.current || conflictRef.current || savingRef.current) {
      return null;
    }
    const textToSave = draftRef.current;
    const server = initialDataRef.current;
    if (textToSave === server.text) {
      return null;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await window.intheloop.dayLog.save(
        dateRef.current,
        textToSave,
        server.etag,
      );
      onSavedDoc(saved);
      if (draftRef.current !== saved.text && !readOnlyRef.current && !conflictRef.current) {
        autosaveTimerRef.current = setTimeout(() => {
          autosaveTimerRef.current = null;
          void saveNow();
        }, 1000);
      }
      return saved;
    } catch (err) {
      if (getErrorCode(err) === "conflict") {
        const current = extractMarkdownConflict(err) ?? {
          exists: true,
          text: "",
          etag: undefined,
        };
        onConflict(current);
      } else {
        setSaveError(formatErrorMessage(err));
      }
      return null;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [clearAutosaveTimer, onConflict, onSavedDoc]);

  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = saveNow;
    return () => {
      saveRef.current = null;
    };
  }, [saveRef, saveNow]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!readOnlyRef.current && !conflictRef.current) {
          void saveNow();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveNow]);

  const applyDraftEdit = useCallback(
    (nextText: string, nextCursor?: number) => {
      onDraftChange(nextText);
      setSaveError(null);
      clearAutosaveTimer();

      if (nextCursor !== undefined) {
        selectionRef.current = { start: nextCursor, end: nextCursor };
        queueMicrotask(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(nextCursor, nextCursor);
          }
        });
      }

      if (
        nextText !== initialDataRef.current.text &&
        !readOnlyRef.current &&
        !conflictRef.current
      ) {
        autosaveTimerRef.current = setTimeout(() => {
          autosaveTimerRef.current = null;
          void saveNow();
        }, 1000);
      }
    },
    [onDraftChange, clearAutosaveTimer, saveNow],
  );

  const handleInsertSection = (heading: string, prefix: string) => {
    if (readOnly) return;
    const nextText = insertDayLogSectionItem(draft, heading, prefix);
    const cursor = findSectionInsertCursor(nextText, heading);
    setMode("edit");
    applyDraftEdit(nextText, cursor);
  };

  const handleInsertToken = (token: string) => {
    if (readOnly) return;
    const sel = selectionRef.current;
    const fallbackPos = findSectionInsertCursor(draft, "Loose thoughts");
    const selStart = sel ? sel.start : fallbackPos;
    const selEnd = sel ? sel.end : fallbackPos;
    const { text: nextText, cursor } = insertTokenAtCursor(draft, selStart, selEnd, token);
    setMode("edit");
    applyDraftEdit(nextText, cursor);
  };

  const syncSelectionFromTextarea = (el: HTMLTextAreaElement, force = false) => {
    if (
      force ||
      document.activeElement === el ||
      el.selectionStart > 0 ||
      el.selectionEnd > 0
    ) {
      selectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
    }
  };

  const status: EditorStatus = conflictDoc
    ? "Conflict"
    : saving
      ? "Saving…"
      : isDirty
        ? "Unsaved"
        : !initialData.exists
          ? "Draft"
          : "Saved";

  const lineCount = draft.length === 0 ? 0 : draft.split(/\r?\n/).length;
  const charCount = draft.length;

  return (
    <div className="day-log-editor">
      <div className="editor-toolbar">
        <div className="seg" role="group" aria-label="Editor view">
          <button
            type="button"
            className={`seg-btn${mode === "preview" ? " on" : ""}`}
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            className={`seg-btn${mode === "edit" ? " on" : mode === "preview" ? " cta" : ""}`}
            aria-pressed={mode === "edit"}
            disabled={previewOnly}
            onClick={() => setMode("edit")}
          >
            Edit
          </button>
        </div>

        <span className="editor-toolbar-divider" aria-hidden="true" />

        <button
          type="button"
          className="btn sm"
          disabled={readOnly}
          onClick={() => handleInsertSection("Breadcrumbs for next day", "- ")}
        >
          + Breadcrumb
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={readOnly}
          onClick={() => handleInsertSection("Loose thoughts", "- ")}
        >
          + Loose thought
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={readOnly}
          onClick={() => handleInsertToken("#risk")}
        >
          #risk
        </button>

        <select
          className="editor-person-select"
          aria-label="Insert person"
          value=""
          disabled={readOnly || activePeople.length === 0}
          onChange={(e) => {
            const slug = e.target.value;
            if (!slug) return;
            handleInsertToken(`@${slug}`);
          }}
        >
          <option value="">@ Person</option>
          {activePeople.map((person) => (
            <option key={person.slug} value={person.slug}>
              @{person.slug} ({person.name})
            </option>
          ))}
        </select>

        <span
          className={`${STATUS_CLASS[status]} editor-status-chip`}
          role="status"
          aria-live="polite"
        >
          {status}
        </span>
      </div>

      {conflictDoc && (
        <ConflictBanner
          message="This day log changed on disk."
          onReload={() => {
            clearAutosaveTimer();
            setSaveError(null);
            onResolveReload();
          }}
          onKeepMine={() => {
            clearAutosaveTimer();
            setSaveError(null);
            setResolvingConflict(true);
            void onResolveKeepMine().finally(() => {
              setResolvingConflict(false);
            });
          }}
          onCopyText={() => void window.intheloop.meta.copyText(draft)}
          busy={saving || resolvingConflict}
        />
      )}

      {saveError && (
        <div className="err" role="alert">
          {saveError}
        </div>
      )}

      <div className="card editor-card">
        {mode === "edit" ? (
          <div className="editor-textarea-wrap">
            <label htmlFor={editorId} className="sr-only">
              Day log markdown
            </label>
            <textarea
              id={editorId}
              ref={textareaRef}
              className="mono day-log-textarea"
              value={draft}
              disabled={readOnly}
              onFocus={(e) => syncSelectionFromTextarea(e.currentTarget, true)}
              onClick={(e) => syncSelectionFromTextarea(e.currentTarget, true)}
              onKeyUp={(e) => syncSelectionFromTextarea(e.currentTarget, true)}
              onSelect={(e) => syncSelectionFromTextarea(e.currentTarget, true)}
              onChange={(e) => {
                syncSelectionFromTextarea(e.currentTarget);
                applyDraftEdit(e.target.value);
              }}
            />
          </div>
        ) : draft.trim().length > 0 ? (
          <div
            className="md-preview day-log-preview"
            dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(draft) }}
          />
        ) : (
          <p className="muted day-log-preview">Nothing written yet.</p>
        )}

        <div className="muted small editor-footer">
          <span>
            {lineCount} {lineCount === 1 ? "line" : "lines"} · {charCount}{" "}
            {charCount === 1 ? "character" : "characters"}
          </span>
          <span>
            {readOnly ? "Read-only mode" : "Changes save automatically after 1 s"}
          </span>
        </div>
      </div>
    </div>
  );
}
