import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  DayLogGetResult,
  MarkdownDoc,
  Priority,
  Project,
  ShutdownChecklist,
  ShutdownStateResult,
  Task,
  WithEtag,
} from "../api/types";
import { queryKeys, useDayLog, useMeta, usePeople, useProjects, useShutdownState } from "../api/queries";
import { RiskBadge } from "./RiskBadge";
import {
  formatAbbrevDayDate,
  formatDueDate,
  formatErrorMessage,
  formatLongDate,
  formatTimeInZone,
  getErrorCode,
  pluralize,
} from "../utils/date";
import { chipProps, extractMarkdownConflict } from "../utils/ui";
import { DayLogEditor } from "./DayLogEditor";
import { DateField } from "./DateField";
import {
  DayCloseCelebration,
  pickRandomDayCloseAnimation,
  type DayCloseAnimationKind,
} from "./DayCloseCelebration";

export interface ShutdownDialogProps {
  open: boolean;
  onClose: () => void;
  pickAnimation?: () => DayCloseAnimationKind;
}

type ShutdownStep = 1 | 2 | 3;

interface ServerDocState {
  date: string;
  exists: boolean;
  text: string;
  etag?: string;
}

interface InlineNoteState {
  taskId: string;
  text: string;
  etag?: string;
  loading: boolean;
  saving: boolean;
  error: string | null;
}

const STEPS: readonly { num: ShutdownStep; label: string }[] = [
  { num: 1, label: "Risk audit" },
  { num: 2, label: "Day log" },
  { num: 3, label: "Shut down" },
];

const CHECKLIST_ITEMS: readonly { key: keyof ShutdownChecklist; label: string }[] = [
  { key: "reviewRisks", label: "Reviewed risks" },
  { key: "dayLog", label: "Wrote the day log" },
  { key: "breadcrumbs", label: "Left breadcrumbs for next day" },
];

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** Checks whether Markdown text has at least one non-empty bullet under `## Breadcrumbs...`. */
export function hasBreadcrumbsInMarkdown(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inBreadcrumbs = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
        continue;
      }
      if (ch === fenceChar && len >= fenceLen && trimmed.slice(len).trim() === "") {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        continue;
      }
    }
    if (inFence) continue;

    const headingMatch = /^#{1,6}\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      inBreadcrumbs = /^breadcrumbs\b/i.test(headingMatch[1].trim());
      continue;
    }

    if (inBreadcrumbs) {
      const bulletMatch = /^[-*]\s+(.*)$/.exec(trimmed);
      if (bulletMatch && bulletMatch[1].trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

/** Checks whether the day log contains any substantive content beyond empty headings/bullets. */
function hasDayLogContent(text: string): boolean {
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;
    if (/^[-*]\s*(\[\s*[xX]?\s*\]\s*)?$/.test(trimmed)) continue;
    return true;
  }
  return false;
}

function formatPriorityLabel(priority: Priority): { text: string; className: string } | null {
  switch (priority) {
    case "high":
      return { text: "High", className: "pri p-high" };
    case "later":
      return { text: "Later", className: "pri p-later" };
    case "normal":
      return null;
  }
}

function toShutdownStep(step?: number): ShutdownStep {
  if (step === 2) return 2;
  // Step 4 was the shut-down screen in older versions.
  if (step === 3 || step === 4) return 3;
  return 1;
}

/**
 * 3-step end-of-workday shutdown ritual modal: Risk audit, Day log,
 * Shut down, plus the Workday closed confirmation screen.
 */
export function ShutdownDialog({ open, onClose, pickAnimation }: ShutdownDialogProps) {
  const queryClient = useQueryClient();

  const metaQuery = useMeta();
  const shutdownQuery = useShutdownState(undefined, { enabled: open });
  const projectsQuery = useProjects({ enabled: open });
  const peopleQuery = usePeople({ enabled: open });

  const readOnly = Boolean(metaQuery.data?.readOnly);
  const timezone = metaQuery.data?.config?.timezone;
  const shutdownState = shutdownQuery.data;
  const activeDate = shutdownState?.date ?? metaQuery.data?.today;

  const [activeStep, setActiveStep] = useState<ShutdownStep>(1);
  const [stepInitialized, setStepInitialized] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<{
    kind: DayCloseAnimationKind;
    runId: number;
  } | null>(null);

  // Step 1 inline note editor state
  const [inlineNote, setInlineNote] = useState<InlineNoteState | null>(null);

  // Step 2 day log state
  const dayLogQuery = useDayLog(activeDate, { enabled: open && Boolean(activeDate) });
  const [serverDoc, setServerDoc] = useState<ServerDocState | null>(null);
  const [draft, setDraft] = useState("");
  const [conflictDoc, setConflictDoc] = useState<MarkdownDoc | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [breadcrumbWarned, setBreadcrumbWarned] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const saveRef = useRef<(() => Promise<MarkdownDoc | null>) | null>(null);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const conflictRef = useRef(conflictDoc);
  conflictRef.current = conflictDoc;
  const serverDocRef = useRef(serverDoc);
  serverDocRef.current = serverDoc;

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const entry of projectsQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [projectsQuery.data]);

  const activePeople = useMemo(
    () => (peopleQuery.data ?? []).map((entry) => entry.data).filter((p) => !p.archived),
    [peopleQuery.data],
  );

  // Reset per-open session state when dialog opens/closes
  useEffect(() => {
    if (!open) {
      setStepInitialized(false);
      setActionError(null);
      setInlineNote(null);
      setBreadcrumbWarned(false);
      setCelebration(null);
      return;
    }
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    queueMicrotask(() => {
      const container = dialogRef.current;
      if (!container) return;
      const focusable = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable) {
        focusable.focus();
      } else {
        container.focus();
      }
    });
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [open]);

  // Resume at saved shutdown step on open
  useEffect(() => {
    if (!open || !shutdownState || stepInitialized) return;
    setActiveStep(toShutdownStep(shutdownState.dayState.shutdown.step));
    setStepInitialized(true);
  }, [open, shutdownState, stepInitialized]);

  // Focus trap + Escape handler
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const container = dialogRef.current;
      if (!container) return;
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Sync day log query data into local editor state
  useEffect(() => {
    if (!open) return;
    const data = dayLogQuery.data;
    if (!data || !activeDate || data.date !== activeDate) return;
    const currentServer = serverDocRef.current;
    if (
      currentServer &&
      currentServer.date === activeDate &&
      (isDirtyRef.current || conflictRef.current)
    ) {
      return;
    }
    setServerDoc({
      date: data.date,
      exists: data.exists,
      text: data.text,
      etag: data.etag,
    });
    setDraft(data.text);
  }, [open, activeDate, dayLogQuery.data]);

  // Clear breadcrumb warning if user adds a breadcrumb
  useEffect(() => {
    if (breadcrumbWarned && hasBreadcrumbsInMarkdown(draft)) {
      setBreadcrumbWarned(false);
    }
  }, [breadcrumbWarned, draft]);

  const updateShutdownCache = useCallback(
    (next: ShutdownStateResult) => {
      queryClient.setQueryData(queryKeys.shutdownState(), next);
      queryClient.setQueryData(queryKeys.shutdownState(next.date), next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayStateRoot });
    },
    [queryClient],
  );

  // Step 1 handlers
  const handleRiskStatusChange = async (entry: WithEtag<Task>, status: Task["status"]) => {
    if (readOnly || actionBusy) return;
    setActionError(null);
    try {
      await window.intheloop.tasks.update(entry.data.id, { status }, entry.etag);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    } catch (err) {
      setActionError(formatErrorMessage(err));
    }
  };

  const handleRiskComplete = async (taskId: string) => {
    if (readOnly || actionBusy) return;
    setActionError(null);
    try {
      await window.intheloop.tasks.complete(taskId);
      if (inlineNote?.taskId === taskId) {
        setInlineNote(null);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    } catch (err) {
      setActionError(formatErrorMessage(err));
    }
  };

  const handleDueTaskReschedule = async (entry: WithEtag<Task>, nextDue?: string) => {
    if (readOnly || actionBusy) return;
    setActionError(null);
    try {
      await window.intheloop.tasks.update(entry.data.id, { due: nextDue }, entry.etag);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    } catch (err) {
      setActionError(formatErrorMessage(err));
    }
  };

  const handleMoveAllDueToNextWorkday = async () => {
    if (readOnly || actionBusy || !shutdownState) return;
    const dueList = shutdownState.dueTasks ?? [];
    if (dueList.length === 0) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const targetDue = shutdownState.summary.nextWorkdayDate;
      for (const entry of dueList) {
        await window.intheloop.tasks.update(entry.data.id, { due: targetDue }, entry.etag);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    } catch (err) {
      setActionError(formatErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleInlineNote = async (taskId: string) => {
    if (inlineNote?.taskId === taskId) {
      setInlineNote(null);
      return;
    }
    setInlineNote({
      taskId,
      text: "",
      loading: true,
      saving: false,
      error: null,
    });
    try {
      const doc = await window.intheloop.tasks.note.get(taskId);
      setInlineNote({
        taskId,
        text: doc.text,
        etag: doc.etag,
        loading: false,
        saving: false,
        error: null,
      });
    } catch (err) {
      setInlineNote({
        taskId,
        text: "",
        loading: false,
        saving: false,
        error: formatErrorMessage(err),
      });
    }
  };

  const handleSaveInlineNote = async () => {
    if (!inlineNote || readOnly || inlineNote.saving) return;
    setInlineNote((prev) => (prev ? { ...prev, saving: true, error: null } : prev));
    try {
      const saved = await window.intheloop.tasks.note.save(
        inlineNote.taskId,
        inlineNote.text,
        inlineNote.etag,
      );
      setInlineNote((prev) =>
        prev
          ? {
              ...prev,
              text: saved.text,
              etag: saved.etag,
              saving: false,
              error: null,
            }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.taskNote(inlineNote.taskId) });
    } catch (err) {
      setInlineNote((prev) =>
        prev ? { ...prev, saving: false, error: formatErrorMessage(err) } : prev,
      );
    }
  };

  const handleStep1Next = async () => {
    if (!shutdownState || actionBusy) return;
    if (readOnly) {
      setActiveStep(2);
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const reviewed = shutdownState.riskTasks.map((entry) => entry.data.id);
      const next = await window.intheloop.shutdown.saveStep(2, {
        checklist: { reviewRisks: true },
        reviewed,
      });
      updateShutdownCache(next);
      setActiveStep(2);
    } catch (err) {
      setActionError(formatErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  // Step 2 editor callbacks
  const handleSavedDoc = useCallback(
    (doc: MarkdownDoc) => {
      if (!activeDate) return;
      setServerDoc({
        date: activeDate,
        exists: doc.exists,
        text: doc.text,
        etag: doc.etag,
      });
      setConflictDoc(null);
      queryClient.setQueryData<DayLogGetResult | undefined>(
        queryKeys.dayLogDay(activeDate),
        (prev) =>
          prev
            ? {
                ...prev,
                exists: doc.exists,
                text: doc.text,
                etag: doc.etag,
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
    },
    [activeDate, queryClient],
  );

  const handleConflict = useCallback((current: MarkdownDoc) => {
    setConflictDoc(current);
  }, []);

  const handleResolveReload = useCallback(() => {
    const current = conflictDoc;
    setConflictDoc(null);
    setActionError(null);
    if (current && activeDate) {
      setServerDoc({
        date: activeDate,
        exists: current.exists,
        text: current.text,
        etag: current.etag,
      });
      setDraft(current.text);
    }
    if (activeDate) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogDay(activeDate) });
    }
  }, [activeDate, conflictDoc, queryClient]);

  const handleResolveKeepMine = useCallback(async () => {
    if (!activeDate || readOnly) return;
    try {
      const saved = await window.intheloop.dayLog.save(activeDate, draft, conflictDoc?.etag);
      setActionError(null);
      handleSavedDoc(saved);
    } catch (err) {
      if (getErrorCode(err) === "conflict") {
        setConflictDoc(extractMarkdownConflict(err) ?? { exists: true, text: "", etag: undefined });
      } else {
        setActionError(formatErrorMessage(err));
      }
    }
  }, [activeDate, conflictDoc?.etag, draft, handleSavedDoc, readOnly]);

  const handleStep2Next = async () => {
    if (actionBusy) return;
    setActionError(null);
    if (!readOnly && isDirty) {
      await saveRef.current?.();
    }
    const hasBreadcrumbs = hasBreadcrumbsInMarkdown(draft);
    if (!hasBreadcrumbs && !breadcrumbWarned) {
      setBreadcrumbWarned(true);
      return;
    }
    if (readOnly) {
      setBreadcrumbWarned(false);
      setActiveStep(3);
      return;
    }
    setActionBusy(true);
    try {
      const hasContent = hasDayLogContent(draft);
      const next = await window.intheloop.shutdown.saveStep(3, {
        checklist: { dayLog: hasContent, breadcrumbs: hasBreadcrumbs },
      });
      updateShutdownCache(next);
      setBreadcrumbWarned(false);
      setActiveStep(3);
    } catch (err) {
      setActionError(formatErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  // Step 3 & Closing handlers
  const handleCompleteWorkday = async () => {
    if (readOnly || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const closed = await window.intheloop.shutdown.complete();
      updateShutdownCache(closed);
      const picker = pickAnimation ?? pickRandomDayCloseAnimation;
      setCelebration((prev) => ({
        kind: picker(),
        runId: (prev?.runId ?? 0) + 1,
      }));
      void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
    } catch (err) {
      setActionError(formatErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleReopenWorkday = async () => {
    if (readOnly || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const reopened = await window.intheloop.shutdown.reopen();
      setCelebration(null);
      updateShutdownCache(reopened);
      setActiveStep(
        reopened.dayState.shutdown.step !== undefined
          ? toShutdownStep(reopened.dayState.shutdown.step)
          : 3,
      );
    } catch (err) {
      setActionError(formatErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuitApp = async () => {
    setActionError(null);
    try {
      await window.intheloop.meta.quit();
    } catch (err) {
      setActionError(formatErrorMessage(err));
    }
  };

  if (!open) return null;

  const isClosed = Boolean(shutdownState?.dayState.shutdown.completedAt);

  const renderStatsGrid = (state: ShutdownStateResult) => (
    <div className="shutdown-stats">
      <div className="shutdown-stat">
        <div className="shutdown-stat-val">{state.summary.tasksDone}</div>
        <div className="muted small">tasks done</div>
      </div>
      <div className="shutdown-stat">
        <div className="shutdown-stat-val">{state.summary.tasksForNextWorkday}</div>
        <div className="muted small">tasks for next day</div>
      </div>
      <div className="shutdown-stat">
        <div className="shutdown-stat-val">{state.summary.risksReviewed}</div>
        <div className="muted small">risks reviewed</div>
      </div>
      <div className="shutdown-stat">
        <div className="shutdown-stat-val">{state.summary.focusSessions}</div>
        <div className="muted small">focus sessions</div>
      </div>
    </div>
  );

  const renderChecklist = (checklist: ShutdownChecklist) => (
    <ul className="shutdown-checklist">
      {CHECKLIST_ITEMS.map(({ key, label }) => {
        const done = Boolean(checklist[key]);
        return (
          <li key={key} className={`shutdown-check-item${done ? " is-done" : ""}`}>
            <span className="shutdown-check-mark" aria-hidden="true">
              {done ? "✓" : "·"}
            </span>
            <span>{label}</span>
          </li>
        );
      })}
    </ul>
  );

  const editorInitialData: DayLogGetResult | null =
    serverDoc && activeDate && serverDoc.date === activeDate
      ? {
          exists: serverDoc.exists,
          date: activeDate,
          text: serverDoc.text,
          etag: serverDoc.etag,
        }
      : dayLogQuery.data && activeDate && dayLogQuery.data.date === activeDate
        ? dayLogQuery.data
        : null;

  return (
    <div className="modal-backdrop shutdown-backdrop">
      <div
        ref={dialogRef}
        className={`shutdown-dialog${isClosed ? " shutdown-closing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sd-title"
        tabIndex={-1}
      >
        {shutdownQuery.isLoading || !shutdownState ? (
          <div className="shutdown-body">
            <h2 id="sd-title">End workday</h2>
            <p className="muted">Loading shutdown ritual…</p>
            <div className="panel-actions">
              <button type="button" className="btn" onClick={onClose}>
                Continue later
              </button>
            </div>
          </div>
        ) : isClosed ? (
          <div className="shutdown-closing-inner">
            <div
              className={`shutdown-closing-icon${celebration ? " is-celebrating" : ""}`}
              aria-hidden="true"
            >
              ✓
            </div>
            <div>
              <h2 id="sd-title" className="shutdown-closing-title">
                Workday closed
              </h2>
              <p className="sub shutdown-closing-sub">
                System state saved. Time for your fake commute and unplugging from work.
              </p>
            </div>

            {renderStatsGrid(shutdownState)}
            {renderChecklist(shutdownState.dayState.shutdown.checklist)}

            <div className="muted small">
              Closed {formatLongDate(shutdownState.date)} at{" "}
              {formatTimeInZone(shutdownState.dayState.shutdown.completedAt!, timezone)} · Next day
              starts with {shutdownState.summary.breadcrumbCount}{" "}
              {pluralize(shutdownState.summary.breadcrumbCount, "breadcrumb")}
            </div>

            {actionError && (
              <div className="err" role="alert">
                {actionError}
              </div>
            )}

            <div className="shutdown-closing-actions">
              <button
                type="button"
                className="btn ghost"
                disabled={readOnly || actionBusy}
                onClick={() => void handleReopenWorkday()}
              >
                Reopen workday
              </button>
              <button
                type="button"
                className="btn dark sd-primary"
                disabled={actionBusy}
                onClick={() => void handleQuitApp()}
              >
                Close InTheLoop
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="shutdown-header">
              <div>
                <span className="blockpill b-shut">
                  {shutdownState.shutdownBlock
                    ? `Shutdown ritual · ${shutdownState.shutdownBlock.start}–${shutdownState.shutdownBlock.end}`
                    : "Shutdown ritual"}
                </span>
                <h2 id="sd-title" className="sd-title">
                  End workday
                </h2>
              </div>
              <button type="button" className="btn ghost" onClick={onClose}>
                Continue later
              </button>
            </div>

            <div className="shutdown-steps-wrap">
              <ol className="shutdown-steps" aria-label="Shutdown steps">
                {STEPS.map((step) => {
                  const isActive = step.num === activeStep;
                  const isDone = step.num < activeStep;
                  return (
                    <li
                      key={step.num}
                      className={`shutdown-step${isActive ? " is-active" : ""}${isDone ? " is-done" : ""}`}
                      aria-current={isActive ? "step" : undefined}
                    >
                      <span className="shutdown-step-badge" aria-hidden="true">
                        {isDone ? "✓" : step.num}
                      </span>
                      <span>{step.label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="shutdown-body">
              {actionError && (
                <div className="err" role="alert">
                  {actionError}
                </div>
              )}

              {activeStep === 1 && (
                <div className="shutdown-step-content">
                  {shutdownState.riskTasks.length === 0 ? (
                    <p className="sd-lead">No open risk tasks. You&apos;re clear to move on.</p>
                  ) : (
                    <>
                      <p className="sd-lead">
                        You have{" "}
                        <strong>
                          {shutdownState.riskTasks.length} open{" "}
                          {pluralize(shutdownState.riskTasks.length, "risk task")}
                        </strong>
                        . Give each one a current status before you leave.
                      </p>

                      {shutdownState.riskTasks.map((entry) => {
                        const task = entry.data;
                        const pri = formatPriorityLabel(task.priority);
                        const project = task.project ? projectsBySlug.get(task.project) : undefined;
                        const noteOpen = inlineNote?.taskId === task.id;
                        return (
                          <div key={task.id} className="shutdown-risk-item">
                            <div className="row shutdown-risk-row">
                              <RiskBadge />
                              {task.blocked && <span className="blocked-chip">Blocked</span>}
                              <span className="t">{task.title}</span>
                              {pri && <span className={pri.className}>{pri.text}</span>}
                              {project && (
                                <span {...chipProps(project.color)}>
                                  {project.name}
                                </span>
                              )}
                              {task.due && (
                                <span className="due">
                                  {formatDueDate(task.due, shutdownState.date)}
                                </span>
                              )}
                              <select
                                className="input shutdown-status-select"
                                aria-label={`Status for ${task.title}`}
                                value={task.status}
                                disabled={readOnly || actionBusy}
                                onChange={(e) =>
                                  void handleRiskStatusChange(
                                    entry,
                                    e.target.value as Task["status"],
                                  )
                                }
                              >
                                <option value="todo">To do</option>
                                <option value="in_progress">In progress</option>
                              </select>
                              <button
                                type="button"
                                className="btn sm"
                                aria-expanded={noteOpen}
                                onClick={() => void handleToggleInlineNote(task.id)}
                              >
                                Note
                              </button>
                              <button
                                type="button"
                                className="btn sm"
                                disabled={readOnly || actionBusy}
                                onClick={() => void handleRiskComplete(task.id)}
                              >
                                Done
                              </button>
                            </div>

                            {noteOpen && inlineNote && (
                              <div className="shutdown-inline-note">
                                {inlineNote.loading ? (
                                  <p className="muted small">Loading note…</p>
                                ) : (
                                  <>
                                    <label
                                      htmlFor={`sd-note-${task.id}`}
                                      className="sr-only"
                                    >
                                      Note for {task.title}
                                    </label>
                                    <textarea
                                      id={`sd-note-${task.id}`}
                                      className="mono shutdown-inline-note-textarea"
                                      rows={4}
                                      value={inlineNote.text}
                                      disabled={readOnly || inlineNote.saving}
                                      placeholder="Add context or next steps…"
                                      onChange={(e) =>
                                        setInlineNote((prev) =>
                                          prev ? { ...prev, text: e.target.value } : prev,
                                        )
                                      }
                                    />
                                    {inlineNote.error && (
                                      <div className="err" role="alert">
                                        {inlineNote.error}
                                      </div>
                                    )}
                                    <div className="panel-actions">
                                      <button
                                        type="button"
                                        className="btn sm pri-b"
                                        disabled={readOnly || inlineNote.saving}
                                        onClick={() => void handleSaveInlineNote()}
                                      >
                                        {inlineNote.saving ? "Saving…" : "Save note"}
                                      </button>
                                      <button
                                        type="button"
                                        className="btn sm"
                                        onClick={() => setInlineNote(null)}
                                      >
                                        Close note
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      <div className="muted small">
                        Opening a task&apos;s note keeps this ritual open in the background.
                      </div>
                    </>
                  )}

                  {(shutdownState.dueTasks?.length ?? 0) > 0 && (() => {
                    const dueTasks = shutdownState.dueTasks ?? [];
                    const nextWorkdayDate = shutdownState.summary.nextWorkdayDate;
                    const nextWorkdayLabel = formatAbbrevDayDate(nextWorkdayDate);
                    return (
                      <div className="shutdown-due-section">
                        <div className="shutdown-due-head">
                          <p className="sd-lead">
                            You have{" "}
                            <strong>
                              {dueTasks.length} open{" "}
                              {pluralize(dueTasks.length, "due task")}
                            </strong>{" "}
                            (due today or earlier). Move them to{" "}
                            <strong>{formatLongDate(nextWorkdayDate)}</strong>, pick another date, or mark them done.
                          </p>
                          {dueTasks.length > 1 && (
                            <button
                              type="button"
                              className="btn sm"
                              disabled={readOnly || actionBusy}
                              onClick={() => void handleMoveAllDueToNextWorkday()}
                            >
                              Move all to {nextWorkdayLabel}
                            </button>
                          )}
                        </div>

                        {dueTasks.map((entry) => {
                          const task = entry.data;
                          const pri = formatPriorityLabel(task.priority);
                          const project = task.project ? projectsBySlug.get(task.project) : undefined;
                          return (
                            <div key={task.id} className="shutdown-risk-item">
                              <div className="row shutdown-risk-row">
                                {task.risk && <RiskBadge />}
                                {task.blocked && <span className="blocked-chip">Blocked</span>}
                                <span className="t">{task.title}</span>
                                {pri && <span className={pri.className}>{pri.text}</span>}
                                {project && (
                                  <span {...chipProps(project.color)}>
                                    {project.name}
                                  </span>
                                )}
                                {task.due && (
                                  <span className="due">
                                    {formatDueDate(task.due, shutdownState.date)}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={readOnly || actionBusy}
                                  onClick={() =>
                                    void handleDueTaskReschedule(entry, nextWorkdayDate)
                                  }
                                >
                                  Move to {nextWorkdayLabel}
                                </button>
                                <DateField
                                  className="input shutdown-due-date"
                                  aria-label={`Due date for ${task.title}`}
                                  value={task.due ?? ""}
                                  disabled={readOnly || actionBusy}
                                  onChange={(nextDue) =>
                                    void handleDueTaskReschedule(entry, nextDue || undefined)
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={readOnly || actionBusy}
                                  onClick={() => void handleDueTaskReschedule(entry, undefined)}
                                >
                                  Clear
                                </button>
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={readOnly || actionBusy}
                                  onClick={() => void handleRiskComplete(task.id)}
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {activeStep === 2 && (
                <div className="shutdown-step-content">
                  <p className="sd-lead">
                    Capture loose thoughts and leave breadcrumbs for the next day&apos;s start.
                  </p>
                  {breadcrumbWarned && (
                    <div className="warn" role="status">
                      No breadcrumbs yet. Next day starts cold.
                    </div>
                  )}
                  {dayLogQuery.isLoading || !editorInitialData || !activeDate ? (
                    <p className="muted">Loading day log…</p>
                  ) : (
                    <DayLogEditor
                      date={activeDate}
                      initialData={editorInitialData}
                      draft={draft}
                      onDraftChange={setDraft}
                      onSavedDoc={handleSavedDoc}
                      onConflict={handleConflict}
                      conflictDoc={conflictDoc}
                      onResolveReload={handleResolveReload}
                      onResolveKeepMine={handleResolveKeepMine}
                      saveRef={saveRef}
                      onDirtyChange={setIsDirty}
                      readOnly={readOnly}
                      people={activePeople}
                    />
                  )}
                </div>
              )}

              {activeStep === 3 && (
                <div className="shutdown-step-content">
                  <p className="sd-lead">
                    Review today&apos;s summary and close the workday when you&apos;re ready.
                  </p>
                  {renderStatsGrid(shutdownState)}
                  {renderChecklist(shutdownState.dayState.shutdown.checklist)}
                </div>
              )}
            </div>

            <div className="shutdown-footer">
              <span className="muted small">
                Step {activeStep} of 3 · progress is saved in day-state.json
              </span>
              <span className="shutdown-footer-spacer" />

              <button
                type="button"
                className="btn"
                disabled={activeStep === 1 || actionBusy}
                onClick={() => {
                  setActionError(null);
                  setBreadcrumbWarned(false);
                  setActiveStep((prev) => (prev > 1 ? ((prev - 1) as ShutdownStep) : prev));
                }}
              >
                Back
              </button>

              {activeStep === 1 && (
                <button
                  type="button"
                  className="btn pri-b sd-primary"
                  disabled={actionBusy}
                  onClick={() => void handleStep1Next()}
                >
                  Next: Day log
                </button>
              )}

              {activeStep === 2 && (
                <button
                  type="button"
                  className="btn pri-b sd-primary"
                  disabled={actionBusy || Boolean(conflictDoc)}
                  onClick={() => void handleStep2Next()}
                >
                  {breadcrumbWarned ? "Continue anyway" : "Next: Shut down"}
                </button>
              )}

              {activeStep === 3 && (
                <button
                  type="button"
                  className="btn pri-b sd-primary"
                  disabled={readOnly || actionBusy}
                  onClick={() => void handleCompleteWorkday()}
                >
                  Close the workday
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {isClosed && celebration && (
        <DayCloseCelebration
          key={celebration.runId}
          kind={celebration.kind}
          onComplete={() => setCelebration(null)}
        />
      )}
    </div>
  );
}
