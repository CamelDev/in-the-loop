import { useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type {
  CreateInitiativeInput,
  Initiative,
  InitiativeSummary,
  Person,
  Priority,
  Project,
  ProjectColor,
  WallFilter,
  WallItem,
  WallItemType,
} from "../api/types";
import {
  queryKeys,
  useClock,
  useInitiatives,
  useInitiativeSummary,
  useMeta,
  usePeople,
  useProjects,
  useWall,
} from "../api/queries";
import { formatDueDate, formatErrorMessage, formatShortDayDate, pluralize } from "../utils/date";
import { ColorPicker } from "../components/ColorPicker";
import { DateField } from "../components/DateField";
import { DependencyBadge } from "../components/DependencyBadge";
import { ExternalTicketChip, LinksCountBadge } from "../components/TaskLinksBadges";
import { PriorityIcon } from "../components/PriorityIcon";
import { RiskBadge } from "../components/RiskBadge";
import { avatarProps, dotProps, initials, personDotProps, suggestEntitySlug } from "../utils/ui";

type WallSortMode = "priority" | "due";

const PRIORITY_RANK: Record<Priority, number> = {
  high: 0,
  normal: 1,
  later: 2,
};

function compareDue(aDue?: string, bDue?: string): number {
  if (aDue && bDue) return aDue.localeCompare(bDue);
  if (aDue) return -1;
  if (bDue) return 1;
  return 0;
}

function compareWallItems(a: WallItem, b: WallItem, sortBy: WallSortMode): number {
  const priDiff =
    (PRIORITY_RANK[a.task.priority] ?? 1) - (PRIORITY_RANK[b.task.priority] ?? 1);
  const dueDiff = compareDue(a.task.due, b.task.due);
  if (sortBy === "due") {
    if (dueDiff !== 0) return dueDiff;
    if (priDiff !== 0) return priDiff;
  } else {
    if (priDiff !== 0) return priDiff;
    if (dueDiff !== 0) return dueDiff;
  }
  return a.task.title.localeCompare(b.task.title, undefined, { sensitivity: "base" });
}

function compareByName<T extends { name: string; slug: string }>(a: T, b: T): number {
  const byName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return byName !== 0 ? byName : a.slug.localeCompare(b.slug);
}

/** Initiatives wall: combinable filters, blockers, tasks, initiative summary aside. */
export function InitiativesScreen() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const openTask = (e: MouseEvent<HTMLElement>, id: string) => {
    if ((e.target as HTMLElement).closest("a,button,input,select,textarea,label")) return;
    navigate(`/tasks/${id}`);
  };

  const selectedInitiative = searchParams.get("initiative") || undefined;
  const selectedPerson = searchParams.get("person") || undefined;

  const [selectedType, setSelectedType] = useState<WallItemType | null>(null);
  const [risksOnly, setRisksOnly] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [sortBy, setSortBy] = useState<WallSortMode>("priority");
  const [showArchivedInitiatives, setShowArchivedInitiatives] = useState(false);

  const [showNewInitiative, setShowNewInitiative] = useState(false);
  const [initName, setInitName] = useState("");
  const [initSlug, setInitSlug] = useState("");
  const [initSlugEdited, setInitSlugEdited] = useState(false);
  const [initDescription, setInitDescription] = useState("");
  const [initColor, setInitColor] = useState<ProjectColor | "">("");
  const [initDue, setInitDue] = useState("");
  const [initError, setInitError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const skipRenameBlurRef = useRef(false);

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const initiativesQuery = useInitiatives();
  const peopleQuery = usePeople();
  const projectsQuery = useProjects();

  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);
  const today = clockQuery.data?.today ?? meta?.today;

  const allInitiatives = useMemo(
    () => initiativesQuery.data ?? [],
    [initiativesQuery.data],
  );

  const activeInitiatives = useMemo(
    () =>
      allInitiatives
        .map((e) => e.data)
        .filter((i) => !i.archived)
        .sort(compareByName),
    [allInitiatives],
  );

  const archivedInitiatives = useMemo(
    () =>
      allInitiatives
        .map((e) => e.data)
        .filter((i) => Boolean(i.archived))
        .sort(compareByName),
    [allInitiatives],
  );

  const visibleInitiatives = useMemo(
    () =>
      showArchivedInitiatives
        ? [...activeInitiatives, ...archivedInitiatives].sort(compareByName)
        : activeInitiatives,
    [showArchivedInitiatives, activeInitiatives, archivedInitiatives],
  );

  const existingInitiativeSlugs = useMemo(
    () => allInitiatives.map((e) => e.data.slug),
    [allInitiatives],
  );

  const activePeople = useMemo(
    () =>
      (peopleQuery.data ?? [])
        .map((e) => e.data)
        .filter((p) => !p.archived)
        .sort(compareByName),
    [peopleQuery.data],
  );

  const initiativesBySlug = useMemo(() => {
    const map = new Map<string, Initiative>();
    for (const entry of allInitiatives) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [allInitiatives]);

  const peopleBySlug = useMemo(() => {
    const map = new Map<string, Person>();
    for (const entry of peopleQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [peopleQuery.data]);

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const entry of projectsQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [projectsQuery.data]);

  const trimmedSearch = searchInput.trim();
  const activeSearch = trimmedSearch.length >= 3 ? trimmedSearch : undefined;

  const wallFilter: WallFilter | undefined = useMemo(() => {
    if (!selectedInitiative && !selectedPerson && selectedType === null && !activeSearch) {
      return undefined;
    }
    return {
      ...(selectedInitiative ? { initiative: selectedInitiative } : {}),
      ...(selectedPerson ? { person: selectedPerson } : {}),
      ...(selectedType !== null ? { types: [selectedType] } : {}),
      ...(activeSearch ? { search: activeSearch } : {}),
    };
  }, [selectedInitiative, selectedPerson, selectedType, activeSearch]);

  const toggleType = (type: WallItemType) => {
    setSelectedType((prev) => (prev === type ? null : type));
  };

  const wallQuery = useWall(wallFilter);

  const summarySlug = selectedInitiative;
  const summaryInitiativeEntry = useMemo(
    () => (summarySlug ? allInitiatives.find((e) => e.data.slug === summarySlug) : undefined),
    [allInitiatives, summarySlug],
  );
  const summaryQuery = useInitiativeSummary(summarySlug);

  const allSummariesQueries = useQueries({
    queries: !selectedInitiative
      ? activeInitiatives.map((init) => ({
          queryKey: queryKeys.initiativeSummary(init.slug),
          queryFn: () => window.intheloop.views.initiativeSummary(init.slug),
        }))
      : [],
  });

  const allSummariesBySlug = useMemo(() => {
    const map = new Map<string, InitiativeSummary>();
    for (const q of allSummariesQueries) {
      if (q.data) {
        map.set(q.data.slug, q.data);
      }
    }
    return map;
  }, [allSummariesQueries]);

  const combinedSummary = useMemo(() => {
    if (selectedInitiative || activeInitiatives.length === 0) return null;
    let openTasks = 0;
    let overdue = 0;
    let openBlockers = 0;
    const peopleMap = new Map<string, InitiativeSummary["people"][number]>();

    for (const init of activeInitiatives) {
      const s = allSummariesBySlug.get(init.slug);
      if (!s) continue;
      openTasks += s.openTasks;
      overdue += s.overdue;
      openBlockers += s.openBlockers;
      for (const person of s.people) {
        const existing = peopleMap.get(person.slug);
        if (existing) {
          existing.taskCount += person.taskCount;
          existing.blockerCount += person.blockerCount;
          existing.total += person.total;
        } else {
          peopleMap.set(person.slug, { ...person });
        }
      }
    }

    const people = Array.from(peopleMap.values()).sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      const byName = a.name.localeCompare(b.name);
      return byName !== 0 ? byName : a.slug.localeCompare(b.slug);
    });

    return { openTasks, overdue, openBlockers, people };
  }, [selectedInitiative, activeInitiatives, allSummariesBySlug]);

  const allSummariesLoading =
    !selectedInitiative &&
    activeInitiatives.length > 0 &&
    allSummariesQueries.every((q) => q.isLoading);
  const allSummariesFirstError = !selectedInitiative
    ? allSummariesQueries.find((q) => q.isError)?.error
    : undefined;

  const setInitiativeParam = (slug: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (slug) {
      next.set("initiative", slug);
    } else {
      next.delete("initiative");
    }
    setSearchParams(next);
  };

  const setPersonParam = (slug: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (slug) {
      next.set("person", slug);
    } else {
      next.delete("person");
    }
    setSearchParams(next);
  };

  const invalidateWallData = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const createInitiativeMutation = useMutation({
    mutationFn: (input: CreateInitiativeInput) => window.intheloop.initiatives.create(input),
    onSuccess: () => {
      setInitError(null);
      setInitName("");
      setInitSlug("");
      setInitSlugEdited(false);
      setInitDescription("");
      setInitColor("");
      setInitDue("");
      setShowNewInitiative(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setInitError(formatErrorMessage(err)),
  });

  const unarchiveTaskMutation = useMutation({
    mutationFn: ({ id, etag }: { id: string; etag: string }) =>
      window.intheloop.tasks.update(id, { archived: undefined }, etag),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      invalidateWallData();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const updateInitiativeDueMutation = useMutation({
    mutationFn: ({ slug, due, etag }: { slug: string; due: string | undefined; etag: string }) =>
      window.intheloop.initiatives.update(slug, { due }, etag),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const updateInitiativeColorMutation = useMutation({
    mutationFn: ({
      slug,
      color,
      etag,
    }: {
      slug: string;
      color: ProjectColor | undefined;
      etag: string;
    }) => window.intheloop.initiatives.update(slug, { color }, etag),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInitiativeMutation = useMutation({
    mutationFn: ({ slug, name, etag }: { slug: string; name: string; etag: string }) =>
      window.intheloop.initiatives.update(slug, { name }, etag),
    onSuccess: () => {
      setActionError(null);
      setRenaming(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const updateInitiativeActiveMutation = useMutation({
    mutationFn: ({ slug, active, etag }: { slug: string; active: boolean; etag: string }) =>
      window.intheloop.initiatives.update(slug, { active }, etag),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const archiveInitiativeMutation = useMutation({
    mutationFn: ({ slug, etag }: { slug: string; etag: string }) =>
      window.intheloop.initiatives.update(slug, { archived: true }, etag),
    onSuccess: (_res, vars) => {
      setActionError(null);
      if (selectedInitiative === vars.slug && !showArchivedInitiatives) {
        setInitiativeParam(undefined);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const unarchiveInitiativeMutation = useMutation({
    mutationFn: ({ slug, etag }: { slug: string; etag: string }) =>
      window.intheloop.initiatives.update(slug, { archived: undefined }, etag),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const openNewInitiativeForm = () => {
    setShowNewInitiative(true);
    setInitError(null);
  };

  const handleInitiativeSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = initName.trim();
    const slug = initSlug.trim();
    const description = initDescription.trim();
    if (!name || !slug || readOnly || createInitiativeMutation.isPending) return;

    createInitiativeMutation.mutate({
      slug,
      name,
      ...(description ? { description } : {}),
      ...(initColor ? { color: initColor } : {}),
      ...(initDue ? { due: initDue } : {}),
    });
  };

  const renderWallItem = (item: WallItem) => {
    if (item.type === "blocker") {
      const { task } = item;
      const initNameLabel = task.initiative
        ? initiativesBySlug.get(task.initiative)?.name ?? task.initiative
        : undefined;
      const projectLabel = task.project
        ? projectsBySlug.get(task.project)?.name ?? task.project
        : undefined;
      return (
        <article
          key={`blocker-${task.id}`}
          className="sticky-card sticky-blocker clickable-card"
          onClick={(e) => openTask(e, task.id)}
        >
          <div className="sticky-card-body">
            <div className="sticky-card-head">
              <span className="sticky-kind">Task</span>
              <span className="sticky-when">
                {item.ageDays === 0 ? "Today" : `Day ${item.ageDays}`}
              </span>
            </div>
            <Link to={`/tasks/${task.id}`} className="sticky-task-link">
              <PriorityIcon priority={task.priority} />
              {task.title}
            </Link>
            <div className="board-card-badges">
              {task.blocked && <span className="blocked-chip">Blocked</span>}
              {task.risk && <RiskBadge />}
            </div>
          </div>
          <div className="sticky-card-foot">
            <div className="sticky-meta">
              {initNameLabel && <span className="sticky-pill sticky-pill-init">{initNameLabel}</span>}
              {projectLabel && <span className="sticky-pill">{projectLabel}</span>}
              {task.people.map((slug) => (
                <span key={slug} className="sticky-pill">
                  {peopleBySlug.get(slug)?.name ?? slug}
                </span>
              ))}
              {task.waitingOn && !task.people.includes(task.waitingOn) && (
                <span className="sticky-pill">
                  Waiting: {peopleBySlug.get(task.waitingOn)?.name ?? task.waitingOn}
                </span>
              )}
            </div>
          </div>
        </article>
      );
    }

    if (item.type === "archived") {
      const { task } = item;
      const initNameLabel = task.initiative
        ? initiativesBySlug.get(task.initiative)?.name ?? task.initiative
        : undefined;
      const projectLabel = task.project
        ? projectsBySlug.get(task.project)?.name ?? task.project
        : undefined;
      const completedDate = task.completedAt ? task.completedAt.slice(0, 10) : undefined;

      return (
        <article
          key={`archived-${task.id}`}
          className="sticky-card sticky-archived clickable-card"
          onClick={(e) => openTask(e, task.id)}
        >
          <div className="sticky-card-body">
            <div className="sticky-card-head">
              <span className="sticky-kind">Archived</span>
              {completedDate && (
                <span className="sticky-when">{formatShortDayDate(completedDate)}</span>
              )}
            </div>
            <Link to={`/tasks/${task.id}`} className="sticky-task-link task-done-title">
              <PriorityIcon priority={task.priority} />
              {task.title}
            </Link>
            <div className="board-card-badges">
              {task.risk && <RiskBadge />}
            </div>
          </div>
          <div className="sticky-card-foot">
            <div className="sticky-meta">
              {initNameLabel && <span className="sticky-pill sticky-pill-init">{initNameLabel}</span>}
              {projectLabel && <span className="sticky-pill">{projectLabel}</span>}
              {task.people.map((slug) => (
                <span key={slug} className="sticky-pill">
                  {peopleBySlug.get(slug)?.name ?? slug}
                </span>
              ))}
            </div>
            <div className="sticky-actions">
              <button
                type="button"
                className="btn sm"
                disabled={readOnly || unarchiveTaskMutation.isPending}
                onClick={() => unarchiveTaskMutation.mutate({ id: task.id, etag: item.etag })}
              >
                Unarchive
              </button>
            </div>
          </div>
        </article>
      );
    }

    const { task } = item;
    const isOverdue = Boolean(task.due && today && task.due < today);
    const initNameLabel = task.initiative
      ? initiativesBySlug.get(task.initiative)?.name ?? task.initiative
      : undefined;
    const projectLabel = task.project
      ? projectsBySlug.get(task.project)?.name ?? task.project
      : undefined;

    return (
      <article
        key={task.id}
        className="sticky-card sticky-task clickable-card"
        onClick={(e) => openTask(e, task.id)}
      >
        <div className="sticky-card-body">
          <div className="sticky-card-head">
            <span className="sticky-kind">Task</span>
            {task.due ? (
              today && (
                <span className={`due${isOverdue ? " late" : ""}`}>
                  {formatDueDate(task.due, today)}
                </span>
              )
            ) : (
              <span className="due inf" role="img" aria-label="No due date" title="No due date">
                <span aria-hidden="true">∞</span>
              </span>
            )}
          </div>
          <Link to={`/tasks/${task.id}`} className="sticky-task-link">
            <PriorityIcon priority={task.priority} />
            {task.title}
          </Link>
          <div className="board-card-badges">
            {task.risk && <RiskBadge />}
            <ExternalTicketChip external={task.external} stopPropagation />
            <LinksCountBadge links={task.links} />
            <DependencyBadge task={task} />
          </div>
        </div>
        <div className="sticky-card-foot">
          <div className="sticky-meta">
            {initNameLabel && <span className="sticky-pill sticky-pill-init">{initNameLabel}</span>}
            {projectLabel && <span className="sticky-pill">{projectLabel}</span>}
            {task.people.map((slug) => (
              <span key={slug} className="sticky-pill">
                {peopleBySlug.get(slug)?.name ?? slug}
              </span>
            ))}
            {task.waitingOn && !task.people.includes(task.waitingOn) && (
              <span className="sticky-pill">
                Waiting: {peopleBySlug.get(task.waitingOn)?.name ?? task.waitingOn}
              </span>
            )}
          </div>
        </div>
      </article>
    );
  };

  const wallItems = useMemo(() => {
    const items = wallQuery.data ?? [];
    const filtered = risksOnly ? items.filter((item) => item.task.risk) : items;
    return [...filtered].sort((a, b) => compareWallItems(a, b, sortBy));
  }, [wallQuery.data, risksOnly, sortBy]);
  const summary = summaryQuery.data;

  return (
    <main className="board-page">
      <header className="project-header">
        <div>
          <h1>Initiatives</h1>
          <p className="sub">Tasks and blockers across initiatives and people</p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn pri-b"
            disabled={readOnly}
            onClick={() => (showNewInitiative ? setShowNewInitiative(false) : openNewInitiativeForm())}
          >
            New initiative
          </button>
        </div>
      </header>

      {showNewInitiative && (
        <section className="card panel-card" aria-label="New initiative">
          <div className="card-head">
            <h2>New initiative</h2>
            <button
              type="button"
              className="btn sm"
              onClick={() => setShowNewInitiative(false)}
            >
              Cancel
            </button>
          </div>
          <form className="panel-form" onSubmit={handleInitiativeSubmit}>
            <div className="panel-grid">
              <div className="field">
                <label htmlFor="init-name">Name</label>
                <input
                  id="init-name"
                  type="text"
                  className="input"
                  placeholder="Website relaunch"
                  value={initName}
                  disabled={readOnly || createInitiativeMutation.isPending}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setInitName(nextName);
                    if (!initSlugEdited) {
                      setInitSlug(suggestEntitySlug(nextName, existingInitiativeSlugs));
                    }
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="init-slug">Slug</label>
                <input
                  id="init-slug"
                  type="text"
                  className="input mono"
                  placeholder="website-relaunch"
                  value={initSlug}
                  disabled={readOnly || createInitiativeMutation.isPending}
                  onChange={(e) => {
                    setInitSlugEdited(true);
                    setInitSlug(e.target.value);
                  }}
                />
              </div>
            </div>
            <div className="panel-grid">
              <div className="field">
                <label htmlFor="init-description">Description</label>
                <input
                  id="init-description"
                  type="text"
                  className="input"
                  placeholder="Optional summary or goal"
                  value={initDescription}
                  disabled={readOnly || createInitiativeMutation.isPending}
                  onChange={(e) => setInitDescription(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="init-due">Due date</label>
                <DateField
                  id="init-due"
                  value={initDue}
                  disabled={readOnly || createInitiativeMutation.isPending}
                  onChange={setInitDue}
                />
              </div>
              <div className="field">
                <label htmlFor="init-color">Color</label>
                <ColorPicker
                  id="init-color"
                  value={initColor}
                  allowAuto
                  disabled={readOnly || createInitiativeMutation.isPending}
                  onChange={(next) => setInitColor(next)}
                />
              </div>
            </div>
            {initError && (
              <div className="err" role="alert">
                {initError}
              </div>
            )}
            <div className="panel-actions">
              <button
                type="submit"
                className="btn pri-b"
                disabled={
                  readOnly ||
                  createInitiativeMutation.isPending ||
                  !initName.trim() ||
                  !initSlug.trim()
                }
              >
                Create initiative
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setShowNewInitiative(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="card filter-card">
        <div className="filter-row" role="search" aria-label="Filter by search">
          <label htmlFor="initiatives-search-filter" className="filter-label">
            Search
          </label>
          <div className="search-filter search-filter-wide">
            <input
              id="initiatives-search-filter"
              type="search"
              className={`search-filter-input${activeSearch ? " on" : ""}`}
              aria-label="Search tasks and notes"
              placeholder="Search title & notes (3+ chars)…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput.length > 0 && (
              <button
                type="button"
                className="search-filter-clear"
                aria-label="Clear search"
                onClick={() => setSearchInput("")}
              >
                ×
              </button>
            )}
          </div>
        </div>

        <div className="filter-row filter-row-split" role="group" aria-label="Filter by initiative">
          <span className="filter-label">Initiative</span>
          <div className="filter-chips">
            <button
              type="button"
              className={`fchip${!selectedInitiative ? " on" : ""}`}
              aria-pressed={!selectedInitiative}
              onClick={() => setInitiativeParam(undefined)}
            >
              All
            </button>
            {visibleInitiatives.map((init) => (
              <button
                key={init.slug}
                type="button"
                className={`fchip${selectedInitiative === init.slug ? " on" : ""}`}
                aria-pressed={selectedInitiative === init.slug}
                onClick={() => setInitiativeParam(init.slug)}
              >
                {init.color && <span {...dotProps(init.color)} aria-hidden="true" />}
                {init.archived ? `${init.name} (archived)` : init.name}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`fchip filter-row-end${showArchivedInitiatives ? " on" : ""}`}
            aria-pressed={showArchivedInitiatives}
            onClick={() => {
              const next = !showArchivedInitiatives;
              setShowArchivedInitiatives(next);
              if (!next && selectedInitiative && initiativesBySlug.get(selectedInitiative)?.archived) {
                setInitiativeParam(undefined);
              }
            }}
          >
            Show archived
          </button>
        </div>

        <div className="filter-row" role="group" aria-label="Filter by person">
          <span className="filter-label">Person</span>
          <div className="filter-chips">
            <button
              type="button"
              className={`fchip${!selectedPerson ? " on" : ""}`}
              aria-pressed={!selectedPerson}
              onClick={() => setPersonParam(undefined)}
            >
              Anyone
            </button>
            {activePeople.map((person) => (
              <button
                key={person.slug}
                type="button"
                className={`fchip${selectedPerson === person.slug ? " on" : ""}`}
                aria-pressed={selectedPerson === person.slug}
                onClick={() => setPersonParam(person.slug)}
              >
                <span {...personDotProps(person.slug, person.color)} aria-hidden="true" />
                {person.name}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-row" role="group" aria-label="Show item types">
          <span className="filter-label">Show</span>
          <div className="filter-chips">
            <button
              type="button"
              className={`fchip${selectedType === "task" ? " on" : ""}`}
              aria-pressed={selectedType === "task"}
              onClick={() => toggleType("task")}
            >
              Active
            </button>
            <button
              type="button"
              className={`fchip${selectedType === "blocker" ? " on" : ""}`}
              aria-pressed={selectedType === "blocker"}
              onClick={() => toggleType("blocker")}
            >
              Blocked
            </button>
            <button
              type="button"
              className={`fchip${risksOnly ? " on" : ""}`}
              aria-pressed={risksOnly}
              onClick={() => setRisksOnly((prev) => !prev)}
            >
              Risks
            </button>
            <button
              type="button"
              className={`fchip${selectedType === "archived" ? " on" : ""}`}
              aria-pressed={selectedType === "archived"}
              onClick={() => toggleType("archived")}
            >
              Archived
            </button>
          </div>

          <div className="filter-chips filter-row-end" role="group" aria-label="Sort items">
            <button
              type="button"
              className={`fchip${sortBy === "priority" ? " on" : ""}`}
              aria-pressed={sortBy === "priority"}
              onClick={() => setSortBy("priority")}
            >
              ↓ By priority
            </button>
            <button
              type="button"
              className={`fchip${sortBy === "due" ? " on" : ""}`}
              aria-pressed={sortBy === "due"}
              onClick={() => setSortBy("due")}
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

      {wallQuery.isError && (
        <div className="err" role="alert">
          {formatErrorMessage(wallQuery.error)}
        </div>
      )}

      <div className="wall-layout">
        <section aria-label="Items" className="wall-grid">
          {wallQuery.isLoading ? (
            <p className="muted">Loading items…</p>
          ) : wallItems.length === 0 ? (
            <div className="card wall-empty">
              <span className="muted">No items match the selected filters.</span>
            </div>
          ) : (
            wallItems.map(renderWallItem)
          )}
        </section>

        <aside aria-label="Initiative summary" className="aside wall-aside" tabIndex={0}>
          <div className="card">
            {activeInitiatives.length === 0 && !summarySlug ? (
              <p className="muted small">Create an initiative to see its summary here.</p>
            ) : !summarySlug ? (
              allSummariesLoading ? (
                <p className="muted small">Loading summary…</p>
              ) : allSummariesFirstError && allSummariesBySlug.size === 0 ? (
                <div className="err" role="alert">
                  {formatErrorMessage(allSummariesFirstError)}
                </div>
              ) : combinedSummary ? (
                <>
                  <div className="summary-head">
                    <span className="dot dot-blue" aria-hidden="true" />
                    <h2>All initiatives</h2>
                  </div>
                  <div className="summary-block">
                    <span className="flabel">Tasks status</span>
                    <div className="summary-stats">
                      <div className="stat-card">
                        <span className="stat-val">{combinedSummary.openTasks}</span>
                        <span className="stat-lbl">open</span>
                      </div>
                      <div className="stat-card stat-overdue">
                        <span className="stat-val">{combinedSummary.overdue}</span>
                        <span className="stat-lbl">overdue</span>
                      </div>
                      <div className="stat-card">
                        <span className="stat-val">{combinedSummary.openBlockers}</span>
                        <span className="stat-lbl">
                          {pluralize(combinedSummary.openBlockers, "blocker")}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="summary-block">
                    <span className="flabel">People involved</span>
                    {combinedSummary.people.length === 0 ? (
                      <span className="muted small">No people linked yet.</span>
                    ) : (
                      <div className="summary-people">
                        {combinedSummary.people.map((person) => (
                          <div key={person.slug} className="summary-person-row">
                            <span
                              {...avatarProps(person.slug, peopleBySlug.get(person.slug)?.color)}
                              aria-hidden="true"
                            >
                              {initials(person.name)}
                            </span>
                            <span>
                              {person.name} · {person.total} {pluralize(person.total, "item")}
                              {person.blockerCount > 0
                                ? ` (${person.blockerCount} ${pluralize(person.blockerCount, "blocker")})`
                                : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null
            ) : summaryQuery.isLoading ? (
              <p className="muted small">Loading summary…</p>
            ) : summaryQuery.isError ? (
              <div className="err" role="alert">
                {formatErrorMessage(summaryQuery.error)}
              </div>
            ) : summary ? (
              <>
                <div className="summary-top-row">
                  <ColorPicker
                    variant="dot"
                    id="summary-init-color"
                    ariaLabel="Initiative color"
                    title="Change initiative color"
                    value={summaryInitiativeEntry?.data.color ?? ""}
                    allowAuto
                    align="left"
                    disabled={
                      readOnly || updateInitiativeColorMutation.isPending || !summaryInitiativeEntry
                    }
                    onChange={(next) => {
                      if (!summaryInitiativeEntry) return;
                      const nextColor = (next || undefined) as ProjectColor | undefined;
                      updateInitiativeColorMutation.mutate({
                        slug: summary.slug,
                        color: nextColor,
                        etag: summaryInitiativeEntry.etag,
                      });
                    }}
                  />
                  <label
                    className="fitem summary-active-toggle"
                    htmlFor="summary-init-active"
                    title="Uncheck for planning stage"
                  >
                    <input
                      id="summary-init-active"
                      type="checkbox"
                      checked={summaryInitiativeEntry?.data.active !== false}
                      disabled={
                        readOnly || updateInitiativeActiveMutation.isPending || !summaryInitiativeEntry
                      }
                      onChange={(e) => {
                        if (!summaryInitiativeEntry) return;
                        updateInitiativeActiveMutation.mutate({
                          slug: summary.slug,
                          active: e.target.checked,
                          etag: summaryInitiativeEntry.etag,
                        });
                      }}
                    />
                    <span>Active</span>
                  </label>
                </div>

                <div className="summary-head">
                  {renaming && summaryInitiativeEntry ? (
                    <input
                      type="text"
                      className="summary-title-input"
                      aria-label="Initiative name"
                      value={renameDraft}
                      autoFocus
                      disabled={renameInitiativeMutation.isPending}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => {
                        if (skipRenameBlurRef.current) {
                          skipRenameBlurRef.current = false;
                          return;
                        }
                        setRenaming(false);
                        const name = renameDraft.trim();
                        if (!name || name === summary.name) {
                          setRenameDraft(summary.name);
                          return;
                        }
                        renameInitiativeMutation.mutate({
                          slug: summary.slug,
                          name,
                          etag: summaryInitiativeEntry.etag,
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          skipRenameBlurRef.current = true;
                          setRenameDraft(summary.name);
                          setRenaming(false);
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          skipRenameBlurRef.current = true;
                          setRenaming(false);
                          const name = renameDraft.trim();
                          if (!name || name === summary.name) {
                            setRenameDraft(summary.name);
                            return;
                          }
                          renameInitiativeMutation.mutate({
                            slug: summary.slug,
                            name,
                            etag: summaryInitiativeEntry.etag,
                          });
                        }
                      }}
                    />
                  ) : (
                    <>
                      <h2>{summary.name}</h2>
                      {!readOnly && summaryInitiativeEntry && (
                        <button
                          type="button"
                          className="project-name-edit-btn"
                          aria-label="Rename initiative"
                          title="Rename initiative"
                          onClick={() => {
                            skipRenameBlurRef.current = false;
                            setRenameDraft(summary.name);
                            setRenaming(true);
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
                      )}
                    </>
                  )}
                </div>
                {summary.description && <p className="muted small">{summary.description}</p>}

                <div className="summary-due">
                  <div className="summary-due-head">
                    <label htmlFor="summary-init-due" className="flabel">
                      Due date
                    </label>
                    {summary.due && today && (
                      <span className={`due${summary.due < today ? " late" : ""}`}>
                        {formatDueDate(summary.due, today)}
                      </span>
                    )}
                  </div>
                  <div className="summary-due-controls">
                    <DateField
                      id="summary-init-due"
                      aria-label="Initiative due date"
                      value={summary.due ?? ""}
                      disabled={
                        readOnly || updateInitiativeDueMutation.isPending || !summaryInitiativeEntry
                      }
                      onChange={(v) => {
                        if (!summaryInitiativeEntry) return;
                        updateInitiativeDueMutation.mutate({
                          slug: summary.slug,
                          due: v || undefined,
                          etag: summaryInitiativeEntry.etag,
                        });
                      }}
                    />
                    {summary.due && summaryInitiativeEntry && (
                      <button
                        type="button"
                        className="btn sm"
                        aria-label="Clear initiative due date"
                        disabled={readOnly || updateInitiativeDueMutation.isPending}
                        onClick={() =>
                          updateInitiativeDueMutation.mutate({
                            slug: summary.slug,
                            due: undefined,
                            etag: summaryInitiativeEntry.etag,
                          })
                        }
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="summary-block">
                  <span className="flabel">Tasks status</span>
                  <div className="summary-stats">
                    <div className="stat-card">
                      <span className="stat-val">{summary.openTasks}</span>
                      <span className="stat-lbl">open</span>
                    </div>
                    <div className="stat-card stat-overdue">
                      <span className="stat-val">{summary.overdue}</span>
                      <span className="stat-lbl">overdue</span>
                    </div>
                    <div className="stat-card">
                      <span className="stat-val">{summary.openBlockers}</span>
                      <span className="stat-lbl">
                        {pluralize(summary.openBlockers, "blocker")}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="summary-block">
                  <span className="flabel">People involved</span>
                  {summary.people.length === 0 ? (
                    <span className="muted small">No people linked yet.</span>
                  ) : (
                    <div className="summary-people">
                      {summary.people.map((person) => (
                        <div key={person.slug} className="summary-person-row">
                          <span
                            {...avatarProps(person.slug, peopleBySlug.get(person.slug)?.color)}
                            aria-hidden="true"
                          >
                            {initials(person.name)}
                          </span>
                          <span>
                            {person.name} · {person.total} {pluralize(person.total, "item")}
                            {person.blockerCount > 0
                              ? ` (${person.blockerCount} ${pluralize(person.blockerCount, "blocker")})`
                              : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="summary-actions">
                  {summaryInitiativeEntry && !summaryInitiativeEntry.data.archived && (
                    <button
                      type="button"
                      className="btn"
                      disabled={readOnly || archiveInitiativeMutation.isPending}
                      onClick={() =>
                        archiveInitiativeMutation.mutate({
                          slug: summary.slug,
                          etag: summaryInitiativeEntry.etag,
                        })
                      }
                    >
                      Archive initiative
                    </button>
                  )}
                  {summaryInitiativeEntry && summaryInitiativeEntry.data.archived && (
                    <button
                      type="button"
                      className="btn"
                      disabled={readOnly || unarchiveInitiativeMutation.isPending}
                      onClick={() =>
                        unarchiveInitiativeMutation.mutate({
                          slug: summary.slug,
                          etag: summaryInitiativeEntry.etag,
                        })
                      }
                    >
                      Unarchive initiative
                    </button>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </aside>
      </div>
    </main>
  );
}
