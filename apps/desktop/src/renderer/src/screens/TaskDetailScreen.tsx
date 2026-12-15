import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import type {
  ChannelMap,
  Initiative,
  Person,
  Project,
  Task,
  WithEtag,
} from "../api/types";
import {
  queryKeys,
  useClock,
  useInitiatives,
  useMeta,
  usePeople,
  useProjects,
  useTask,
  useTaskNote,
  useTasks,
} from "../api/queries";
import { ConflictBanner } from "../components/ConflictBanner";
import { DateField } from "../components/DateField";
import { DependencyBadge } from "../components/DependencyBadge";
import { BackLink, useBackNavigation } from "../components/NavigationHistory";
import { PriorityPicker } from "../components/PriorityPicker";
import { RiskBadge } from "../components/RiskBadge";
import { ExternalTicketChip } from "../components/TaskLinksBadges";
import {
  formatErrorMessage,
  formatShortDayDate,
  formatTimeInZone,
  getErrorCode,
} from "../utils/date";
import {
  detectExternalFromUrl,
  formatLinkHost,
  formatLinkLabel,
  isValidHttpsUrlClient,
} from "../utils/links";
import { renderSafeMarkdown } from "../utils/markdown";
import { avatarProps, dotProps } from "../utils/ui";

type TaskStatus = Task["status"];
type Subtask = Task["subtasks"][number];
type UpdateTaskPatch = ChannelMap["tasks:update"]["args"][1];
type MarkdownDoc = ChannelMap["tasks:note:get"]["result"];
type NoteMode = "edit" | "preview";
type NoteStatus = "Saved" | "Saving…" | "Unsaved" | "Conflict";

interface TaskConflictState {
  action: "update" | "remove";
  patch?: UpdateTaskPatch;
  current?: WithEtag<Task>;
  message: string;
}

const TASK_STATUS_BUTTONS: readonly { value: TaskStatus; label: string }[] = [
  { value: "todo", label: "TODO" },
  { value: "in_progress", label: "IN PROGRESS" },
  { value: "done", label: "DONE" },
] as const;

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatTimestamp(iso: string, timezone?: string): string {
  const datePart = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return iso;
  }
  return `${formatShortDayDate(datePart)}, ${formatTimeInZone(iso, timezone)}`;
}

function extractTaskConflict(err: unknown): WithEtag<Task> | undefined {
  if (!err || typeof err !== "object" || !("current" in err)) return undefined;
  const current = (err as { current?: unknown }).current;
  if (!current || typeof current !== "object") return undefined;
  const obj = current as Record<string, unknown>;
  if (
    typeof obj.etag === "string" &&
    obj.data &&
    typeof obj.data === "object"
  ) {
    return current as WithEtag<Task>;
  }
  return undefined;
}

function extractNoteConflict(err: unknown): MarkdownDoc | undefined {
  if (!err || typeof err !== "object" || !("current" in err)) return undefined;
  const current = (err as { current?: unknown }).current;
  if (!current || typeof current !== "object") return undefined;
  const obj = current as Record<string, unknown>;
  if (typeof obj.text === "string" && typeof obj.exists === "boolean") {
    return current as MarkdownDoc;
  }
  return undefined;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "?";
  return parts[0][0].toUpperCase();
}

function wouldCreateCycle(
  taskId: string,
  candidateDepId: string,
  tasksById: ReadonlyMap<string, Task>,
): boolean {
  if (candidateDepId === taskId) return true;
  const visited = new Set<string>();
  const stack = [candidateDepId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === taskId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const deps = tasksById.get(cur)?.dependsOn;
    if (deps) {
      for (const d of deps) {
        if (!visited.has(d)) stack.push(d);
      }
    }
  }
  return false;
}

export interface TaskDetailModalProps {
  taskId: string;
  onClose: () => void;
}

interface TaskDetailViewProps {
  id: string | undefined;
  modal?: boolean;
  onClose?: () => void;
}

/** Full task editor with notes, subtasks, metadata controls, and conflict recovery. */
function TaskDetailView({ id, modal = false, onClose }: TaskDetailViewProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const taskQuery = useTask(id);
  const noteQuery = useTaskNote(id);
  const projectsQuery = useProjects();
  const initiativesQuery = useInitiatives();
  const peopleQuery = usePeople();
  const allTasksQuery = useTasks({ includeDone: true, includeArchived: true });

  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);
  const today = clockQuery.data?.today ?? meta?.today;
  const nextDay =
    clockQuery.data?.nextWorkday ?? (today ? addDays(today, 1) : undefined);
  const timezone = meta?.config?.timezone;

  const taskEntry = taskQuery.data;
  const task = taskEntry?.data;
  const taskEtag = taskEntry?.etag;

  const [titleDraft, setTitleDraft] = useState("");
  const syncedTitleRef = useRef<string | null>(null);
  const [taskConflict, setTaskConflict] = useState<TaskConflictState | null>(
    null,
  );
  const [taskError, setTaskError] = useState<string | null>(null);

  const [noteMode, setNoteMode] = useState<NoteMode>("preview");
  const [noteDraft, setNoteDraft] = useState("");
  const [noteEtag, setNoteEtag] = useState<string | undefined>(undefined);
  const [noteStatus, setNoteStatus] = useState<NoteStatus>("Saved");
  const [noteConflict, setNoteConflict] = useState<MarkdownDoc | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteDirtyRef = useRef(false);
  const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteConflictRef = useRef<MarkdownDoc | null>(null);
  noteConflictRef.current = noteConflict;

  const [addingSubtask, setAddingSubtask] = useState(false);
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const [tab, setTab] = useState<"details" | "related">("details");
  const [editingExternal, setEditingExternal] = useState(false);
  const [extUrlDraft, setExtUrlDraft] = useState("");
  const [extProviderDraft, setExtProviderDraft] = useState("jira");
  const [extKeyDraft, setExtKeyDraft] = useState("");
  const [extError, setExtError] = useState<string | null>(null);
  const [addingLink, setAddingLink] = useState(false);
  const [linkUrlDraft, setLinkUrlDraft] = useState("");
  const [linkLabelDraft, setLinkLabelDraft] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Reset local state when navigating between tasks.
  useEffect(() => {
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    syncedTitleRef.current = null;
    setTitleDraft("");
    setTaskConflict(null);
    setTaskError(null);
    setNoteMode("preview");
    setNoteDraft("");
    setNoteEtag(undefined);
    setNoteStatus("Saved");
    setNoteConflict(null);
    setNoteError(null);
    noteDirtyRef.current = false;
    setAddingSubtask(false);
    setSubtaskDraft("");
    setEditingExternal(false);
    setExtUrlDraft("");
    setExtProviderDraft("jira");
    setExtKeyDraft("");
    setExtError(null);
    setAddingLink(false);
    setLinkUrlDraft("");
    setLinkLabelDraft("");
    setLinkError(null);
    setConfirmingDelete(false);
  }, [id]);

  // Clear pending autosave timer on unmount.
  useEffect(() => {
    return () => {
      if (noteTimerRef.current) {
        clearTimeout(noteTimerRef.current);
      }
    };
  }, []);

  // Sync task title draft when task loads or updates cleanly without a conflict.
  useEffect(() => {
    if (!task) return;
    if (taskConflict) return;
    if (syncedTitleRef.current === task.title) return;
    if (
      syncedTitleRef.current === null ||
      titleDraft === syncedTitleRef.current
    ) {
      setTitleDraft(task.title);
      syncedTitleRef.current = task.title;
    }
  }, [task, taskConflict, titleDraft]);

  // Sync note draft from query when user has no unsaved edits or active conflict.
  useEffect(() => {
    const doc = noteQuery.data;
    if (!doc) return;
    if (noteDirtyRef.current || noteConflictRef.current) return;
    setNoteDraft(doc.text);
    setNoteEtag(doc.etag);
    setNoteStatus("Saved");
  }, [noteQuery.data]);

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const entry of projectsQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [projectsQuery.data]);

  const activeProjects = useMemo(
    () =>
      (projectsQuery.data ?? [])
        .map((entry) => entry.data)
        .filter((p) => !p.archived),
    [projectsQuery.data],
  );

  const activeInitiatives = useMemo(() => {
    const list: Initiative[] = [];
    for (const entry of initiativesQuery.data ?? []) {
      if (!entry.data.archived) {
        list.push(entry.data);
      }
    }
    return list;
  }, [initiativesQuery.data]);

  const peopleBySlug = useMemo(() => {
    const map = new Map<string, Person>();
    for (const entry of peopleQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [peopleQuery.data]);

  const allTasksById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const entry of allTasksQuery.data ?? []) {
      map.set(entry.data.id, entry.data);
    }
    if (task) {
      map.set(task.id, task);
    }
    return map;
  }, [allTasksQuery.data, task]);

  const blockingTasks = useMemo(() => {
    if (!task) return [];
    const list: Task[] = [];
    for (const other of allTasksById.values()) {
      if (other.id !== task.id && other.dependsOn?.includes(task.id)) {
        list.push(other);
      }
    }
    return list.sort((a, b) => a.title.localeCompare(b.title));
  }, [allTasksById, task]);

  const availableDependencies = useMemo(() => {
    if (!task) return [];
    const existing = new Set(task.dependsOn ?? []);
    const list: Task[] = [];
    for (const candidate of allTasksById.values()) {
      if (candidate.id === task.id) continue;
      if (candidate.archived) continue;
      if (existing.has(candidate.id)) continue;
      if (wouldCreateCycle(task.id, candidate.id, allTasksById)) continue;
      list.push(candidate);
    }
    return list.sort((a, b) => {
      if ((a.status === "done") !== (b.status === "done")) {
        return a.status === "done" ? 1 : -1;
      }
      return a.title.localeCompare(b.title);
    });
  }, [allTasksById, task]);

  const activePeople = useMemo(
    () =>
      (peopleQuery.data ?? [])
        .map((entry) => entry.data)
        .filter((p) => !p.archived),
    [peopleQuery.data],
  );

  const invalidateTaskRelated = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const updateMutation = useMutation({
    mutationFn: ({
      patch,
      etag,
    }: {
      patch: UpdateTaskPatch;
      etag: string;
      closeOnSuccess?: boolean;
    }) => window.intheloop.tasks.update(id!, patch, etag),
    onSuccess: (updated, variables) => {
      setTaskError(null);
      setTaskConflict(null);
      syncedTitleRef.current = updated.data.title;
      setTitleDraft(updated.data.title);
      queryClient.setQueryData(queryKeys.task(id), updated);
      invalidateTaskRelated();
      if (modal && onClose && variables.closeOnSuccess) {
        onClose();
      }
    },
    onError: (err, variables) => {
      if (getErrorCode(err) === "conflict") {
        setTaskError(null);
        setTaskConflict({
          action: "update",
          patch: variables.patch,
          current: extractTaskConflict(err),
          message: formatErrorMessage(err),
        });
      } else {
        setTaskError(formatErrorMessage(err));
      }
    },
  });

  const project = task?.project ? projectsBySlug.get(task.project) : undefined;
  const fallbackBackPath = task?.project ? `/projects/${task.project}` : "/";
  const fallbackBackLabel = task?.project
    ? `Back to ${project?.name ?? task.project}`
    : "Back to My Day";
  const backTarget = useBackNavigation({
    to: fallbackBackPath,
    label: fallbackBackLabel,
  });

  const removeMutation = useMutation({
    mutationFn: ({ etag }: { etag: string }) =>
      window.intheloop.tasks.remove(id!, etag),
    onSuccess: () => {
      setTaskError(null);
      setTaskConflict(null);
      invalidateTaskRelated();
      if (modal && onClose) {
        onClose();
      } else {
        navigate(backTarget.to, { replace: true });
      }
    },
    onError: (err) => {
      if (getErrorCode(err) === "conflict") {
        setConfirmingDelete(false);
        setTaskError(null);
        setTaskConflict({
          action: "remove",
          current: extractTaskConflict(err),
          message: formatErrorMessage(err),
        });
      } else {
        setTaskError(formatErrorMessage(err));
      }
    },
  });

  const saveNote = useCallback(
    async (textToSave: string, etagToUse?: string) => {
      if (!id || readOnly) return;
      setNoteError(null);
      setNoteStatus("Saving…");
      try {
        const saved = await window.intheloop.tasks.note.save(
          id,
          textToSave,
          etagToUse,
        );
        setNoteEtag(saved.etag);
        setNoteConflict(null);
        noteDirtyRef.current = false;
        setNoteStatus("Saved");
        queryClient.setQueryData(queryKeys.taskNote(id), saved);
      } catch (err) {
        if (getErrorCode(err) === "conflict") {
          setNoteStatus("Conflict");
          setNoteConflict(
            extractNoteConflict(err) ?? { text: "", exists: false },
          );
        } else {
          setNoteStatus("Unsaved");
          setNoteError(formatErrorMessage(err));
        }
      }
    },
    [id, queryClient, readOnly],
  );

  const flushPendingEdits = useCallback(() => {
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
      if (!readOnly && !noteConflictRef.current && noteDirtyRef.current) {
        void saveNote(noteDraft, noteEtag);
      }
    }
    if (task && taskEtag && !readOnly && !taskConflict) {
      const trimmed = titleDraft.trim();
      if (trimmed && trimmed !== task.title) {
        updateMutation.mutate({ patch: { title: trimmed }, etag: taskEtag });
      }
    }
  }, [
    noteDraft,
    noteEtag,
    readOnly,
    saveNote,
    task,
    taskConflict,
    taskEtag,
    titleDraft,
    updateMutation,
  ]);

  const requestClose = useCallback(() => {
    flushPendingEdits();
    onClose?.();
  }, [flushPendingEdits, onClose]);

  useEffect(() => {
    if (!modal || !onClose) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (confirmingDelete) {
        e.preventDefault();
        setConfirmingDelete(false);
        return;
      }
      e.preventDefault();
      requestClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmingDelete, modal, onClose, requestClose]);

  const stamps = task ? (
    <span className="td-stamps muted small">
      <span>Created {formatTimestamp(task.createdAt, timezone)}</span>
      <span>
        {task.completedAt
          ? `Completed ${formatTimestamp(task.completedAt, timezone)}`
          : "Not completed"}
      </span>
    </span>
  ) : null;

  const deleteControl = task ? (
    confirmingDelete ? (
      <span className="td-delete-confirm">
        <span className="small" style={{ fontWeight: 600 }}>
          Permanently delete this task?
        </span>
        <button
          type="button"
          className="btn sm danger"
          disabled={readOnly || removeMutation.isPending}
          onClick={() => {
            if (taskEtag) removeMutation.mutate({ etag: taskEtag });
          }}
        >
          Confirm delete
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={removeMutation.isPending}
          onClick={() => setConfirmingDelete(false)}
        >
          Cancel
        </button>
      </span>
    ) : (
      <button
        type="button"
        className="btn sm danger td-trash"
        aria-label="Delete task"
        title="Delete task"
        disabled={readOnly || removeMutation.isPending}
        onClick={() => setConfirmingDelete(true)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
          <path d="M10 11v6M14 11v6" />
        </svg>
      </button>
    )
  ) : null;

  const wrapModal = (content: ReactNode, dialogLabel: string) => {
    if (!modal) return content;
    return (
      <div
        className="modal-backdrop task-detail-modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            requestClose();
          }
        }}
      >
        <div
          className="modal-dialog task-detail-modal"
          role="dialog"
          aria-modal="true"
          aria-label={dialogLabel}
        >
          <div className="task-detail-modal-head">
            <div className="task-detail-modal-meta">
              {project ? (
                <span className="task-detail-modal-context">
                  <span {...dotProps(project.color)} aria-hidden="true" />
                  <span>{project.name}</span>
                </span>
              ) : (
                <span className="task-detail-modal-context muted">
                  Task details
                </span>
              )}
              {task && <span className="mono muted small">{task.id}</span>}
            </div>
            <div className="task-detail-modal-actions">
              {stamps}
              {deleteControl}
              <button
                type="button"
                className="btn sm"
                aria-label="Close task dialog"
                title="Close (Esc)"
                onClick={requestClose}
              >
                ×
              </button>
            </div>
          </div>
          <div className="task-detail-modal-body">{content}</div>
        </div>
      </div>
    );
  };

  if (taskQuery.isLoading) {
    return wrapModal(
      <main className="single-col">
        <p className="muted">Loading task…</p>
      </main>,
      "Loading task",
    );
  }

  if (taskQuery.isError || !task || !taskEtag) {
    return wrapModal(
      <main className="single-col">
        <div className="card">
          <h1>Task not found</h1>
          <p className="muted">
            {taskQuery.isError
              ? formatErrorMessage(taskQuery.error)
              : `No task matching ${id ?? ""} exists in this data folder.`}
          </p>
          <div>
            {modal && onClose ? (
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
            ) : (
              <BackLink className="btn" />
            )}
          </div>
        </div>
      </main>,
      "Task not found",
    );
  }

  const doneSubtasks = task.subtasks.filter((s) => s.done).length;

  const applyUpdate = (
    patch: UpdateTaskPatch,
    options?: { closeOnSuccess?: boolean },
  ) => {
    if (readOnly || !taskEtag) return;
    updateMutation.mutate({
      patch,
      etag: taskEtag,
      closeOnSuccess: options?.closeOnSuccess,
    });
  };

  const addDependency = (depId: string) => {
    if (!depId || readOnly || !taskEtag) return;
    const current = task.dependsOn ?? [];
    if (current.includes(depId)) return;
    applyUpdate({ dependsOn: [...current, depId] });
  };

  const removeDependency = (depId: string) => {
    if (readOnly || !taskEtag) return;
    const current = task.dependsOn ?? [];
    const next = current.filter((d) => d !== depId);
    applyUpdate({ dependsOn: next });
  };

  const openExternalEditor = () => {
    if (readOnly) return;
    setExtUrlDraft(task.external?.url ?? "");
    setExtProviderDraft(task.external?.provider ?? "jira");
    setExtKeyDraft(task.external?.key ?? "");
    setExtError(null);
    setEditingExternal(true);
  };

  const handleExtUrlChange = (nextUrl: string) => {
    setExtUrlDraft(nextUrl);
    setExtError(null);
    const detected = detectExternalFromUrl(nextUrl);
    if (detected) {
      if (detected.provider) {
        setExtProviderDraft(detected.provider);
      }
      if (
        detected.key &&
        (!extKeyDraft.trim() || extKeyDraft === task.external?.key)
      ) {
        setExtKeyDraft(detected.key);
      }
    }
  };

  const saveExternalTicket = () => {
    if (readOnly || !taskEtag) return;
    const url = extUrlDraft.trim();
    const provider = extProviderDraft.trim().toLowerCase();
    const key = extKeyDraft.trim();

    if (!isValidHttpsUrlClient(url)) {
      setExtError("Enter a valid https:// URL.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(provider)) {
      setExtError(
        "Provider must be lowercase letters, digits, or hyphens (e.g. jira).",
      );
      return;
    }
    if (!key || [...key].length > 64 || /[\r\n]/.test(key)) {
      setExtError("Enter a ticket key (1–64 characters, e.g. PROJ-142).");
      return;
    }
    setExtError(null);
    applyUpdate({ external: { provider, key, url } });
    setEditingExternal(false);
  };

  const clearExternalTicket = () => {
    if (readOnly || !taskEtag) return;
    setExtError(null);
    setEditingExternal(false);
    applyUpdate({ external: undefined });
  };

  const addReferenceLink = () => {
    if (readOnly || !taskEtag) return;
    const url = linkUrlDraft.trim();
    const label = linkLabelDraft.trim();
    if (!isValidHttpsUrlClient(url)) {
      setLinkError("Enter a valid https:// URL.");
      return;
    }
    if (label && ([...label].length > 120 || /[\r\n]/.test(label))) {
      setLinkError("Label must be a single line of at most 120 characters.");
      return;
    }
    const current = task.links ?? [];
    if (current.some((l) => l.url === url)) {
      setLinkError("This URL is already linked on this task.");
      return;
    }
    setLinkError(null);
    applyUpdate({
      links: [...current, { url, ...(label ? { label } : {}) }],
    });
    setLinkUrlDraft("");
    setLinkLabelDraft("");
    setAddingLink(false);
  };

  const removeReferenceLink = (url: string) => {
    if (readOnly || !taskEtag) return;
    const current = task.links ?? [];
    applyUpdate({ links: current.filter((l) => l.url !== url) });
  };

  const commitTitleDraft = () => {
    if (readOnly || !taskEtag) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(task.title);
      return;
    }
    if (trimmed === task.title) {
      setTitleDraft(task.title);
      return;
    }
    applyUpdate({ title: trimmed });
  };

  const handleTitleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitTitleDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setTitleDraft(task.title);
      e.currentTarget.blur();
    }
  };

  const handleTaskConflictReload = () => {
    const current = taskConflict?.current;
    setTaskConflict(null);
    setTaskError(null);
    if (current) {
      syncedTitleRef.current = current.data.title;
      setTitleDraft(current.data.title);
      queryClient.setQueryData(queryKeys.task(id), current);
    } else {
      syncedTitleRef.current = task.title;
      setTitleDraft(task.title);
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.task(id) });
  };

  const handleTaskConflictKeepMine = () => {
    if (!taskConflict) return;
    const nextEtag = taskConflict.current?.etag;
    if (!nextEtag) {
      setTaskError("This task no longer exists on disk.");
      setTaskConflict(null);
      return;
    }
    if (taskConflict.action === "remove") {
      removeMutation.mutate({ etag: nextEtag });
      return;
    }
    if (taskConflict.patch) {
      updateMutation.mutate({ patch: taskConflict.patch, etag: nextEtag });
    }
  };

  const handleNoteChange = (nextValue: string) => {
    setNoteDraft(nextValue);
    noteDirtyRef.current = true;
    setNoteError(null);
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    if (noteConflict || readOnly) return;
    setNoteStatus("Unsaved");
    noteTimerRef.current = setTimeout(() => {
      noteTimerRef.current = null;
      void saveNote(nextValue, noteEtag);
    }, 1000);
  };

  const handleNoteKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (noteTimerRef.current) {
        clearTimeout(noteTimerRef.current);
        noteTimerRef.current = null;
      }
      if (!readOnly && !noteConflict) {
        void saveNote(noteDraft, noteEtag);
      }
    }
  };

  const handleNoteReload = () => {
    const current = noteConflict;
    setNoteConflict(null);
    setNoteError(null);
    noteDirtyRef.current = false;
    if (current) {
      setNoteDraft(current.text);
      setNoteEtag(current.etag);
      queryClient.setQueryData(queryKeys.taskNote(id), current);
    }
    setNoteStatus("Saved");
    void queryClient.invalidateQueries({ queryKey: queryKeys.taskNote(id) });
  };

  const handleNoteKeepMine = () => {
    const etagToUse = noteConflict?.etag;
    void saveNote(noteDraft, etagToUse);
  };

  const handleNoteCopy = () => {
    void navigator.clipboard?.writeText(noteDraft);
  };

  const toggleSubtask = (index: number) => {
    const nextSubtasks: Subtask[] = task.subtasks.map((s, idx) =>
      idx === index ? { ...s, done: !s.done } : s,
    );
    applyUpdate({ subtasks: nextSubtasks });
  };

  const removeSubtask = (index: number) => {
    const nextSubtasks = task.subtasks.filter((_, idx) => idx !== index);
    applyUpdate({ subtasks: nextSubtasks });
  };

  const handleAddSubtask = (e: FormEvent) => {
    e.preventDefault();
    const title = subtaskDraft.trim();
    if (!title || readOnly) return;
    const nextSubtasks: Subtask[] = [...task.subtasks, { title, done: false }];
    setSubtaskDraft("");
    setAddingSubtask(false);
    applyUpdate({ subtasks: nextSubtasks });
  };

  const handleRemovePerson = (personSlug: string) => {
    applyUpdate({ people: task.people.filter((p) => p !== personSlug) });
  };

  const handleAddPerson = (personSlug: string) => {
    if (!personSlug || task.people.includes(personSlug)) return;
    applyUpdate({ people: [...task.people, personSlug] });
  };

  const availablePeopleToAdd = activePeople.filter(
    (p) => !task.people.includes(p.slug),
  );
  const waitingOnArchived =
    task.waitingOn && !activePeople.some((p) => p.slug === task.waitingOn)
      ? peopleBySlug.get(task.waitingOn)
      : undefined;
  const projectArchived =
    task.project && !activeProjects.some((p) => p.slug === task.project)
      ? projectsBySlug.get(task.project)
      : undefined;
  const initiativeArchived =
    task.initiative &&
    !activeInitiatives.some((init) => init.slug === task.initiative)
      ? (initiativesQuery.data ?? []).find(
          (entry) => entry.data.slug === task.initiative,
        )?.data
      : undefined;

  const Shell = modal ? "div" : "main";

  return wrapModal(
    <>
      {!modal && (
        <nav className="task-detail-breadcrumb" aria-label="Breadcrumb">
          <BackLink
            fallbackTo={fallbackBackPath}
            fallbackLabel={fallbackBackLabel}
          />
          <span className="muted" aria-hidden="true">
            /
          </span>
          <span>{task.title}</span>
        </nav>
      )}

      <Shell className={modal ? "task-detail-modal-grid" : undefined}>
        <section className="mainc">
          <h1 className="sr-only">{task.title}</h1>
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <input
              type="text"
              aria-label="Task title"
              value={titleDraft}
              disabled={readOnly}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitleDraft}
              onKeyDown={handleTitleKeyDown}
              style={{
                flex: 1,
                minWidth: 0,
                border: "1px solid transparent",
                borderRadius: "8px",
                background: "transparent",
                padding: "4px 8px",
                fontSize: "28px",
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            />
          </div>

          {(task.archived ||
            task.risk ||
            task.blocked ||
            task.external ||
            (task.dependsOn && task.dependsOn.length > 0) ||
            task.source?.kind === "day_log" ||
            (task.status !== "done" && !task.project)) && (
            <div
              style={{
                display: "flex",
                gap: "8px",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              {task.archived && <span className="chip c-gray">Archived</span>}
              {task.status !== "done" && !task.project && (
                <span className="chip c-gray">Triage</span>
              )}
              {task.risk && <RiskBadge />}
              {task.blocked && <span className="blocked-chip">Blocked</span>}
              <ExternalTicketChip external={task.external} />
              <DependencyBadge task={task} tasksById={allTasksById} />
              {task.source?.kind === "day_log" && (
                <span className="muted small">
                  Created from day log, {formatShortDayDate(task.source.date)}
                </span>
              )}
            </div>
          )}

          {taskConflict && (
            <ConflictBanner
              message="Another process updated this task."
              onReload={handleTaskConflictReload}
              onKeepMine={handleTaskConflictKeepMine}
              busy={updateMutation.isPending || removeMutation.isPending}
            />
          )}

          {taskError && (
            <div className="err" role="alert">
              {taskError}
            </div>
          )}

          <div className="td-tabs" role="tablist" aria-label="Task sections">
            <button
              type="button"
              role="tab"
              id="td-tab-details"
              aria-selected={tab === "details"}
              className={tab === "details" ? "td-tab on" : "td-tab"}
              onClick={() => setTab("details")}
            >
              Details
            </button>
            <button
              type="button"
              role="tab"
              id="td-tab-related"
              aria-selected={tab === "related"}
              className={tab === "related" ? "td-tab on" : "td-tab"}
              onClick={() => setTab("related")}
            >
              Subtasks, dependencies &amp; links
            </button>
          </div>

          {tab === "details" && (
            <div className="card">
              <div className="card-head">
                <span className="flabel">Notes</span>
                <div className="seg" role="group" aria-label="Notes view">
                  <button
                    type="button"
                    className={`seg-btn${noteMode === "preview" ? " on" : ""}`}
                    aria-pressed={noteMode === "preview"}
                    onClick={() => setNoteMode("preview")}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    className={`seg-btn${noteMode === "edit" ? " on" : noteMode === "preview" ? " cta" : ""}`}
                    aria-pressed={noteMode === "edit"}
                    onClick={() => setNoteMode("edit")}
                  >
                    Edit
                  </button>
                </div>
              </div>

              {noteConflict && (
                <ConflictBanner
                  message="This note changed on disk."
                  onReload={handleNoteReload}
                  onKeepMine={handleNoteKeepMine}
                  onCopyText={handleNoteCopy}
                  busy={noteStatus === "Saving…"}
                />
              )}

              {noteError && (
                <div className="err" role="alert">
                  {noteError}
                </div>
              )}

              {noteMode === "edit" ? (
                <div className="field">
                  <label htmlFor="task-note-editor" className="sr-only">
                    Task notes
                  </label>
                  <textarea
                    id="task-note-editor"
                    className="mono input"
                    rows={10}
                    value={noteDraft}
                    disabled={readOnly}
                    placeholder="Write task notes in Markdown…"
                    onChange={(e) => handleNoteChange(e.target.value)}
                    onKeyDown={handleNoteKeyDown}
                    style={{
                      minHeight: "200px",
                      padding: "12px",
                      resize: "vertical",
                      lineHeight: 1.55,
                      fontVariantLigatures: "none",
                    }}
                  />
                </div>
              ) : noteDraft.trim().length > 0 ? (
                <div
                  className="md-preview"
                  dangerouslySetInnerHTML={{
                    __html: renderSafeMarkdown(noteDraft),
                  }}
                />
              ) : (
                <p className="muted">No notes yet.</p>
              )}

              <div
                className="muted small"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span className="mono">tasks/{task.id}.md</span>
                <span>{noteStatus}</span>
              </div>
              {noteMode === "edit" && (
                <p className="muted small" style={{ margin: 0 }}>
                  Markdown: <code>**bold**</code>, <code>*italic*</code>,{" "}
                  <code># Heading</code>, <code>- list item</code>,{" "}
                  <code>[text](https://…)</code>. Line breaks are kept; raw HTML
                  is ignored.
                </p>
              )}
            </div>
          )}

          {tab === "related" && (
            <>
              <div className="card">
                <div className="card-head">
                  <span className="flabel">Subtasks</span>
                  <span className="muted small">
                    {doneSubtasks} of {task.subtasks.length}
                  </span>
                </div>

                {task.subtasks.map((subtask, index) => (
                  <div
                    key={`${index}-${subtask.title}`}
                    className="subtask-row"
                  >
                    <input
                      type="checkbox"
                      className="cb"
                      checked={subtask.done}
                      disabled={readOnly || updateMutation.isPending}
                      aria-label={
                        subtask.done
                          ? `Mark subtask incomplete: ${subtask.title}`
                          : `Mark subtask done: ${subtask.title}`
                      }
                      onChange={() => toggleSubtask(index)}
                    />
                    <span
                      className={subtask.done ? "subtask-row-done" : undefined}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {subtask.title}
                    </span>
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Remove subtask ${subtask.title}`}
                      disabled={readOnly || updateMutation.isPending}
                      onClick={() => removeSubtask(index)}
                    >
                      ×
                    </button>
                  </div>
                ))}

                {addingSubtask ? (
                  <form className="board-add-form" onSubmit={handleAddSubtask}>
                    <label htmlFor="new-subtask-input" className="sr-only">
                      New subtask title
                    </label>
                    <input
                      id="new-subtask-input"
                      type="text"
                      className="board-add-input"
                      placeholder="Subtask title…"
                      autoFocus
                      value={subtaskDraft}
                      disabled={readOnly || updateMutation.isPending}
                      onChange={(e) => setSubtaskDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setAddingSubtask(false);
                          setSubtaskDraft("");
                        }
                      }}
                    />
                    <div className="board-add-actions">
                      <button
                        type="submit"
                        className="btn sm pri-b"
                        disabled={
                          readOnly ||
                          updateMutation.isPending ||
                          subtaskDraft.trim().length === 0
                        }
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setAddingSubtask(false);
                          setSubtaskDraft("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={readOnly}
                      onClick={() => {
                        setAddingSubtask(true);
                        setSubtaskDraft("");
                      }}
                    >
                      Add a subtask
                    </button>
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-head">
                  <span className="flabel">Dependencies</span>
                  <span className="muted small">
                    {(task.dependsOn ?? []).length} prerequisite
                    {(task.dependsOn ?? []).length === 1 ? "" : "s"}
                    {blockingTasks.length > 0
                      ? ` · blocks ${blockingTasks.length}`
                      : ""}
                  </span>
                </div>

                <div className="dep-section">
                  <span className="dep-subhead">Depends on</span>
                  {(task.dependsOn ?? []).length === 0 ? (
                    <p className="muted small" style={{ margin: 0 }}>
                      No prerequisite tasks.
                    </p>
                  ) : (
                    (task.dependsOn ?? []).map((depId) => {
                      const depTask = allTasksById.get(depId);
                      const depTitle = depTask?.title ?? depId;
                      const depDone = depTask?.status === "done";
                      return (
                        <div key={depId} className="dep-row">
                          <span
                            className={`dep-status${depDone ? " done" : ""}`}
                            role="img"
                            aria-label={depDone ? "Done" : "Open"}
                            title={depDone ? "Done" : "Open"}
                          >
                            <span aria-hidden="true">
                              {depDone ? "✓" : "○"}
                            </span>
                          </span>
                          <Link
                            to={`/tasks/${depId}`}
                            className={`dep-link${depDone ? " done" : ""}`}
                            onClick={() => {
                              if (modal && onClose) onClose();
                            }}
                          >
                            {depTitle}
                          </Link>
                          <button
                            type="button"
                            className="btn sm"
                            aria-label={`Remove dependency ${depTitle}`}
                            disabled={readOnly || updateMutation.isPending}
                            onClick={() => removeDependency(depId)}
                          >
                            ×
                          </button>
                        </div>
                      );
                    })
                  )}

                  {!readOnly && availableDependencies.length > 0 && (
                    <div className="dep-add-row">
                      <label
                        htmlFor="add-dependency-select"
                        className="sr-only"
                      >
                        Add dependency
                      </label>
                      <select
                        id="add-dependency-select"
                        className="input"
                        aria-label="Add dependency"
                        value=""
                        disabled={readOnly || updateMutation.isPending}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val) addDependency(val);
                        }}
                      >
                        <option value="">Add prerequisite task…</option>
                        {availableDependencies.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.status === "done" ? "✓ " : ""}
                            {candidate.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {blockingTasks.length > 0 && (
                  <div className="dep-section">
                    <span className="dep-subhead">Blocks</span>
                    {blockingTasks.map((dependent) => {
                      const depDone = dependent.status === "done";
                      return (
                        <div key={dependent.id} className="dep-row">
                          <span
                            className={`dep-status${depDone ? " done" : ""}`}
                            role="img"
                            aria-label={depDone ? "Done" : "Open"}
                            title={depDone ? "Done" : "Open"}
                          >
                            <span aria-hidden="true">
                              {depDone ? "✓" : "○"}
                            </span>
                          </span>
                          <Link
                            to={`/tasks/${dependent.id}`}
                            className={`dep-link${depDone ? " done" : ""}`}
                            onClick={() => {
                              if (modal && onClose) onClose();
                            }}
                          >
                            {dependent.title}
                          </Link>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-head">
                  <span className="flabel">External ticket</span>
                  {!readOnly && !editingExternal && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={updateMutation.isPending}
                      onClick={openExternalEditor}
                    >
                      {task.external ? "Edit" : "+ Link ticket"}
                    </button>
                  )}
                </div>

                {editingExternal ? (
                  <div className="ext-form">
                    <div className="ext-form-field">
                      <label htmlFor="ext-ticket-url" className="dep-subhead">
                        Ticket URL (https://)
                      </label>
                      <input
                        id="ext-ticket-url"
                        type="url"
                        className="input"
                        placeholder="https://company.atlassian.net/browse/PROJ-142"
                        value={extUrlDraft}
                        onChange={(e) => handleExtUrlChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            saveExternalTicket();
                          } else if (e.key === "Escape") {
                            setEditingExternal(false);
                            setExtError(null);
                          }
                        }}
                      />
                    </div>
                    <div className="ext-form-grid">
                      <div className="ext-form-field">
                        <label
                          htmlFor="ext-ticket-provider"
                          className="dep-subhead"
                        >
                          Provider
                        </label>
                        <input
                          id="ext-ticket-provider"
                          type="text"
                          className="input"
                          placeholder="jira"
                          value={extProviderDraft}
                          onChange={(e) => {
                            setExtProviderDraft(e.target.value);
                            setExtError(null);
                          }}
                        />
                      </div>
                      <div className="ext-form-field">
                        <label htmlFor="ext-ticket-key" className="dep-subhead">
                          Ticket key
                        </label>
                        <input
                          id="ext-ticket-key"
                          type="text"
                          className="input"
                          placeholder="PROJ-142"
                          value={extKeyDraft}
                          onChange={(e) => {
                            setExtKeyDraft(e.target.value);
                            setExtError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              saveExternalTicket();
                            }
                          }}
                        />
                      </div>
                    </div>
                    {extError && (
                      <p
                        className="field-error small"
                        role="alert"
                        style={{ margin: 0 }}
                      >
                        {extError}
                      </p>
                    )}
                    <div className="ext-form-actions">
                      <button
                        type="button"
                        className="btn primary sm"
                        disabled={updateMutation.isPending}
                        onClick={saveExternalTicket}
                      >
                        Save ticket
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setEditingExternal(false);
                          setExtError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : task.external ? (
                  <div className="ext-card-row">
                    <span className="ext-provider-tag">
                      {task.external.provider.toUpperCase()}
                    </span>
                    <ExternalTicketChip external={task.external} />
                    <span className="task-link-host">
                      {formatLinkHost(task.external.url)}
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn sm"
                        aria-label={`Unlink external ticket ${task.external.key}`}
                        disabled={updateMutation.isPending}
                        onClick={clearExternalTicket}
                      >
                        Unlink
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="muted small" style={{ margin: 0 }}>
                    No external ticket linked. Link a Jira, GitHub, or Linear
                    issue for quick access and agent sync.
                  </p>
                )}
              </div>

              <div className="card">
                <div className="card-head">
                  <span className="flabel">Links</span>
                  <span className="muted small">
                    {(task.links ?? []).length}{" "}
                    {(task.links ?? []).length === 1 ? "link" : "links"}
                  </span>
                </div>

                {(task.links ?? []).length === 0 ? (
                  <p className="muted small" style={{ margin: 0 }}>
                    No reference links yet.
                  </p>
                ) : (
                  <div className="task-links-list">
                    {(task.links ?? []).map((link) => {
                      const displayLabel = formatLinkLabel(
                        link.url,
                        link.label,
                      );
                      const host = formatLinkHost(link.url);
                      return (
                        <div key={link.url} className="task-link-row">
                          <a
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="task-link-anchor"
                            title={link.url}
                          >
                            <span className="task-link-label">
                              {displayLabel}
                            </span>
                            {host && host !== displayLabel && (
                              <span className="task-link-host">{host}</span>
                            )}
                          </a>
                          {!readOnly && (
                            <button
                              type="button"
                              className="btn sm"
                              aria-label={`Remove link ${displayLabel}`}
                              disabled={updateMutation.isPending}
                              onClick={() => removeReferenceLink(link.url)}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {addingLink ? (
                  <div className="ext-form" style={{ marginTop: "10px" }}>
                    <div className="ext-form-field">
                      <label htmlFor="ref-link-url" className="dep-subhead">
                        URL (https://)
                      </label>
                      <input
                        id="ref-link-url"
                        type="url"
                        className="input"
                        placeholder="https://example.com/spec"
                        value={linkUrlDraft}
                        onChange={(e) => {
                          setLinkUrlDraft(e.target.value);
                          setLinkError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addReferenceLink();
                          } else if (e.key === "Escape") {
                            setAddingLink(false);
                            setLinkError(null);
                          }
                        }}
                      />
                    </div>
                    <div className="ext-form-field">
                      <label htmlFor="ref-link-label" className="dep-subhead">
                        Label (optional)
                      </label>
                      <input
                        id="ref-link-label"
                        type="text"
                        className="input"
                        placeholder="Design doc, PR, Confluence page…"
                        value={linkLabelDraft}
                        onChange={(e) => {
                          setLinkLabelDraft(e.target.value);
                          setLinkError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addReferenceLink();
                          }
                        }}
                      />
                    </div>
                    {linkError && (
                      <p
                        className="field-error small"
                        role="alert"
                        style={{ margin: 0 }}
                      >
                        {linkError}
                      </p>
                    )}
                    <div className="ext-form-actions">
                      <button
                        type="button"
                        className="btn primary sm"
                        disabled={updateMutation.isPending}
                        onClick={addReferenceLink}
                      >
                        Add link
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setAddingLink(false);
                          setLinkUrlDraft("");
                          setLinkLabelDraft("");
                          setLinkError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  !readOnly && (
                    <div style={{ marginTop: "8px" }}>
                      <button
                        type="button"
                        className="btn sm"
                        disabled={updateMutation.isPending}
                        onClick={() => {
                          setAddingLink(true);
                          setLinkUrlDraft("");
                          setLinkLabelDraft("");
                          setLinkError(null);
                        }}
                      >
                        + Add link
                      </button>
                    </div>
                  )
                )}
              </div>
            </>
          )}
        </section>

        {tab === "details" && (
          <aside className="aside">
            <div className="card" style={{ gap: "16px" }}>
              <div className="field">
                <span id="task-status-label" className="flabel">
                  Status
                </span>
                <div
                  className="status-btn-group"
                  role="group"
                  aria-labelledby="task-status-label"
                >
                  {TASK_STATUS_BUTTONS.map((option) => {
                    const active = task.status === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className={`status-btn status-btn-${option.value}${active ? " on" : ""}`}
                        aria-pressed={active}
                        disabled={readOnly || updateMutation.isPending}
                        onClick={() => {
                          if (!active) applyUpdate({ status: option.value });
                        }}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field">
                <label htmlFor="task-due">Due</label>
                <DateField
                  id="task-due"
                  value={task.due ?? ""}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(v) => applyUpdate({ due: v || undefined })}
                />
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={readOnly || !today || updateMutation.isPending}
                    onClick={() => today && applyUpdate({ due: today })}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={readOnly || !nextDay || updateMutation.isPending}
                    onClick={() => nextDay && applyUpdate({ due: nextDay })}
                  >
                    Next day
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={readOnly || !task.due || updateMutation.isPending}
                    onClick={() => applyUpdate({ due: undefined })}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="task-priority">Priority</label>
                <PriorityPicker
                  id="task-priority"
                  value={task.priority}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(priority) => applyUpdate({ priority })}
                />
              </div>

              <div className="flag-buttons">
                <button
                  type="button"
                  aria-pressed={task.risk}
                  className={`flag-btn flag-risk${task.risk ? " on" : ""}`}
                  disabled={readOnly || updateMutation.isPending}
                  onClick={() => applyUpdate({ risk: !task.risk })}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
                  </svg>
                  <span>Risk</span>
                </button>
                <button
                  type="button"
                  aria-pressed={Boolean(task.blocked)}
                  className={`flag-btn flag-blocked${task.blocked ? " on" : ""}`}
                  disabled={readOnly || updateMutation.isPending}
                  onClick={() =>
                    applyUpdate({ blocked: task.blocked ? undefined : true })
                  }
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M5.6 5.6l12.8 12.8" />
                  </svg>
                  <span>Blocked</span>
                </button>
              </div>

              <div className="field">
                <label htmlFor="task-project">Project</label>
                <select
                  id="task-project"
                  className="input"
                  value={task.project ?? ""}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(e) => applyUpdate({ project: e.target.value })}
                >
                  {!task.project && (
                    <option value="" disabled>
                      Choose a project…
                    </option>
                  )}
                  {activeProjects.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                  {task.project &&
                    !activeProjects.some((p) => p.slug === task.project) && (
                      <option value={task.project}>
                        {projectArchived?.name ?? task.project}
                      </option>
                    )}
                </select>
              </div>

              <div className="field">
                <label htmlFor="task-initiative">Initiative</label>
                <select
                  id="task-initiative"
                  className="input"
                  value={task.initiative ?? ""}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(e) =>
                    applyUpdate({ initiative: e.target.value || undefined })
                  }
                >
                  <option value="">None</option>
                  {activeInitiatives.map((init) => (
                    <option key={init.slug} value={init.slug}>
                      {init.name}
                    </option>
                  ))}
                  {task.initiative &&
                    !activeInitiatives.some(
                      (init) => init.slug === task.initiative,
                    ) && (
                      <option value={task.initiative}>
                        {initiativeArchived?.name ?? task.initiative}
                      </option>
                    )}
                </select>
              </div>

              <div className="field">
                <label htmlFor="task-add-person">People</label>
                {task.people.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      gap: "8px",
                      flexWrap: "wrap",
                      alignItems: "center",
                    }}
                  >
                    {task.people.map((personSlug) => {
                      const person = peopleBySlug.get(personSlug);
                      const name = person?.name ?? personSlug;
                      const av = avatarProps(personSlug, person?.color);
                      return (
                        <span
                          key={personSlug}
                          className="chip c-gray"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          <span
                            className={av.className}
                            style={{
                              ...av.style,
                              width: "20px",
                              height: "20px",
                              fontSize: "10px",
                            }}
                          >
                            {initials(name)}
                          </span>
                          <span>{name}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${name}`}
                            disabled={readOnly || updateMutation.isPending}
                            onClick={() => handleRemovePerson(personSlug)}
                            style={{
                              border: 0,
                              background: "transparent",
                              padding: "0 2px",
                              fontWeight: 700,
                              lineHeight: 1,
                            }}
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
                <select
                  id="task-add-person"
                  className="input"
                  aria-label="Add person"
                  value=""
                  disabled={
                    readOnly ||
                    updateMutation.isPending ||
                    availablePeopleToAdd.length === 0
                  }
                  onChange={(e) => handleAddPerson(e.target.value)}
                >
                  <option value="">Add person…</option>
                  {availablePeopleToAdd.map((person) => (
                    <option key={person.slug} value={person.slug}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="task-waiting-on">Waiting on</label>
                <select
                  id="task-waiting-on"
                  className="input"
                  value={task.waitingOn ?? ""}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(e) =>
                    applyUpdate({ waitingOn: e.target.value || undefined })
                  }
                >
                  <option value="">Nobody</option>
                  {activePeople.map((person) => (
                    <option key={person.slug} value={person.slug}>
                      {person.name}
                    </option>
                  ))}
                  {task.waitingOn &&
                    !activePeople.some((p) => p.slug === task.waitingOn) && (
                      <option value={task.waitingOn}>
                        {waitingOnArchived?.name ?? task.waitingOn}
                      </option>
                    )}
                </select>
              </div>

              <div className="field">
                <span className="flabel">Repeats</span>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  {task.recurringId ? (
                    <Link to="/recurring" className="card-link">
                      View repeat rule
                    </Link>
                  ) : (
                    <>
                      <span className="muted">Does not repeat</span>
                      <Link to="/recurring" className="card-link">
                        Set a repeat
                      </Link>
                    </>
                  )}
                </div>
              </div>

              {!modal && (
                <div className="td-aside-foot">
                  {stamps}
                  {deleteControl}
                </div>
              )}

              {task.status === "done" && (
                <div
                  style={{
                    borderTop: "1px solid var(--border)",
                    paddingTop: "12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <button
                    type="button"
                    className="btn"
                    disabled={readOnly || updateMutation.isPending}
                    onClick={() =>
                      applyUpdate(
                        { archived: task.archived ? undefined : true },
                        { closeOnSuccess: !task.archived },
                      )
                    }
                  >
                    {task.archived ? "Unarchive task" : "Archive task"}
                  </button>
                </div>
              )}
            </div>
          </aside>
        )}
      </Shell>
    </>,
    task.title,
  );
}

/** Standalone full-page task editor route (`/tasks/:id`). */
export function TaskDetailScreen() {
  const { id } = useParams<{ id: string }>();
  return <TaskDetailView id={id} />;
}

/** Modal dialog task editor that overlays the current screen and closes on Escape. */
export function TaskDetailModal({ taskId, onClose }: TaskDetailModalProps) {
  return <TaskDetailView id={taskId} modal onClose={onClose} />;
}
