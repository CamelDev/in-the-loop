import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type {
  CreatePersonInput,
  Person,
  ProjectColor,
  UpdatePersonPatch,
  WithEtag,
} from "../api/types";
import {
  queryKeys,
  useMeta,
  usePeople,
  usePersonDeleteImpact,
  useTasks,
} from "../api/queries";
import { ColorPicker } from "../components/ColorPicker";
import { ConflictBanner } from "../components/ConflictBanner";
import { formatErrorMessage, getErrorCode, pluralize } from "../utils/date";
import { renderSafeMarkdown } from "../utils/markdown";
import {
  avatarProps,
  extractConflictPayload,
  initials,
  suggestPersonSlug,
} from "../utils/ui";

type PeopleFilter = "active" | "archived";
type PersonDialogState = { kind: "create" } | { kind: "edit"; slug: string } | null;

interface PersonConflictState {
  patch: UpdatePersonPatch;
  current?: WithEtag<Person>;
  message: string;
}

function firstNameOf(name: string): string {
  const token = name.trim().split(/\s+/)[0] ?? "";
  return token;
}

/** People directory and modal editor with @handle slug suggestion, duplicate-name notice, and safe deletion. */
export function PeopleScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<PeopleFilter>("active");
  const [dialog, setDialog] = useState<PersonDialogState>(null);

  // Create form state
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newSlugEdited, setNewSlugEdited] = useState(false);
  const [newRole, setNewRole] = useState("");
  const [newColor, setNewColor] = useState<ProjectColor | "">("");
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [notesMode, setNotesMode] = useState<"edit" | "preview">("edit");
  const [editColor, setEditColor] = useState<ProjectColor | "">("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editConflict, setEditConflict] = useState<PersonConflictState | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const metaQuery = useMeta();
  const peopleQuery = usePeople();
  const openTasksQuery = useTasks();

  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);

  const allPeople = useMemo(
    () =>
      [...(peopleQuery.data ?? [])].sort((a, b) =>
        a.data.name.localeCompare(b.data.name, undefined, { sensitivity: "base" }),
      ),
    [peopleQuery.data],
  );
  const existingSlugs = useMemo(() => allPeople.map((e) => e.data.slug), [allPeople]);

  const activePeople = useMemo(
    () => allPeople.filter((e) => !e.data.archived),
    [allPeople],
  );
  const archivedPeople = useMemo(
    () => allPeople.filter((e) => Boolean(e.data.archived)),
    [allPeople],
  );

  const visiblePeople = statusFilter === "active" ? activePeople : archivedPeople;

  const editingSlug = dialog?.kind === "edit" ? dialog.slug : undefined;

  const selectedEntry = useMemo(
    () => (editingSlug ? allPeople.find((e) => e.data.slug === editingSlug) : undefined),
    [allPeople, editingSlug],
  );

  useEffect(() => {
    if (!dialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDialog(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog]);

  useEffect(() => {
    if (!selectedEntry) return;
    setEditName(selectedEntry.data.name);
    setEditRole(selectedEntry.data.role ?? "");
    setEditNotes(selectedEntry.data.notes ?? "");
    setNotesMode(selectedEntry.data.notes?.trim() ? "preview" : "edit");
    setEditColor(selectedEntry.data.color ?? "");
    setEditError(null);
    setEditConflict(null);
    setConfirmingDelete(false);
  }, [selectedEntry?.data.slug, selectedEntry?.etag]);

  const deleteImpactQuery = usePersonDeleteImpact(selectedEntry?.data.slug);

  const itemSummaryBySlug = useMemo(() => {
    const map = new Map<
      string,
      { openTasks: number; waitingOnThem: number; blockers: number; risks: number }
    >();
    const ensure = (slug: string) => {
      let entry = map.get(slug);
      if (!entry) {
        entry = { openTasks: 0, waitingOnThem: 0, blockers: 0, risks: 0 };
        map.set(slug, entry);
      }
      return entry;
    };

    for (const { data: task } of openTasksQuery.data ?? []) {
      if (task.status === "done") continue;
      for (const p of new Set(task.people)) {
        const entry = ensure(p);
        entry.openTasks++;
        if (task.risk) entry.risks++;
        if (task.blocked) entry.blockers++;
      }
      if (task.waitingOn) {
        ensure(task.waitingOn).waitingOnThem++;
      }
    }

    return map;
  }, [openTasksQuery.data]);

  const formatPersonSummary = (slug: string): string => {
    const stats = itemSummaryBySlug.get(slug);
    if (!stats) return "No open items";
    const parts: string[] = [];
    if (stats.openTasks > 0) {
      parts.push(`${stats.openTasks} ${pluralize(stats.openTasks, "open task")}`);
    }
    if (stats.blockers > 0) {
      parts.push(`${stats.blockers} ${pluralize(stats.blockers, "blocker")}`);
    }
    if (stats.waitingOnThem > 0) {
      parts.push(`waiting on them for ${stats.waitingOnThem}`);
    }
    if (stats.risks > 0 && parts.length < 3) {
      parts.push(`${stats.risks} ${pluralize(stats.risks, "risk")}`);
    }
    return parts.length > 0 ? parts.join(" · ") : "No open items";
  };

  const duplicateFirstName = useMemo(() => {
    if (!selectedEntry) return null;
    const targetFirst = firstNameOf(editName || selectedEntry.data.name).toLowerCase();
    if (!targetFirst) return null;
    const match = allPeople.find(
      (e) =>
        e.data.slug !== selectedEntry.data.slug &&
        firstNameOf(e.data.name).toLowerCase() === targetFirst,
    );
    return match ? firstNameOf(editName || selectedEntry.data.name) : null;
  }, [allPeople, selectedEntry, editName]);

  const invalidatePeople = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.people });
    void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const createMutation = useMutation({
    mutationFn: (input: CreatePersonInput) => window.intheloop.people.create(input),
    onSuccess: () => {
      setCreateError(null);
      setNewName("");
      setNewSlug("");
      setNewSlugEdited(false);
      setNewRole("");
      setNewColor("");
      setStatusFilter("active");
      setDialog(null);
      invalidatePeople();
    },
    onError: (err) => setCreateError(formatErrorMessage(err)),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      slug,
      patch,
      etag,
    }: {
      slug: string;
      patch: UpdatePersonPatch;
      etag: string;
    }) => window.intheloop.people.update(slug, patch, etag),
    onSuccess: (updated) => {
      setEditError(null);
      setEditConflict(null);
      setEditName(updated.data.name);
      setEditRole(updated.data.role ?? "");
      setEditNotes(updated.data.notes ?? "");
      setEditColor(updated.data.color ?? "");
      setDialog(null);
      invalidatePeople();
    },
    onError: (err, vars) => {
      if (getErrorCode(err) === "conflict") {
        setEditConflict({
          patch: vars.patch,
          current: extractConflictPayload<Person>(err),
          message: formatErrorMessage(err),
        });
        setEditError(null);
      } else {
        setEditError(formatErrorMessage(err));
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (slug: string) => window.intheloop.people.delete(slug),
    onSuccess: () => {
      setEditError(null);
      setEditConflict(null);
      setConfirmingDelete(false);
      setDialog(null);
      invalidatePeople();
    },
    onError: (err) => setEditError(formatErrorMessage(err)),
  });

  const startCreateMode = () => {
    setCreateError(null);
    setNewName("");
    setNewSlug("");
    setNewSlugEdited(false);
    setNewRole("");
    setNewColor("");
    setDialog({ kind: "create" });
  };

  const handleOpenEditPerson = (slug: string) => {
    setConfirmingDelete(false);
    setEditError(null);
    setEditConflict(null);
    setDialog({ kind: "edit", slug });
  };

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    const slug = newSlug.trim().replace(/^@+/, "");
    const role = newRole.trim();
    if (!name || !slug || readOnly || createMutation.isPending) return;
    createMutation.mutate({
      slug,
      name,
      ...(role ? { role } : {}),
      ...(newColor ? { color: newColor } : {}),
    });
  };

  const handleEditSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedEntry || readOnly || updateMutation.isPending) return;
    const name = editName.trim();
    const role = editRole.trim();
    if (!name) return;
    updateMutation.mutate({
      slug: selectedEntry.data.slug,
      patch: {
        name,
        role: role || undefined,
        notes: editNotes.trim() ? editNotes : undefined,
        color: editColor || undefined,
      },
      etag: selectedEntry.etag,
    });
  };

  const handleReloadConflict = async () => {
    const current = editConflict?.current;
    if (current) {
      setEditName(current.data.name);
      setEditRole(current.data.role ?? "");
      setEditNotes(current.data.notes ?? "");
      setEditColor(current.data.color ?? "");
    }
    setEditConflict(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.people });
  };

  const handleKeepMineConflict = () => {
    if (!selectedEntry || !editConflict?.current) return;
    updateMutation.mutate({
      slug: selectedEntry.data.slug,
      patch: editConflict.patch,
      etag: editConflict.current.etag,
    });
  };

  const impact = deleteImpactQuery.data;

  return (
    <main className="single-col people-main">
      <section className="mainc" aria-label="People directory">
        <header className="project-header">
          <div>
            <h1>People</h1>
            <p className="sub">
              Tag people with @ in quick add and the day log. Filter My Day by a person to batch
              your conversations.
            </p>
          </div>
          <button
            type="button"
            className="btn pri-b"
            disabled={readOnly}
            onClick={startCreateMode}
          >
            New person
          </button>
        </header>

        <div className="filters" role="group" aria-label="Filter people">
          <button
            type="button"
            className={`fchip${statusFilter === "active" ? " on" : ""}`}
            aria-pressed={statusFilter === "active"}
            onClick={() => setStatusFilter("active")}
          >
            Active · {activePeople.length}
          </button>
          <button
            type="button"
            className={`fchip${statusFilter === "archived" ? " on" : ""}`}
            aria-pressed={statusFilter === "archived"}
            onClick={() => setStatusFilter("archived")}
          >
            Archived · {archivedPeople.length}
          </button>
        </div>

        {peopleQuery.isError && (
          <div className="err" role="alert">
            {formatErrorMessage(peopleQuery.error)}
          </div>
        )}

        {peopleQuery.isLoading ? (
          <p className="muted">Loading people…</p>
        ) : (
          <div className="card people-list">
            {visiblePeople.length === 0 ? (
              <div className="people-empty">
                <span className="muted">
                  {statusFilter === "active" ? "No active people yet." : "No archived people."}
                </span>
              </div>
            ) : (
              visiblePeople.map(({ data: person }) => (
                <div key={person.slug} className="person-row">
                  <button
                    type="button"
                    className="person-select-btn"
                    onClick={() => handleOpenEditPerson(person.slug)}
                  >
                    <span
                      {...avatarProps(person.slug, person.color, "person-av")}
                      aria-hidden="true"
                    >
                      {initials(person.name)}
                    </span>
                    <span className="person-info">
                      <span className="person-name">
                        {person.name}{" "}
                        <span className="muted person-handle">@{person.slug}</span>
                      </span>
                      {person.role && <span className="muted small">{person.role}</span>}
                    </span>
                    <span className="muted small person-summary">
                      {formatPersonSummary(person.slug)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => handleOpenEditPerson(person.slug)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      navigate(`/initiatives?person=${encodeURIComponent(person.slug)}`)
                    }
                  >
                    Show items
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {dialog?.kind === "create" && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !createMutation.isPending) {
              setDialog(null);
            }
          }}
        >
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-person-heading"
          >
            <h2 id="new-person-heading">New person</h2>
            <form className="panel-form" onSubmit={handleCreateSubmit}>
              <div className="field">
                <label htmlFor="new-person-name">Name</label>
                <input
                  id="new-person-name"
                  type="text"
                  className="input"
                  placeholder="Anna Kowalska"
                  value={newName}
                  disabled={readOnly || createMutation.isPending}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setNewName(nextName);
                    if (!newSlugEdited) {
                      setNewSlug(suggestPersonSlug(nextName, existingSlugs));
                    }
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="new-person-slug">Handle</label>
                <div className="handle-input-wrap">
                  <span className="muted mono" aria-hidden="true">
                    @
                  </span>
                  <input
                    id="new-person-slug"
                    type="text"
                    className="input mono handle-input"
                    placeholder="anna-k"
                    value={newSlug}
                    disabled={readOnly || createMutation.isPending}
                    onChange={(e) => {
                      setNewSlugEdited(true);
                      setNewSlug(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="new-person-role">Role or context</label>
                <input
                  id="new-person-role"
                  type="text"
                  className="input"
                  placeholder="Finance, Q1 budget"
                  value={newRole}
                  disabled={readOnly || createMutation.isPending}
                  onChange={(e) => setNewRole(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="new-person-color">Color</label>
                <ColorPicker
                  id="new-person-color"
                  value={newColor}
                  allowAuto
                  disabled={readOnly || createMutation.isPending}
                  onChange={(next) => setNewColor(next)}
                />
              </div>

              {createError && (
                <div className="err" role="alert">
                  {createError}
                </div>
              )}

              <div className="panel-actions">
                <button
                  type="submit"
                  className="btn pri-b"
                  disabled={
                    readOnly ||
                    createMutation.isPending ||
                    !newName.trim() ||
                    !newSlug.trim()
                  }
                >
                  Create
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={createMutation.isPending}
                  onClick={() => setDialog(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {dialog?.kind === "edit" && selectedEntry && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              !updateMutation.isPending &&
              !deleteMutation.isPending
            ) {
              setDialog(null);
            }
          }}
        >
          <div
            className="modal-dialog modal-dialog-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-person-heading"
          >
            <h2 id="edit-person-heading">Edit person</h2>

            {editConflict && (
              <ConflictBanner
                message={editConflict.message}
                busy={updateMutation.isPending}
                onReload={() => void handleReloadConflict()}
                onKeepMine={handleKeepMineConflict}
              />
            )}

            <form className="panel-form" onSubmit={handleEditSubmit}>
              <div className="field">
                <label htmlFor="edit-person-name">Name</label>
                <input
                  id="edit-person-name"
                  type="text"
                  className="input"
                  value={editName}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(e) => setEditName(e.target.value)}
                />
              </div>

              <div className="field">
                <span className="flabel">Handle</span>
                <div className="input handle-readonly">
                  <span className="mono small">@{selectedEntry.data.slug}</span>
                  <span className="muted small">fixed</span>
                </div>
              </div>

              <div className="field">
                <label htmlFor="edit-person-role">Role or context</label>
                <input
                  id="edit-person-role"
                  type="text"
                  className="input"
                  value={editRole}
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(e) => setEditRole(e.target.value)}
                />
              </div>

              <div className="field">
                <div className="card-head">
                  <label htmlFor="edit-person-notes" className="flabel">
                    Notes
                  </label>
                  <div className="seg" role="group" aria-label="Notes view">
                    <button
                      type="button"
                      className={`seg-btn${notesMode === "edit" ? " on" : ""}`}
                      aria-pressed={notesMode === "edit"}
                      onClick={() => setNotesMode("edit")}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={`seg-btn${notesMode === "preview" ? " on" : ""}`}
                      aria-pressed={notesMode === "preview"}
                      onClick={() => setNotesMode("preview")}
                    >
                      Preview
                    </button>
                  </div>
                </div>
                {notesMode === "edit" ? (
                  <textarea
                    id="edit-person-notes"
                    className="mono input"
                    rows={8}
                    value={editNotes}
                    disabled={readOnly || updateMutation.isPending}
                    placeholder="Write notes about this person in Markdown…"
                    onChange={(e) => setEditNotes(e.target.value)}
                    style={{
                      minHeight: "160px",
                      padding: "12px",
                      resize: "vertical",
                      lineHeight: 1.55,
                      fontVariantLigatures: "none",
                    }}
                  />
                ) : editNotes.trim().length > 0 ? (
                  <div
                    className="md-preview"
                    aria-label="Notes preview"
                    dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(editNotes) }}
                  />
                ) : (
                  <p className="muted">No notes yet.</p>
                )}
              </div>

              <div className="field">
                <label htmlFor="edit-person-color">Color</label>
                <ColorPicker
                  id="edit-person-color"
                  value={editColor}
                  allowAuto
                  disabled={readOnly || updateMutation.isPending}
                  onChange={(next) => setEditColor(next)}
                />
              </div>

              {duplicateFirstName && (
                <p className="muted small duplicate-notice">
                  Another person is also called {duplicateFirstName}. Typing @
                  {duplicateFirstName.toLowerCase()} asks which one you mean.
                </p>
              )}

              {editError && (
                <div className="err" role="alert">
                  {editError}
                </div>
              )}

              <div className="panel-actions">
                <button
                  type="submit"
                  className="btn pri-b"
                  disabled={readOnly || updateMutation.isPending || !editName.trim()}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={readOnly || updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({
                      slug: selectedEntry.data.slug,
                      patch: { archived: !selectedEntry.data.archived },
                      etag: selectedEntry.etag,
                    })
                  }
                >
                  {selectedEntry.data.archived ? "Unarchive" : "Archive"}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={updateMutation.isPending || deleteMutation.isPending}
                  onClick={() => setDialog(null)}
                >
                  Cancel
                </button>
              </div>
            </form>

            <div className="person-delete-box">
              {confirmingDelete ? (
                <div className="panel-form">
                  <span className="small">
                    <strong>Delete {selectedEntry.data.name}?</strong>
                  </span>
                  {impact && (
                    <span className="muted small">
                      Removes {selectedEntry.data.name} from {impact.tasks}{" "}
                      {pluralize(impact.tasks, "task")} and {impact.rules}{" "}
                      {pluralize(impact.rules, "repeat rule")} after you confirm. The items stay.
                    </span>
                  )}
                  <div className="panel-actions">
                    <button
                      type="button"
                      className="btn danger"
                      disabled={readOnly || deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(selectedEntry.data.slug)}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={deleteMutation.isPending}
                      onClick={() => setConfirmingDelete(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={readOnly || deleteMutation.isPending}
                    onClick={() => setConfirmingDelete(true)}
                  >
                    Delete person…
                  </button>
                  {impact && (
                    <span className="muted small">
                      Removes {selectedEntry.data.name} from {impact.tasks}{" "}
                      {pluralize(impact.tasks, "task")} and {impact.rules}{" "}
                      {pluralize(impact.rules, "repeat rule")} after you confirm. The items stay.
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
