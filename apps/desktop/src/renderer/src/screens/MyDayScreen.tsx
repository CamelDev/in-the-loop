import { useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useOutletContext } from "react-router-dom";
import type { BlockType, Person, Project, Task } from "../api/types";
import {
  queryKeys,
  useBreadcrumbs,
  useClock,
  useMeta,
  useMyDay,
  usePeople,
  useProjects,
  useShutdownState,
} from "../api/queries";
import { DayEventModal } from "../components/DayEventModal";
import { DependencyBadge } from "../components/DependencyBadge";
import {
  ExternalTicketChip,
  LinksCountBadge,
} from "../components/TaskLinksBadges";
import type { LayoutOutletContext } from "../components/Layout";
import { NavIcon } from "../components/NavIcon";
import { PriorityIcon } from "../components/PriorityIcon";
import { RiskBadge } from "../components/RiskBadge";
import { TaskRowMenu, useTaskRowActions } from "../components/TaskRowMenu";
import { TriageContainer } from "../components/TriageContainer";
import {
  addDays,
  formatDueDate,
  formatErrorMessage,
  formatLongDate,
  formatShortDayDate,
  formatTimeInZone,
  getGreetingPrefix,
  pluralize,
} from "../utils/date";
import { avatarProps, chipProps } from "../utils/ui";

const BLOCK_CLASS: Record<BlockType, string> = {
  deep_work: "b-deep",
  communication: "b-comm",
  break: "b-break",
  shutdown: "b-shut",
  custom: "b-custom",
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "?";
  return parts[0][0].toUpperCase();
}

/** Primary My Day workspace with quick add, filters, five task sections, breadcrumbs, and blockers. */
export function MyDayScreen() {
  const queryClient = useQueryClient();
  const outletContext = useOutletContext<LayoutOutletContext | null>();
  const [risksOnly, setRisksOnly] = useState(false);
  const [personFilter, setPersonFilter] = useState<string | undefined>(
    undefined,
  );
  const [searchInput, setSearchInput] = useState("");
  const [selectedDate, setSelectedDate] = useState<string | undefined>(
    undefined,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [routineModal, setRoutineModal] = useState<{
    open: boolean;
    date: string;
  }>({ open: false, date: "" });

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const shutdownQuery = useShutdownState();

  const actualToday = clockQuery.data?.today ?? metaQuery.data?.today;
  const effectiveDate =
    selectedDate && actualToday && selectedDate >= actualToday
      ? selectedDate
      : actualToday;
  const isToday =
    !actualToday || !effectiveDate || effectiveDate === actualToday;
  // Wait for the clock so a Friday never briefly points at Saturday.
  const nextDayDate = clockQuery.data
    ? (clockQuery.data.nextWorkday ?? addDays(clockQuery.data.today, 1))
    : undefined;
  const isNextDay = Boolean(nextDayDate && effectiveDate === nextDayDate);

  const trimmedSearch = searchInput.trim();
  const activeSearch = trimmedSearch.length >= 3 ? trimmedSearch : undefined;

  const myDayQuery = useMyDay({
    risksOnly,
    person: personFilter,
    date: isToday ? undefined : effectiveDate,
    search: activeSearch,
  });
  const breadcrumbsQuery = useBreadcrumbs();
  const peopleQuery = usePeople();
  const projectsQuery = useProjects();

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

  const activePeople = useMemo(
    () =>
      (peopleQuery.data ?? []).map((p) => p.data).filter((p) => !p.archived),
    [peopleQuery.data],
  );

  const { moveItems, flagItems } = useTaskRowActions({
    onError: setActionError,
    onSuccess: () => setActionError(null),
  });

  const stopWaitingMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const current = await window.intheloop.tasks.get(taskId);
      return window.intheloop.tasks.update(
        taskId,
        { waitingOn: undefined },
        current.etag,
      );
    },
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const unblockMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const current = await window.intheloop.tasks.get(taskId);
      return window.intheloop.tasks.update(
        taskId,
        { blocked: undefined },
        current.etag,
      );
    },
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const meta = metaQuery.data;
  const clock = clockQuery.data;
  const shutdownState = shutdownQuery.data;
  const completedAt = shutdownState?.dayState.shutdown.completedAt;
  const myDay = myDayQuery.data;
  const today = actualToday ?? myDay?.today;
  // Prefer the selected date: while a new day loads, myDay still holds the previous one.
  const viewDate = effectiveDate ?? myDay?.today ?? today;
  const displayName = meta?.config?.displayName;
  const greetingPrefix = getGreetingPrefix(clock?.time);
  const greeting = displayName
    ? `${greetingPrefix}, ${displayName}`
    : greetingPrefix;

  const handleOpenShutdown = () => {
    outletContext?.openShutdown();
  };

  const handleReopenWorkday = async () => {
    if (reopening || meta?.readOnly) return;
    setReopening(true);
    try {
      if (outletContext?.reopenWorkday) {
        await outletContext.reopenWorkday();
      } else {
        const next = await window.intheloop.shutdown.reopen();
        queryClient.setQueryData(queryKeys.shutdownState(), next);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.shutdownRoot,
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.dayStateRoot,
        });
      }
    } finally {
      setReopening(false);
    }
  };

  const renderTaskRow = (task: Task, isBacklog = false) => {
    const project = task.project ? projectsBySlug.get(task.project) : undefined;

    const avatars = task.people.map((slug) => {
      const person = peopleBySlug.get(slug);
      const name = person?.name ?? slug;
      return (
        <span key={slug} {...avatarProps(slug, person?.color)} title={name}>
          {initials(name)}
        </span>
      );
    });

    return (
      <div
        key={task.id}
        className={`row task-line${isBacklog ? " backlog-row" : ""}`}
      >
        <PriorityIcon priority={task.priority} />
        <div className="task-line-main">
          {task.risk && <RiskBadge />}
          {task.blocked && <span className="blocked-chip">Blocked</span>}
          <DependencyBadge task={task} />
          <Link to={`/tasks/${task.id}`} className="t">
            {task.title}
            {task.recurringId && (
              <span
                className="muted"
                role="img"
                title="Repeats"
                aria-label="Repeats"
              >
                {" "}
                <span aria-hidden="true">↻</span>
              </span>
            )}
          </Link>
        </div>
        <div className="task-line-project">
          <ExternalTicketChip external={task.external} stopPropagation />
          {project && <span {...chipProps(project.color)}>{project.name}</span>}
        </div>
        <div
          className="task-line-people"
          style={{ "--n": task.people.length } as CSSProperties}
        >
          {avatars}
        </div>
        <div className="task-line-links">
          <LinksCountBadge links={task.links} />
        </div>
        <TaskRowMenu
          taskTitle={task.title}
          items={[
            ...moveItems(task, Boolean(meta?.readOnly)),
            ...flagItems(task, Boolean(meta?.readOnly)),
          ]}
        />
      </div>
    );
  };

  const renderWaitingRow = (task: Task) => {
    const waitingPerson = task.waitingOn
      ? peopleBySlug.get(task.waitingOn)
      : undefined;
    const personLabel = waitingPerson?.name ?? task.waitingOn ?? "Someone";
    const duePart =
      task.due && viewDate ? ` · ${formatDueDate(task.due, viewDate)}` : "";

    return (
      <div key={task.id} className="row wait">
        {task.risk && <RiskBadge />}
        <ExternalTicketChip external={task.external} stopPropagation />
        <LinksCountBadge links={task.links} />
        <DependencyBadge task={task} />
        <Link to={`/tasks/${task.id}`} className="t">
          {task.title}
        </Link>
        <span className="due">
          {personLabel}
          {duePart}
        </span>
        <button
          type="button"
          className="btn sm"
          disabled={meta?.readOnly || stopWaitingMutation.isPending}
          onClick={() => stopWaitingMutation.mutate(task.id)}
        >
          Stop waiting
        </button>
      </div>
    );
  };

  const breadcrumbs = breadcrumbsQuery.data;

  return (
    <main className="myday-main">
      <section className="mainc" aria-label="My Day tasks">
        <header className="myday-header-row">
          <div className="myday-header-lead">
            <div className="myday-greeting-row">
              <h1>{greeting}</h1>
              {!isToday && viewDate && (
                <span className="myday-peek-badge">
                  Previewing {formatShortDayDate(viewDate)}
                </span>
              )}
              {isToday && clock && !clock.isWorkday && (
                <span className="myday-workday-badge">Not a workday</span>
              )}
            </div>
            {myDay && viewDate && (
              <p className="sub">
                {formatLongDate(viewDate)} · {myDay.summary.today}{" "}
                {pluralize(myDay.summary.today, "task")}{" "}
                {isToday ? "today" : "due"} · {myDay.summary.overdue} overdue ·{" "}
                {myDay.summary.risks} {pluralize(myDay.summary.risks, "risk")}
              </p>
            )}
            {/* Fixed-height slot so switching days or blocks never shifts the list below. */}
            <div className="myday-schedule-slot">
              {isToday &&
                clock?.isWorkday &&
                (clock.currentBlock ? (
                  <div className="myday-schedule-status">
                    <div className="myday-schedule-line">
                      <span
                        className={`blockpill ${BLOCK_CLASS[clock.currentBlock.type]}`}
                      >
                        {clock.currentBlock.name}
                      </span>
                      <strong className="tg-range">
                        {clock.currentBlock.start}–{clock.currentBlock.end}
                      </strong>
                      <span>{clock.currentBlock.minutesLeft} min left</span>
                      <span className="myday-schedule-next">
                        {clock.nextBlock ? (
                          <>
                            Next: <strong>{clock.nextBlock.name}</strong> at{" "}
                            {clock.nextBlock.start}
                          </>
                        ) : (
                          "No more blocks today"
                        )}
                      </span>
                    </div>
                    <div
                      className="bar"
                      role="progressbar"
                      aria-label="Block progress"
                      aria-valuenow={Math.max(
                        0,
                        Math.min(
                          100,
                          Math.round(clock.currentBlock.progress * 100),
                        ),
                      )}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <progress
                        className="tg-progress"
                        value={Math.max(
                          0,
                          Math.min(
                            100,
                            Math.round(clock.currentBlock.progress * 100),
                          ),
                        )}
                        max={100}
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="myday-schedule-note">
                    {clock.nextBlock ? (
                      <>
                        No block right now · Next:{" "}
                        <strong>{clock.nextBlock.name}</strong> at{" "}
                        {clock.nextBlock.start}
                      </>
                    ) : (
                      "No block right now · No more blocks today"
                    )}
                  </p>
                ))}
            </div>
          </div>
          <div className="myday-routine-actions">
            {today && (
              <>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setRoutineModal({ open: true, date: today })}
                >
                  <NavIcon name="dayLog" size={14} className="btn-icon" />
                  <span>Day log</span>
                </button>
              </>
            )}
            {completedAt ? (
              <div className="myday-shutdown-closed">
                <span className="tg-closed-label">
                  Workday closed at{" "}
                  {formatTimeInZone(completedAt, meta?.config?.timezone)}
                </span>
                <button
                  type="button"
                  className="btn sm"
                  disabled={meta?.readOnly || reopening}
                  onClick={() => void handleReopenWorkday()}
                >
                  Reopen
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn sm tg-end-workday"
                onClick={handleOpenShutdown}
              >
                End workday
              </button>
            )}
          </div>
        </header>

        <div className="filters">
          <button
            type="button"
            className={`fchip${risksOnly ? " on" : ""}`}
            aria-pressed={risksOnly}
            onClick={() => setRisksOnly((prev) => !prev)}
          >
            Risks only
          </button>

          <label htmlFor="myday-person-filter" className="sr-only">
            Filter by person
          </label>
          <select
            id="myday-person-filter"
            className={`fchip${personFilter ? " on" : ""}`}
            aria-label="Filter by person"
            value={personFilter ?? ""}
            onChange={(e) => setPersonFilter(e.target.value || undefined)}
          >
            <option value="">Person: Anyone</option>
            {activePeople.map((person) => (
              <option key={person.slug} value={person.slug}>
                {person.name}
              </option>
            ))}
          </select>

          <div className="search-filter">
            <label htmlFor="myday-search-filter" className="sr-only">
              Search tasks and notes
            </label>
            <input
              id="myday-search-filter"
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

          <span className="muted small myday-filters-hint">
            Risk tasks are listed first in each section
          </span>

          <div className="myday-day-nav" role="group" aria-label="Day selector">
            <button
              type="button"
              className="fchip myday-day-step"
              aria-label="Previous calendar day"
              disabled={isToday}
              onClick={() => {
                if (!effectiveDate || !actualToday || isToday) return;
                const prev = addDays(effectiveDate, -1);
                setSelectedDate(prev <= actualToday ? undefined : prev);
              }}
            >
              ‹
            </button>
            <button
              type="button"
              className={`fchip${isToday ? " on" : ""}`}
              aria-pressed={isToday}
              onClick={() => setSelectedDate(undefined)}
            >
              Today
            </button>
            <button
              type="button"
              className={`fchip${isNextDay ? " on" : ""}`}
              aria-pressed={isNextDay}
              disabled={!nextDayDate}
              onClick={() => {
                if (nextDayDate) setSelectedDate(nextDayDate);
              }}
            >
              Next day
            </button>
            <button
              type="button"
              className="fchip myday-day-step"
              aria-label="Next calendar day"
              disabled={!effectiveDate}
              onClick={() => {
                if (!effectiveDate) return;
                setSelectedDate(addDays(effectiveDate, 1));
              }}
            >
              ›
            </button>
          </div>
        </div>

        {actionError && (
          <div className="err" role="alert">
            {actionError}
          </div>
        )}

        {myDayQuery.isError && (
          <div className="err" role="alert">
            {formatErrorMessage(myDayQuery.error)}
          </div>
        )}

        {myDayQuery.isLoading && <p className="muted">Loading tasks…</p>}

        {myDay && (
          <div className="myday-tasks">
            <TriageContainer
              risksOnly={risksOnly}
              personFilter={personFilter}
              search={activeSearch}
              readOnly={meta?.readOnly}
              today={today}
              nextDay={nextDayDate}
            />

            {myDay.sections.overdue.length > 0 && (
              <div className="sec">
                <h2 className="sech overdue">Overdue</h2>
                {myDay.sections.overdue.map((task) => renderTaskRow(task))}
              </div>
            )}

            <div className="sec">
              <h2 className="sech">
                {isToday
                  ? "Today"
                  : isNextDay
                    ? "Next day"
                    : viewDate
                      ? formatShortDayDate(viewDate)
                      : "Selected day"}
              </h2>
              {myDay.sections.today.length > 0 ? (
                myDay.sections.today.map((task) => renderTaskRow(task))
              ) : (
                <div className="row">
                  <span className="muted">
                    {isToday
                      ? "No tasks due today."
                      : isNextDay
                        ? "No tasks due next day."
                        : "No tasks due on this day."}
                  </span>
                </div>
              )}
            </div>

            {myDay.sections.inProgress.length > 0 && (
              <div className="sec">
                <h2 className="sech">In progress</h2>
                {myDay.sections.inProgress.map((task) => renderTaskRow(task))}
              </div>
            )}

            {myDay.sections.waiting.length > 0 && (
              <div className="sec">
                <h2 className="sech">Waiting on others</h2>
                {myDay.sections.waiting.map(renderWaitingRow)}
              </div>
            )}

            {myDay.sections.backlog.length > 0 && (
              <div className="sec">
                <h2 className="sech">Backlog</h2>
                {myDay.sections.backlog.map((task) =>
                  renderTaskRow(task, true),
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <aside className="aside" aria-label="Context and follow-ups">
        <div className="card breadcrumbs-card">
          <div className="card-head">
            <h2>Breadcrumbs from yesterday</h2>
            <button
              type="button"
              className="btn ghost sm card-link"
              onClick={() =>
                setRoutineModal({
                  open: true,
                  date:
                    breadcrumbs?.date ??
                    today ??
                    new Date().toISOString().slice(0, 10),
                })
              }
            >
              Open day log
            </button>
          </div>
          {breadcrumbs && breadcrumbs.items.length > 0 ? (
            <>
              <ul className="breadcrumbs-list">
                {breadcrumbs.items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
              <span className="muted small">
                {formatShortDayDate(breadcrumbs.date)}
                {breadcrumbs.shutdownCompletedAt
                  ? ` · left during shutdown at ${formatTimeInZone(breadcrumbs.shutdownCompletedAt, meta?.config?.timezone)}`
                  : ""}
              </span>
            </>
          ) : (
            <span className="muted small">
              No breadcrumbs from recent days.
            </span>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Blockers and follow-ups</h2>
          </div>
          {myDay &&
          (myDay.openBlockers.length > 0 ||
            myDay.sections.waiting.length > 0) ? (
            <>
              {myDay.openBlockers.map(({ task, ageDays }) => {
                const personSlug = task.waitingOn ?? task.people[0];
                const person = personSlug
                  ? peopleBySlug.get(personSlug)
                  : undefined;
                const personName = person?.name ?? personSlug ?? "Blocked";
                return (
                  <div key={`blocker-${task.id}`} className="aside-item">
                    <span
                      {...avatarProps(personSlug ?? task.id, person?.color)}
                      title={personName}
                    >
                      {initials(personName)}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div>
                        <span className="blocked-chip">Blocked</span>{" "}
                        <Link to={`/tasks/${task.id}`}>{task.title}</Link>
                      </div>
                      <div className="muted small">
                        {personSlug ? `${personName} · ` : ""}
                        {ageDays === 0 ? "Today" : `Day ${ageDays}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Unblock ${task.title}`}
                      disabled={meta?.readOnly || unblockMutation.isPending}
                      onClick={() => unblockMutation.mutate(task.id)}
                    >
                      Unblock
                    </button>
                  </div>
                );
              })}
              {myDay.sections.waiting.map((task) => {
                const slug = task.waitingOn ?? "";
                const person = peopleBySlug.get(slug);
                const personName = person?.name ?? slug;
                return (
                  <div key={`wait-${task.id}`} className="aside-item">
                    <span
                      {...avatarProps(slug || task.id, person?.color)}
                      title={personName}
                    >
                      {initials(personName)}
                    </span>
                    <div>
                      <div>
                        <strong>{personName}</strong> owes you{" "}
                        <Link to={`/tasks/${task.id}`}>{task.title}</Link>
                      </div>
                      {task.due && today && (
                        <div className="muted small">
                          {formatDueDate(task.due, today)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            <span className="muted small">No open blockers or follow-ups.</span>
          )}
        </div>
      </aside>
      <DayEventModal
        open={routineModal.open}
        date={
          routineModal.date || today || new Date().toISOString().slice(0, 10)
        }
        onClose={() => setRoutineModal((prev) => ({ ...prev, open: false }))}
      />
    </main>
  );
}
