import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
} from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import type {
  ChannelMap,
  Initiative,
  Person,
  Project,
  ProjectColor,
  Task,
  UpdateProjectPatch,
  WithEtag,
} from "../api/types";
import {
  queryKeys,
  useClock,
  useInitiatives,
  useMeta,
  usePeople,
  useProjectDeleteImpact,
  useProjects,
  useProjectTasks,
} from "../api/queries";
import { ColorPicker } from "../components/ColorPicker";
import { ConflictBanner } from "../components/ConflictBanner";
import { DependencyBadge } from "../components/DependencyBadge";
import { TaskRowMenu, useTaskRowActions, type TaskRowMenuItem } from "../components/TaskRowMenu";
import { ExternalTicketChip, LinksCountBadge, TaskLinksList } from "../components/TaskLinksBadges";
import { BackLink } from "../components/NavigationHistory";
import { PriorityIcon } from "../components/PriorityIcon";
import { RiskBadge } from "../components/RiskBadge";
import { formatDueDate, formatErrorMessage, getErrorCode, pluralize } from "../utils/date";
import { avatarProps, chipProps, extractConflictPayload } from "../utils/ui";

interface ProjectConflictState {
  patch: UpdateProjectPatch;
  current?: WithEtag<Project>;
  message: string;
}

type TaskStatus = Task["status"];
type MoveTaskInput = ChannelMap["tasks:move"]["args"][1];
type OpenStatus = "todo" | "in_progress";
type ProjectViewMode = "board" | "list";

// UI preference only (global, not per project); kept in renderer localStorage.
const VIEW_MODE_STORAGE_KEY = "intheloop.projectViewMode";

function loadViewMode(): ProjectViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "list" ? "list" : "board";
  } catch {
    return "board";
  }
}

const SORT_STORAGE_KEY = "intheloop.projectSort";

function loadSort(): TaskSortMode {
  try {
    const v = localStorage.getItem(SORT_STORAGE_KEY);
    return v === "rank" || v === "due" || v === "priority" ? v : "priority";
  } catch {
    return "priority";
  }
}

function saveSort(mode: TaskSortMode): void {
  try {
    localStorage.setItem(SORT_STORAGE_KEY, mode);
  } catch {
    // Storage unavailable: the preference just won't persist.
  }
}

function saveViewMode(mode: ProjectViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Storage unavailable: the preference just won't persist.
  }
}

const COLUMNS: ReadonlyArray<{ status: TaskStatus; label: string; open: boolean }> = [
  { status: "todo", label: "To do", open: true },
  { status: "in_progress", label: "In progress", open: true },
  { status: "done", label: "Done", open: false },
];

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "?";
  return parts[0][0].toUpperCase();
}

function compareRankAsc(a: Task, b: Task): number {
  return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
}

type TaskSortMode = "rank" | "priority" | "due";

const PRIORITY_ORDER: Record<Task["priority"], number> = { high: 0, normal: 1, later: 2 };

function compareDue(aDue?: string, bDue?: string): number {
  if (aDue && bDue) return aDue.localeCompare(bDue);
  if (aDue) return -1;
  if (bDue) return 1;
  return 0;
}

function compareTasks(a: Task, b: Task, sortBy: TaskSortMode): number {
  if (sortBy === "rank") return compareRankAsc(a, b);
  const priDiff = (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1);
  const dueDiff = compareDue(a.due, b.due);
  const first = sortBy === "due" ? dueDiff : priDiff;
  const second = sortBy === "due" ? priDiff : dueDiff;
  return first || second || compareRankAsc(a, b);
}

function compareCompletedDesc(a: Task, b: Task): number {
  const ca = a.completedAt ?? "";
  const cb = b.completedAt ?? "";
  return cb < ca ? -1 : cb > ca ? 1 : compareRankAsc(a, b);
}

function isDueThisWeek(task: Task, today: string | undefined, weekEnd: string | undefined): boolean {
  if (!today || !weekEnd || task.status === "done" || !task.due) return false;
  return task.due >= today && task.due <= weekEnd;
}

/** Project workspace with Board and List views, filters, drag-and-drop, and inline task creation. */
export function ProjectScreen() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const openTask = (e: MouseEvent<HTMLElement>, id: string) => {
    if ((e.target as HTMLElement).closest("a,button,input,select,textarea,label")) return;
    navigate(`/tasks/${id}`);
  };
  const queryClient = useQueryClient();

  const [viewMode, setViewModeState] = useState<ProjectViewMode>(loadViewMode);
  const setViewMode = (mode: ProjectViewMode) => {
    setViewModeState(mode);
    saveViewMode(mode);
  };
  const [risksOnly, setRisksOnly] = useState(false);
  const [personFilter, setPersonFilter] = useState<string | undefined>(undefined);
  const [initiativeFilter, setInitiativeFilter] = useState<string | undefined>(undefined);
  const [dueThisWeek, setDueThisWeek] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [sortBy, setSortByState] = useState<TaskSortMode>(loadSort);
  const setSortBy = (update: (prev: TaskSortMode) => TaskSortMode) => {
    const next = update(sortBy);
    setSortByState(next);
    saveSort(next);
  };

  const [addingColumn, setAddingColumn] = useState<OpenStatus | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropColumn, setDropColumn] = useState<TaskStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [editName, setEditName] = useState("");
  const cancelNameEditRef = useRef(false);
  const [manageError, setManageError] = useState<string | null>(null);
  const [manageConflict, setManageConflict] = useState<ProjectConflictState | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    setAddingColumn(null);
    setDraftTitle("");
    setDraggedId(null);
    setDropColumn(null);
    setActionError(null);
    setRisksOnly(false);
    setPersonFilter(undefined);
    setInitiativeFilter(undefined);
    setDueThisWeek(false);
    setShowArchived(false);
    setEditingName(false);
    setManageError(null);
    setManageConflict(null);
    setConfirmingDelete(false);
  }, [slug]);

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const projectsQuery = useProjects();
  const initiativesQuery = useInitiatives();
  const peopleQuery = usePeople();
  const tasksQuery = useProjectTasks(slug);
  const deleteImpactQuery = useProjectDeleteImpact(slug);

  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);
  const today = clockQuery.data?.today ?? meta?.today;
  const weekEnd = useMemo(() => (today ? addDays(today, 6) : undefined), [today]);

  const projectEntry = useMemo(
    () => (projectsQuery.data ?? []).find((entry) => entry.data.slug === slug),
    [projectsQuery.data, slug],
  );
  const project = projectEntry?.data;

  useEffect(() => {
    if (!projectEntry) return;
    setEditName(projectEntry.data.name);
    setManageError(null);
    setManageConflict(null);
  }, [projectEntry?.data.slug, projectEntry?.etag]);

  const activeInitiatives = useMemo(
    () => (initiativesQuery.data ?? []).map((e) => e.data).filter((i) => !i.archived),
    [initiativesQuery.data],
  );

  const peopleBySlug = useMemo(() => {
    const map = new Map<string, Person>();
    for (const entry of peopleQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [peopleQuery.data]);

  const activePeople = useMemo(
    () => (peopleQuery.data ?? []).map((entry) => entry.data).filter((p) => !p.archived),
    [peopleQuery.data],
  );

  const allTaskEntries = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const allTasks = useMemo(
    () => allTaskEntries.map((entry) => entry.data),
    [allTaskEntries],
  );
  const taskEntriesById = useMemo(() => {
    const map = new Map<string, WithEtag<Task>>();
    for (const entry of allTaskEntries) {
      map.set(entry.data.id, entry);
    }
    return map;
  }, [allTaskEntries]);

  const summary = useMemo(() => {
    let openCount = 0;
    let dueThisWeekCount = 0;
    const peopleSlugs = new Set<string>();

    for (const task of allTasks) {
      if (task.archived) continue;
      if (task.status !== "done") {
        openCount++;
        if (isDueThisWeek(task, today, weekEnd)) {
          dueThisWeekCount++;
        }
      }
      for (const p of task.people) {
        peopleSlugs.add(p);
      }
      if (task.waitingOn) {
        peopleSlugs.add(task.waitingOn);
      }
    }

    return {
      openCount,
      dueThisWeekCount,
      peopleCount: peopleSlugs.size,
    };
  }, [allTasks, today, weekEnd]);

  const initiativesBySlug = useMemo(() => {
    const map = new Map<string, Initiative>();
    for (const entry of initiativesQuery.data ?? []) map.set(entry.data.slug, entry.data);
    return map;
  }, [initiativesQuery.data]);

  const filteredTasks = useMemo(() => {
    return allTasks.filter((task) => {
      if (!showArchived && task.archived) return false;
      if (risksOnly && !task.risk) return false;
      if (personFilter && !task.people.includes(personFilter) && task.waitingOn !== personFilter) {
        return false;
      }
      if (initiativeFilter === "__none__") {
        if (task.initiative) return false;
      } else if (initiativeFilter) {
        if (task.initiative !== initiativeFilter) return false;
      }
      if (dueThisWeek && !isDueThisWeek(task, today, weekEnd)) {
        return false;
      }
      return true;
    });
  }, [
    allTasks,
    showArchived,
    risksOnly,
    personFilter,
    initiativeFilter,
    dueThisWeek,
    today,
    weekEnd,
  ]);

  const tasksByStatus = useMemo(() => {
    const grouped: Record<TaskStatus, Task[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };
    for (const task of filteredTasks) {
      grouped[task.status].push(task);
    }
    grouped.todo.sort((a, b) => compareTasks(a, b, sortBy));
    grouped.in_progress.sort((a, b) => compareTasks(a, b, sortBy));
    grouped.done.sort(compareCompletedDesc);
    return grouped;
  }, [filteredTasks, sortBy]);

  const invalidateTasks = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const moveMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: MoveTaskInput }) =>
      window.intheloop.tasks.move(id, input),
    onSuccess: () => {
      setActionError(null);
      invalidateTasks();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const createMutation = useMutation({
    mutationFn: async ({ text, status }: { text: string; status: OpenStatus }) => {
      // Same token parsing as the quick-add bar (@person, #risk, !priority, dates, waiting:@).
      // The board's own project and column always win over a parsed #project.
      const parsed = await window.intheloop.quickAdd.parse(text);
      const required = parsed.choicesNeeded.find((c) => c.required);
      if (required) throw new Error(required.message);
      if (!parsed.valid) {
        throw new Error(parsed.warnings[0]?.message ?? "Task title cannot be empty.");
      }
      return window.intheloop.tasks.create({
        title: parsed.title,
        project: slug,
        status,
        priority: parsed.priority,
        risk: parsed.risk,
        ...(parsed.blocked ? { blocked: true } : {}),
        people: parsed.people,
        ...(parsed.due !== undefined ? { due: parsed.due } : {}),
        ...(parsed.initiative !== undefined ? { initiative: parsed.initiative } : {}),
        ...(parsed.waitingOn !== undefined ? { waitingOn: parsed.waitingOn } : {}),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setDraftTitle("");
      setAddingColumn(null);
      invalidateTasks();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const { moveItems, flagItems } = useTaskRowActions({
    onError: setActionError,
    onSuccess: () => setActionError(null),
  });

  const archiveTaskMutation = useMutation({
    mutationFn: ({ id, archived, etag }: { id: string; archived: boolean; etag: string }) =>
      window.intheloop.tasks.update(id, { archived: archived ? true : undefined }, etag),
    onSuccess: () => {
      setActionError(null);
      invalidateProjectData();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const archiveAllDoneMutation = useMutation({
    mutationFn: async (entries: WithEtag<Task>[]) => {
      for (const entry of entries) {
        await window.intheloop.tasks.update(entry.data.id, { archived: true }, entry.etag);
      }
    },
    onSuccess: () => {
      setActionError(null);
      invalidateProjectData();
    },
    onError: (err) => {
      setActionError(formatErrorMessage(err));
      invalidateProjectData();
    },
  });

  const invalidateProjectData = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const updateProjectMutation = useMutation({
    mutationFn: ({
      projectSlug,
      patch,
      etag,
    }: {
      projectSlug: string;
      patch: UpdateProjectPatch;
      etag: string;
    }) => window.intheloop.projects.update(projectSlug, patch, etag),
    onSuccess: (updated) => {
      setManageError(null);
      setManageConflict(null);
      setEditName(updated.data.name);
      invalidateProjectData();
    },
    onError: (err, vars) => {
      if (getErrorCode(err) === "conflict") {
        setManageConflict({
          patch: vars.patch,
          current: extractConflictPayload<Project>(err),
          message: formatErrorMessage(err),
        });
        setManageError(null);
      } else {
        setManageError(formatErrorMessage(err));
      }
    },
  });

  const deleteProjectMutation = useMutation({
    mutationFn: (projectSlug: string) => window.intheloop.projects.delete(projectSlug),
    onSuccess: () => {
      setManageError(null);
      setManageConflict(null);
      setConfirmingDelete(false);
      invalidateProjectData();
      navigate("/");
    },
    onError: (err) => setManageError(formatErrorMessage(err)),
  });

  if (projectsQuery.isLoading) {
    return (
      <main className="board-page">
        <p className="muted">Loading project…</p>
      </main>
    );
  }

  if (!project) {
    return (
      <main className="single-col">
        <div className="card">
          <h1>Project not found</h1>
          <p className="muted">
            No project matching <span className="mono">{slug}</span> exists in this data folder.
          </p>
          <div>
            <BackLink className="btn" />
          </div>
        </div>
      </main>
    );
  }

  const clearFilters = () => {
    setRisksOnly(false);
    setPersonFilter(undefined);
    setInitiativeFilter(undefined);
    setDueThisWeek(false);
    setShowArchived(false);
  };

  const isEveryoneActive =
    !risksOnly && !personFilter && !initiativeFilter && !dueThisWeek && !showArchived;

  const unarchivedDoneEntries = tasksByStatus.done
    .filter((t) => !t.archived)
    .map((t) => taskEntriesById.get(t.id))
    .filter((entry): entry is WithEtag<Task> => Boolean(entry));

  const getDraggedTaskId = (e: DragEvent): string | null => {
    const fromTransfer = e.dataTransfer?.getData("text/plain");
    return fromTransfer || draggedId;
  };

  const handleColumnDrop = (e: DragEvent, targetStatus: TaskStatus) => {
    e.preventDefault();
    setDropColumn(null);
    if (meta?.readOnly) return;

    const id = getDraggedTaskId(e);
    setDraggedId(null);
    if (!id) return;

    if (targetStatus === "done") {
      const draggedTask = allTasks.find((t) => t.id === id);
      if (draggedTask?.status === "done") return;
      moveMutation.mutate({ id, input: { status: "done" } });
      return;
    }

    const colTasks = tasksByStatus[targetStatus];
    const lastTask = colTasks[colTasks.length - 1];
    if (lastTask?.id === id) return;

    const remaining = colTasks.filter((t) => t.id !== id);
    const beforeId = remaining.length > 0 ? remaining[remaining.length - 1].id : undefined;
    moveMutation.mutate({
      id,
      input: {
        status: targetStatus,
        ...(beforeId ? { beforeId } : {}),
      },
    });
  };

  const handleCardDrop = (e: DragEvent<HTMLElement>, targetTask: Task) => {
    e.preventDefault();
    e.stopPropagation();
    setDropColumn(null);
    if (meta?.readOnly) return;

    const id = getDraggedTaskId(e);
    setDraggedId(null);
    if (!id || id === targetTask.id) return;

    const targetStatus = targetTask.status;
    if (targetStatus === "done") {
      const draggedTask = allTasks.find((t) => t.id === id);
      if (draggedTask?.status === "done") return;
      moveMutation.mutate({ id, input: { status: "done" } });
      return;
    }

    const origList = tasksByStatus[targetStatus];
    const origDraggedIdx = origList.findIndex((t) => t.id === id);
    const origTargetIdx = origList.findIndex((t) => t.id === targetTask.id);
    const remaining = origList.filter((t) => t.id !== id);
    const targetIdx = remaining.findIndex((t) => t.id === targetTask.id);
    if (targetIdx === -1) return;

    const rect = e.currentTarget.getBoundingClientRect();
    let placeAfter: boolean;
    if (rect.height > 0) {
      placeAfter = e.clientY >= rect.top + rect.height / 2;
    } else {
      placeAfter = origDraggedIdx !== -1 && origDraggedIdx < origTargetIdx;
    }

    const insertIdx = placeAfter ? targetIdx + 1 : targetIdx;
    const beforeId = insertIdx > 0 ? remaining[insertIdx - 1]?.id : undefined;
    const afterId = insertIdx < remaining.length ? remaining[insertIdx]?.id : undefined;

    moveMutation.mutate({
      id,
      input: {
        status: targetStatus,
        ...(beforeId ? { beforeId } : {}),
        ...(afterId ? { afterId } : {}),
      },
    });
  };

  const handleInlineAddSubmit = (e: FormEvent, status: OpenStatus) => {
    e.preventDefault();
    const title = draftTitle.trim();
    if (!title || meta?.readOnly || createMutation.isPending) return;
    createMutation.mutate({ text: title, status });
  };

  const renderAvatars = (task: Task) =>
    task.people.map((personSlug) => {
      const person = peopleBySlug.get(personSlug);
      const name = person?.name ?? personSlug;
      return (
        <span
          key={personSlug}
          {...avatarProps(personSlug, person?.color)}
          role="img"
          title={name}
          aria-label={name}
        >
          <span aria-hidden="true">{initials(name)}</span>
        </span>
      );
    });

  const renderBoardCard = (task: Task) => {
    const isOverdue = Boolean(
      task.status !== "done" && task.due && today && task.due < today,
    );
    const isDragging = draggedId === task.id;
    const entry = taskEntriesById.get(task.id);
    const archiveBusy = archiveTaskMutation.isPending || archiveAllDoneMutation.isPending;

    return (
      <article
        key={task.id}
        className={`board-card clickable-card${task.blocked && task.status !== "done" ? " board-card-blocked" : ""}${isDragging ? " dragging" : ""}${task.archived ? " board-card-archived" : ""}`}
        draggable={!meta?.readOnly}
        onDragStart={(e) => {
          if (meta?.readOnly) return;
          e.dataTransfer?.setData("text/plain", task.id);
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
          }
          setDraggedId(task.id);
        }}
        onDragEnd={() => {
          setDraggedId(null);
          setDropColumn(null);
        }}
        onDragOver={(e) => {
          if (meta?.readOnly) return;
          e.preventDefault();
          setDropColumn(task.status);
        }}
        onDrop={(e) => handleCardDrop(e, task)}
        onClick={(e) => openTask(e, task.id)}
      >
        <Link to={`/tasks/${task.id}`} className="board-card-title">
          <PriorityIcon priority={task.priority} />
          {task.title}
        </Link>

        {(task.archived ||
          task.risk ||
          task.blocked ||
          task.external ||
          (task.dependsOn && task.dependsOn.length > 0)) && (
          <div className="board-card-badges">
            {task.archived && <span className="chip c-gray">Archived</span>}
            {task.risk && <RiskBadge />}
            {task.blocked && <span className="blocked-chip">Blocked</span>}
            <ExternalTicketChip external={task.external} stopPropagation />
            <DependencyBadge task={task} />
          </div>
        )}
        <TaskLinksList links={task.links} />

        <div className="board-card-foot">
          {task.due && today ? (
            <span className={`due${isOverdue ? " late" : ""}`}>
              {formatDueDate(task.due, today)}
            </span>
          ) : (
            <span />
          )}
          <div className="board-card-foot-right">
            {task.status === "done" && entry && (
              <button
                type="button"
                className="btn sm"
                aria-label={task.archived ? `Unarchive: ${task.title}` : `Archive: ${task.title}`}
                disabled={meta?.readOnly || archiveBusy}
                onClick={() =>
                  archiveTaskMutation.mutate({
                    id: task.id,
                    archived: !task.archived,
                    etag: entry.etag,
                  })
                }
              >
                {task.archived ? "Unarchive" : "Archive"}
              </button>
            )}
            {task.people.length > 0 && (
              <div className="board-card-avatars">{renderAvatars(task)}</div>
            )}
          </div>
        </div>
      </article>
    );
  };

  const renderListRow = (task: Task) => {
    const isDone = task.status === "done";
    const entry = taskEntriesById.get(task.id);
    const archiveBusy = archiveTaskMutation.isPending || archiveAllDoneMutation.isPending;
    const readOnlyRow = Boolean(meta?.readOnly);
    const initiative = initiativesBySlug.get(task.initiative ?? "");
    const menuItems: TaskRowMenuItem[] = isDone
      ? entry
        ? [
            {
              label: task.archived ? "Unarchive" : "Archive",
              disabled: readOnlyRow || archiveBusy,
              onSelect: () =>
                archiveTaskMutation.mutate({
                  id: task.id,
                  archived: !task.archived,
                  etag: entry.etag,
                }),
            },
          ]
        : []
      : [...moveItems(task, readOnlyRow), ...flagItems(task, readOnlyRow)];

    return (
      <div key={task.id} onClick={(e) => openTask(e, task.id)}
        className={`row task-line clickable-card${task.blocked && !isDone ? " row-blocked" : ""}`}>
        {task.archived && <span className="chip c-gray">Archived</span>}
        <PriorityIcon priority={task.priority} />
        <div className="task-line-main">
          {task.risk && <RiskBadge />}
          {task.blocked && <span className="blocked-chip">Blocked</span>}
          <DependencyBadge task={task} />
          <Link to={`/tasks/${task.id}`} className={`t${isDone ? " task-done-title" : ""}`}>
            {task.title}
          </Link>
        </div>
        <div className="task-line-project task-line-ticket">
          <ExternalTicketChip external={task.external} stopPropagation />
        </div>
        <div className="task-line-initiative">
          {initiative && (
            <span {...chipProps(initiative.color)} title={initiative.name}>
              {initiative.name}
            </span>
          )}
        </div>
        <div
          className="task-line-people"
          style={{ "--n": task.people.length } as CSSProperties}
        >
          {renderAvatars(task)}
        </div>
        <div className="task-line-links">
          <LinksCountBadge links={task.links} />
        </div>
        <TaskRowMenu taskTitle={task.title} items={menuItems} />
      </div>
    );
  };

  const commitInlineName = () => {
    if (cancelNameEditRef.current) {
      cancelNameEditRef.current = false;
      return;
    }
    setEditingName(false);
    if (!projectEntry || readOnly || updateProjectMutation.isPending) return;
    const name = editName.trim();
    if (!name || name === projectEntry.data.name) {
      setEditName(projectEntry.data.name);
      return;
    }
    updateProjectMutation.mutate({
      projectSlug: projectEntry.data.slug,
      patch: { name },
      etag: projectEntry.etag,
    });
  };

  const handleColorChange = (next: ProjectColor | "") => {
    if (!projectEntry || readOnly || updateProjectMutation.isPending) return;
    const nextColor = (next || "blue") as ProjectColor;
    if (nextColor === (projectEntry.data.color ?? "blue")) return;
    updateProjectMutation.mutate({
      projectSlug: projectEntry.data.slug,
      patch: { color: nextColor },
      etag: projectEntry.etag,
    });
  };

  const handleManageReload = async () => {
    const current = manageConflict?.current;
    if (current) {
      setEditName(current.data.name);
    }
    setManageConflict(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
  };

  const handleManageKeepMine = () => {
    if (!projectEntry || !manageConflict?.current) return;
    updateProjectMutation.mutate({
      projectSlug: projectEntry.data.slug,
      patch: manageConflict.patch,
      etag: manageConflict.current.etag,
    });
  };

  const impact = deleteImpactQuery.data;
  const hasOpenTasks = allTasks.some((t) => t.status !== "done");
  const doneTasksCount = allTasks.filter((t) => t.status === "done").length;
  const rulesCount = impact?.rules ?? 0;
  const canArchive = !hasOpenTasks;
  const canDelete = !hasOpenTasks && rulesCount === 0;

  const archiveTitle = project.archived
    ? "Unarchive project"
    : hasOpenTasks
      ? "Finish or move all open tasks before archiving"
      : "Archive project";

  const deleteTitle = hasOpenTasks
    ? "Finish or move all open tasks before deleting"
    : rulesCount > 0
      ? "Remove or move repeat rules before deleting"
      : "Delete project";

  return (
    <main className="board-page">
      <header className="project-header">
        <div>
          <div className="project-title-row">
            <ColorPicker
              variant="dot"
              id="proj-edit-color"
              ariaLabel="Change project color"
              title="Change project color"
              value={project.color ?? "blue"}
              disabled={readOnly || updateProjectMutation.isPending}
              onChange={handleColorChange}
            />
            {editingName ? (
              <input
                type="text"
                className="project-title-input"
                aria-label="Project name"
                value={editName}
                autoFocus
                disabled={readOnly || updateProjectMutation.isPending}
                onChange={(e) => setEditName(e.target.value)}
                onBlur={commitInlineName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancelNameEditRef.current = true;
                    setEditName(project.name);
                    setEditingName(false);
                  }
                }}
              />
            ) : (
              <>
                <h1>{project.name}</h1>
                <button
                  type="button"
                  className="project-name-edit-btn"
                  aria-label="Rename project"
                  title="Rename project"
                  disabled={readOnly || updateProjectMutation.isPending}
                  onClick={() => {
                    setEditName(project.name);
                    setEditingName(true);
                  }}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M11.333 2a1.886 1.886 0 0 1 2.667 2.667L5.667 13 2 14l1-3.667L11.333 2Z"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </>
            )}
          </div>
          <p className="sub">
            {summary.openCount} open · {summary.dueThisWeekCount} due this week ·{" "}
            {summary.peopleCount} people
          </p>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn"
            title={archiveTitle}
            disabled={
              readOnly ||
              updateProjectMutation.isPending ||
              (!project.archived && !canArchive)
            }
            onClick={() => {
              if (!projectEntry) return;
              setConfirmingDelete(false);
              updateProjectMutation.mutate({
                projectSlug: projectEntry.data.slug,
                patch: { archived: !project.archived },
                etag: projectEntry.etag,
              });
            }}
          >
            {project.archived ? "Unarchive" : "Archive"}
          </button>
          <button
            type="button"
            className="btn danger"
            title={deleteTitle}
            disabled={readOnly || deleteProjectMutation.isPending || !canDelete}
            onClick={() => {
              setManageError(null);
              setConfirmingDelete((prev) => !prev);
            }}
          >
            Delete
          </button>
        </div>
      </header>

      {manageConflict && (
        <ConflictBanner
          message={manageConflict.message}
          busy={updateProjectMutation.isPending}
          onReload={() => void handleManageReload()}
          onKeepMine={handleManageKeepMine}
        />
      )}

      {manageError && (
        <div className="err" role="alert">
          {manageError}
        </div>
      )}

      {confirmingDelete && projectEntry && (
        <section className="card project-delete-confirm" aria-label="Confirm delete project">
          <div className="project-delete-confirm-body">
            <div>
              <strong>Delete {project.name}?</strong>
              <p className="muted small">
                {doneTasksCount > 0
                  ? `This will also permanently delete ${doneTasksCount} done ${pluralize(doneTasksCount, "task")} and their notes.`
                  : "This project has no tasks."}
              </p>
            </div>
            <div className="panel-actions">
              <button
                type="button"
                className="btn danger"
                disabled={readOnly || deleteProjectMutation.isPending}
                onClick={() => deleteProjectMutation.mutate(projectEntry.data.slug)}
              >
                Confirm delete
              </button>
              <button
                type="button"
                className="btn"
                disabled={deleteProjectMutation.isPending}
                onClick={() => setConfirmingDelete(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="project-toolbar">
        <div className="filters" role="group" aria-label="Filters">
          <button
            type="button"
            className={`fchip${isEveryoneActive ? " on" : ""}`}
            aria-pressed={isEveryoneActive}
            onClick={clearFilters}
          >
            Everyone
          </button>

          <button
            type="button"
            className={`fchip${risksOnly ? " on" : ""}`}
            aria-pressed={risksOnly}
            onClick={() => setRisksOnly((prev) => !prev)}
          >
            Risks only
          </button>

          <label htmlFor="project-person-filter" className="sr-only">
            Person
          </label>
          <select
            id="project-person-filter"
            className={`fchip${personFilter ? " on" : ""}`}
            aria-label="Person"
            value={personFilter ?? ""}
            onChange={(e) => setPersonFilter(e.target.value || undefined)}
          >
            <option value="">Anyone</option>
            {activePeople.map((person) => (
              <option key={person.slug} value={person.slug}>
                {person.name}
              </option>
            ))}
          </select>

          <label htmlFor="project-initiative-filter" className="sr-only">
            Initiatives
          </label>
          <select
            id="project-initiative-filter"
            className={`fchip${initiativeFilter ? " on" : ""}`}
            aria-label="Initiatives"
            value={initiativeFilter ?? ""}
            onChange={(e) => setInitiativeFilter(e.target.value || undefined)}
          >
            <option value="">All initiatives</option>
            {activeInitiatives.map((init) => (
              <option key={init.slug} value={init.slug}>
                {init.name}
              </option>
            ))}
            <option value="__none__">No initiative</option>
          </select>

          <button
            type="button"
            className={`fchip${dueThisWeek ? " on" : ""}`}
            aria-pressed={dueThisWeek}
            onClick={() => setDueThisWeek((prev) => !prev)}
          >
            Due this week
          </button>

          <button
            type="button"
            className={`fchip${showArchived ? " on" : ""}`}
            aria-pressed={showArchived}
            onClick={() => setShowArchived((prev) => !prev)}
          >
            Show archived
          </button>
        </div>

        <div className="project-toolbar-end">
          <div className="seg project-view-toggle" role="group" aria-label="View">
            <button
              type="button"
              className={`seg-btn${viewMode === "board" ? " on" : ""}`}
              aria-pressed={viewMode === "board"}
              onClick={() => setViewMode("board")}
            >
              Board
            </button>
            <button
              type="button"
              className={`seg-btn${viewMode === "list" ? " on" : ""}`}
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              List
            </button>
          </div>
          <div className="filter-chips" role="group" aria-label="Sort tasks">
            <button
              type="button"
              className={`fchip${sortBy === "priority" ? " on" : ""}`}
              aria-pressed={sortBy === "priority"}
              onClick={() => setSortBy((prev) => (prev === "priority" ? "rank" : "priority"))}
            >
              ↓ By priority
            </button>
            <button
              type="button"
              className={`fchip${sortBy === "due" ? " on" : ""}`}
              aria-pressed={sortBy === "due"}
              onClick={() => setSortBy((prev) => (prev === "due" ? "rank" : "due"))}
            >
              ↓ By due date
            </button>
          </div>
        </div>
      </div>

      {actionError && (
        <div className="err" role="alert">
          {actionError}
        </div>
      )}

      {tasksQuery.isError && (
        <div className="err" role="alert">
          {formatErrorMessage(tasksQuery.error)}
        </div>
      )}

      {tasksQuery.isLoading && <p className="muted">Loading tasks…</p>}

      <div className="project-tasks">
      {!tasksQuery.isLoading && viewMode === "board" && (
        <div className="board">
          {COLUMNS.map((col) => {
            const colTasks = tasksByStatus[col.status];
            const isDropActive = dropColumn === col.status;
            const isAdding = addingColumn === col.status;

            return (
              <section
                key={col.status}
                aria-label={col.label}
                className={`board-col${isDropActive ? " board-drop-active" : ""}`}
                onDragOver={(e) => {
                  if (meta?.readOnly) return;
                  e.preventDefault();
                  setDropColumn(col.status);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDropColumn((prev) => (prev === col.status ? null : prev));
                  }
                }}
                onDrop={(e) => handleColumnDrop(e, col.status)}
              >
                <div className="board-col-head">
                  <h2>{col.label}</h2>
                  <div className="board-col-head-meta">
                    {col.status === "done" && unarchivedDoneEntries.length > 0 && (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={
                          meta?.readOnly ||
                          archiveAllDoneMutation.isPending ||
                          archiveTaskMutation.isPending
                        }
                        onClick={() => archiveAllDoneMutation.mutate(unarchivedDoneEntries)}
                      >
                        Archive all done
                      </button>
                    )}
                    <span className="board-col-count">{colTasks.length}</span>
                  </div>
                </div>

                {colTasks.map(renderBoardCard)}

                {col.open &&
                  (isAdding ? (
                    <form
                      className="board-add-form"
                      onSubmit={(e) => handleInlineAddSubmit(e, col.status as OpenStatus)}
                    >
                      <input
                        type="text"
                        className="board-add-input"
                        aria-label={`New task in ${col.label}`}
                        placeholder="Task title…"
                        autoFocus
                        value={draftTitle}
                        disabled={meta?.readOnly || createMutation.isPending}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setAddingColumn(null);
                            setDraftTitle("");
                          }
                        }}
                      />
                      <div className="board-add-actions">
                        <button
                          type="submit"
                          className="btn sm pri-b"
                          disabled={
                            meta?.readOnly ||
                            createMutation.isPending ||
                            draftTitle.trim().length === 0
                          }
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => {
                            setAddingColumn(null);
                            setDraftTitle("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="board-add-btn"
                      disabled={meta?.readOnly}
                      onClick={() => {
                        setAddingColumn(col.status as OpenStatus);
                        setDraftTitle("");
                      }}
                    >
                      Add a task
                    </button>
                  ))}
              </section>
            );
          })}
        </div>
      )}

      {!tasksQuery.isLoading && viewMode === "list" && (
        <div className="project-list">
          {filteredTasks.length === 0 ? (
            <div className="card">
              <span className="muted">No tasks match the selected filters.</span>
            </div>
          ) : (
            COLUMNS.map((col) => {
              const colTasks = tasksByStatus[col.status];
              if (colTasks.length === 0) return null;
              return (
                <section key={col.status} className="sec" aria-label={col.label}>
                  <div className="project-list-head">
                    <h2 className="sech">
                      {col.label} ({colTasks.length})
                    </h2>
                    {col.status === "done" && unarchivedDoneEntries.length > 0 && (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={
                          meta?.readOnly ||
                          archiveAllDoneMutation.isPending ||
                          archiveTaskMutation.isPending
                        }
                        onClick={() => archiveAllDoneMutation.mutate(unarchivedDoneEntries)}
                      >
                        Archive all done
                      </button>
                    )}
                  </div>
                  {colTasks.map(renderListRow)}
                </section>
              );
            })
          )}
        </div>
      )}
      </div>
    </main>
  );
}
