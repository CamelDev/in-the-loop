import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type {
  Initiative,
  Person,
  Priority,
  Project,
  Task,
  UpdateTaskPatch,
} from "../api/types";
import {
  queryKeys,
  useInitiatives,
  usePeople,
  useProjects,
  useTriageTasks,
} from "../api/queries";
import { DateField } from "./DateField";
import { RiskBadge } from "./RiskBadge";
import { NavIcon } from "./NavIcon";
import { addDays, formatErrorMessage } from "../utils/date";
import { avatarProps, initials } from "../utils/ui";

interface CardDraft {
  project: string;
  initiative: string;
  people: string[];
  priority: Priority;
  due: string;
  risk: boolean;
  blocked: boolean;
}

interface InlineNoteState {
  taskId: string;
  text: string;
  etag?: string;
  loading: boolean;
  saving: boolean;
  error: string | null;
}

function draftFromTask(task: Task): CardDraft {
  return {
    project: task.project ?? "",
    initiative: task.initiative ?? "",
    people: [...task.people],
    priority: task.priority,
    due: task.due ?? "",
    risk: task.risk,
    blocked: Boolean(task.blocked),
  };
}

function samePeople(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, idx) => v === b[idx]);
}

function isDraftDirty(task: Task, draft: CardDraft): boolean {
  return (
    draft.project !== (task.project ?? "") ||
    draft.initiative !== (task.initiative ?? "") ||
    !samePeople(draft.people, task.people) ||
    draft.priority !== task.priority ||
    draft.due !== (task.due ?? "") ||
    draft.risk !== task.risk ||
    draft.blocked !== Boolean(task.blocked)
  );
}

function buildTaskPatch(
  draft: CardDraft,
  targetStatus?: "todo" | "in_progress",
): UpdateTaskPatch {
  return {
    project: draft.project || undefined,
    initiative: draft.initiative || undefined,
    people: draft.people,
    priority: draft.priority,
    due: draft.due || undefined,
    risk: draft.risk,
    blocked: draft.blocked ? true : undefined,
    ...(targetStatus ? { status: targetStatus } : {}),
  };
}

export interface TriageContainerProps {
  risksOnly?: boolean;
  personFilter?: string;
  search?: string;
  readOnly?: boolean;
  today?: string;
  /** The next workday after `today`; defaults to today + 1 day. */
  nextDay?: string;
}

/** Inline Triage container rendered inside My Day for assigning and dispatching untriaged tasks. */
export function TriageContainer({
  risksOnly = false,
  personFilter,
  search,
  readOnly = false,
  today,
  nextDay,
}: TriageContainerProps) {
  const queryClient = useQueryClient();
  const triageQuery = useTriageTasks(search);
  const projectsQuery = useProjects();
  const initiativesQuery = useInitiatives();
  const peopleQuery = usePeople();

  const [expanded, setExpanded] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, CardDraft>>({});
  const [inlineNote, setInlineNote] = useState<InlineNoteState | null>(null);

  const allItems = triageQuery.data ?? [];
  const items = personFilter
    ? []
    : risksOnly
      ? allItems.filter((entry) => entry.data.risk)
      : allItems;

  // Drop drafts for tasks that left Triage or were removed
  useEffect(() => {
    const activeIds = new Set(allItems.map((e) => e.data.id));
    setDrafts((prev) => {
      let changed = false;
      const next: Record<string, CardDraft> = {};
      for (const [id, val] of Object.entries(prev)) {
        if (activeIds.has(id)) {
          next[id] = val;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allItems]);

  const activeProjects = (projectsQuery.data ?? [])
    .map((e) => e.data)
    .filter((p) => !p.archived);
  const activeInitiatives = (initiativesQuery.data ?? [])
    .map((e) => e.data)
    .filter((i) => !i.archived);
  const activePeople = (peopleQuery.data ?? [])
    .map((e) => e.data)
    .filter((p) => !p.archived);

  const peopleBySlug = new Map<string, Person>();
  for (const entry of peopleQuery.data ?? []) {
    peopleBySlug.set(entry.data.slug, entry.data);
  }
  const projectsBySlug = new Map<string, Project>();
  for (const entry of projectsQuery.data ?? []) {
    projectsBySlug.set(entry.data.slug, entry.data);
  }
  const initiativesBySlug = new Map<string, Initiative>();
  for (const entry of initiativesQuery.data ?? []) {
    initiativesBySlug.set(entry.data.slug, entry.data);
  }

  const invalidateAllTaskViews = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
  };

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      patch,
      etag,
    }: {
      id: string;
      patch: UpdateTaskPatch;
      etag: string;
    }) => window.intheloop.tasks.update(id, patch, etag),
    onSuccess: (_updated, vars) => {
      setActionError(null);
      setDrafts((prev) => {
        if (!(vars.id in prev)) return prev;
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      invalidateAllTaskViews();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, etag }: { id: string; etag: string }) =>
      window.intheloop.tasks.remove(id, etag),
    onSuccess: (_res, vars) => {
      setActionError(null);
      setConfirmDeleteId(null);
      if (inlineNote?.taskId === vars.id) {
        setInlineNote(null);
      }
      invalidateAllTaskViews();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const updateDraft = (task: Task, updater: (prev: CardDraft) => CardDraft) => {
    setDrafts((prev) => ({
      ...prev,
      [task.id]: updater(prev[task.id] ?? draftFromTask(task)),
    }));
  };

  const togglePersonInDraft = (task: Task, slug: string) => {
    updateDraft(task, (prev) => ({
      ...prev,
      people: prev.people.includes(slug)
        ? prev.people.filter((p) => p !== slug)
        : [...prev.people, slug],
    }));
  };

  const openInlineNote = async (taskId: string) => {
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
      setInlineNote((prev) =>
        prev && prev.taskId === taskId
          ? {
              taskId,
              text: doc.text,
              etag: doc.etag,
              loading: false,
              saving: false,
              error: null,
            }
          : prev,
      );
    } catch (err) {
      setInlineNote((prev) =>
        prev && prev.taskId === taskId
          ? { ...prev, loading: false, error: formatErrorMessage(err) }
          : prev,
      );
    }
  };

  const saveInlineNote = async () => {
    if (!inlineNote || readOnly || inlineNote.saving) return;
    const { taskId, text, etag } = inlineNote;
    setInlineNote((prev) =>
      prev ? { ...prev, saving: true, error: null } : prev,
    );
    try {
      const saved = await window.intheloop.tasks.note.save(taskId, text, etag);
      queryClient.setQueryData(queryKeys.taskNote(taskId), saved);
      setInlineNote((prev) =>
        prev && prev.taskId === taskId
          ? {
              ...prev,
              text: saved.text,
              etag: saved.etag,
              saving: false,
              error: null,
            }
          : prev,
      );
    } catch (err) {
      setInlineNote((prev) =>
        prev && prev.taskId === taskId
          ? { ...prev, saving: false, error: formatErrorMessage(err) }
          : prev,
      );
    }
  };

  if (items.length === 0) {
    return null;
  }

  return (
    <div
      className={`sec triage-container${expanded ? "" : " collapsed"}`}
      role="region"
      aria-label="Triage"
      onClick={
        !expanded
          ? () => {
              setExpanded(true);
            }
          : undefined
      }
    >
      <div className="triage-container-head">
        <h2 className="sech triage-heading">
          <span>Triage</span>
          <span className="triage-count-badge">{items.length}</span>
        </h2>
        <div className="triage-container-head-right">
          {expanded && (
            <span className="muted small">
              Assign a project to dispatch
            </span>
          )}
          <button
            type="button"
            className="triage-toggle-btn"
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse Triage" : "Expand Triage"}
            title={expanded ? "Collapse Triage" : "Expand Triage"}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
          >
            <NavIcon
              name="chevronDown"
              size={16}
              className={`triage-toggle-icon${expanded ? " open" : ""}`}
            />
          </button>
        </div>
      </div>

      {expanded && actionError && (
        <div className="err" role="alert">
          {actionError}
        </div>
      )}

      {expanded && (
        <div className="triage-list">
          {items.map(({ data: task, etag }) => {
            const draft = drafts[task.id] ?? draftFromTask(task);
            const dirty = isDraftDirty(task, draft);
            // Only a project takes a task out of Triage, so only a project enables dispatch.
            const hasAssignment = Boolean(draft.project);
            const isConfirmingDelete = confirmDeleteId === task.id;
            const isNoteOpen = inlineNote?.taskId === task.id;
            const rowBusy =
              updateMutation.isPending || deleteMutation.isPending;
            const assignHint = hasAssignment
              ? undefined
              : "Choose a project first";

            return (
              <article key={task.id} className="card triage-card">
                <div className="triage-head">
                  <div className="triage-title-wrap">
                    {draft.risk && <RiskBadge />}
                    {draft.blocked && (
                      <span className="blocked-chip">Blocked</span>
                    )}
                    <Link to={`/tasks/${task.id}`} className="triage-title">
                      {task.title}
                    </Link>
                    {task.recurringId && (
                      <span className="chip c-gray" title="Recurring task">
                        Repeats ↻
                      </span>
                    )}
                    {task.source?.kind === "day_log" && (
                      <span className="chip c-gray">Day log</span>
                    )}
                  </div>

                  <div className="triage-people">
                    {draft.people.map((slug) => {
                      const name = peopleBySlug.get(slug)?.name ?? slug;
                      return (
                        <span
                          key={slug}
                          {...avatarProps(slug, peopleBySlug.get(slug)?.color)}
                          title={name}
                        >
                          {initials(name)}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="triage-controls">
                  <div className="field">
                    <label htmlFor={`triage-project-${task.id}`}>
                      Project
                      {!hasAssignment && (
                        <span className="req-dot" aria-hidden="true" />
                      )}
                    </label>
                    <select
                      id={`triage-project-${task.id}`}
                      className="input"
                      aria-label={`Project for ${task.title}`}
                      value={draft.project}
                      disabled={readOnly || rowBusy}
                      onChange={(e) => {
                        const value = e.target.value;
                        updateDraft(task, (prev) => ({
                          ...prev,
                          project: value,
                        }));
                      }}
                    >
                      <option value="">None</option>
                      {activeProjects.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.name}
                        </option>
                      ))}
                      {task.project &&
                        !activeProjects.some(
                          (p) => p.slug === task.project,
                        ) && (
                          <option value={task.project}>
                            {projectsBySlug.get(task.project)?.name ??
                              task.project}
                          </option>
                        )}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor={`triage-initiative-${task.id}`}>
                      Initiative
                    </label>
                    <select
                      id={`triage-initiative-${task.id}`}
                      className="input"
                      aria-label={`Initiative for ${task.title}`}
                      value={draft.initiative}
                      disabled={readOnly || rowBusy}
                      onChange={(e) => {
                        const value = e.target.value;
                        updateDraft(task, (prev) => ({
                          ...prev,
                          initiative: value,
                        }));
                      }}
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
                            {initiativesBySlug.get(task.initiative)?.name ??
                              task.initiative}
                          </option>
                        )}
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor={`triage-priority-${task.id}`}>
                      Priority
                    </label>
                    <select
                      id={`triage-priority-${task.id}`}
                      className="input"
                      aria-label={`Priority for ${task.title}`}
                      value={draft.priority}
                      disabled={readOnly || rowBusy}
                      onChange={(e) => {
                        const value = e.target.value as Priority;
                        updateDraft(task, (prev) => ({
                          ...prev,
                          priority: value,
                        }));
                      }}
                    >
                      <option value="later">Later</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor={`triage-due-${task.id}`}>Due</label>
                    <div className="triage-due-wrap">
                      <DateField
                        id={`triage-due-${task.id}`}
                        aria-label={`Due date for ${task.title}`}
                        value={draft.due}
                        disabled={readOnly || rowBusy}
                        onChange={(value) => {
                          updateDraft(task, (prev) => ({
                            ...prev,
                            due: value,
                          }));
                        }}
                      />
                      {today && (
                        <>
                          <button
                            type="button"
                            className="btn sm"
                            disabled={readOnly || rowBusy}
                            onClick={() =>
                              updateDraft(task, (prev) => ({
                                ...prev,
                                due: today,
                              }))
                            }
                          >
                            Today
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            disabled={readOnly || rowBusy}
                            onClick={() =>
                              updateDraft(task, (prev) => ({
                                ...prev,
                                due: nextDay ?? addDays(today, 1),
                              }))
                            }
                          >
                            Next day
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {activePeople.length > 0 && (
                  <div
                    className="triage-people-picker"
                    role="group"
                    aria-label={`People for ${task.title}`}
                  >
                    <span className="triage-people-label">
                      People
                    </span>
                    {activePeople.map((person) => {
                      const selected = draft.people.includes(person.slug);
                      return (
                        <button
                          key={person.slug}
                          type="button"
                          className={`fchip${selected ? " on" : ""}`}
                          aria-pressed={selected}
                          disabled={readOnly || rowBusy}
                          onClick={() => togglePersonInDraft(task, person.slug)}
                        >
                          {person.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isNoteOpen && inlineNote && (
                  <div className="triage-inline-note">
                    <label
                      htmlFor={`triage-note-${task.id}`}
                      className="sr-only"
                    >
                      Notes for {task.title}
                    </label>
                    <textarea
                      id={`triage-note-${task.id}`}
                      className="mono input"
                      aria-label={`Notes for ${task.title}`}
                      placeholder="Write task notes in Markdown…"
                      value={
                        inlineNote.loading ? "Loading note…" : inlineNote.text
                      }
                      disabled={
                        readOnly || inlineNote.loading || inlineNote.saving
                      }
                      onChange={(e) =>
                        setInlineNote((prev) =>
                          prev && prev.taskId === task.id
                            ? { ...prev, text: e.target.value }
                            : prev,
                        )
                      }
                    />
                    {inlineNote.error && (
                      <div className="err" role="alert">
                        {inlineNote.error}
                      </div>
                    )}
                    <div className="triage-inline-note-actions">
                      <span className="mono muted small">
                        tasks/{task.id}.md
                      </span>
                      <div className="triage-actions">
                        <button
                          type="button"
                          className="btn sm pri-b"
                          disabled={
                            readOnly || inlineNote.loading || inlineNote.saving
                          }
                          onClick={() => void saveInlineNote()}
                        >
                          {inlineNote.saving ? "Saving…" : "Save note"}
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={inlineNote.saving}
                          onClick={() => setInlineNote(null)}
                        >
                          Close note
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="triage-footer">
                  <div className="triage-flags">
                    <button
                      type="button"
                      className={`fchip${draft.risk ? " on" : ""}`}
                      aria-pressed={draft.risk}
                      aria-label={`Risk for ${task.title}`}
                      disabled={readOnly || rowBusy}
                      onClick={() =>
                        updateDraft(task, (prev) => ({
                          ...prev,
                          risk: !prev.risk,
                        }))
                      }
                    >
                      Risk
                    </button>
                    <button
                      type="button"
                      className={`fchip${draft.blocked ? " on" : ""}`}
                      aria-pressed={draft.blocked}
                      aria-label={`Blocked for ${task.title}`}
                      disabled={readOnly || rowBusy}
                      onClick={() =>
                        updateDraft(task, (prev) => ({
                          ...prev,
                          blocked: !prev.blocked,
                        }))
                      }
                    >
                      Blocked
                    </button>
                    <button
                      type="button"
                      className={`btn sm${isNoteOpen ? " on" : ""}`}
                      aria-pressed={isNoteOpen}
                      aria-label={`Notes for ${task.title}`}
                      disabled={rowBusy}
                      onClick={() => void openInlineNote(task.id)}
                    >
                      Note
                    </button>
                  </div>

                  <div className="triage-actions">
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          className="btn sm dan"
                          disabled={readOnly || rowBusy}
                          onClick={() =>
                            deleteMutation.mutate({ id: task.id, etag })
                          }
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={rowBusy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        {dirty && !hasAssignment && (
                          <button
                            type="button"
                            className="btn sm"
                            aria-label={`Save changes for ${task.title}`}
                            disabled={readOnly || rowBusy}
                            onClick={() =>
                              updateMutation.mutate({
                                id: task.id,
                                patch: buildTaskPatch(draft),
                                etag,
                              })
                            }
                          >
                            Save
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn sm"
                          aria-label={`Delete ${task.title}`}
                          disabled={readOnly || rowBusy}
                          onClick={() => setConfirmDeleteId(task.id)}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          aria-label={`Start ${task.title}`}
                          title={assignHint}
                          disabled={readOnly || rowBusy || !hasAssignment}
                          onClick={() =>
                            updateMutation.mutate({
                              id: task.id,
                              patch: buildTaskPatch(draft, "in_progress"),
                              etag,
                            })
                          }
                        >
                          Start
                        </button>
                        <button
                          type="button"
                          className="btn sm pri-b"
                          aria-label={`Move ${task.title} to To do`}
                          title={assignHint}
                          disabled={readOnly || rowBusy || !hasAssignment}
                          onClick={() =>
                            updateMutation.mutate({
                              id: task.id,
                              patch: buildTaskPatch(draft, "todo"),
                              etag,
                            })
                          }
                        >
                          To do
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
