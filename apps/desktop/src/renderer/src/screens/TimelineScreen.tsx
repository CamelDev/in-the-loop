import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type {
  Initiative,
  Priority,
  Project,
  ProjectColor,
  Task,
} from "../api/types";

type TaskStatus = Task["status"];
import {
  useDayLogDates,
  useInitiatives,
  useMeta,
  useProjects,
  useTasks,
} from "../api/queries";
import { DayEventModal } from "../components/DayEventModal";
import { PriorityIcon } from "../components/PriorityIcon";
import {
  addDays,
  diffDays,
  formatAbbrevDayDate,
  getMonthName,
} from "../utils/date";
import { dotProps, ganttBarProps } from "../utils/ui";

const TIMELINE_PRIORITY_RANK: Record<Priority, number> = {
  high: 0,
  normal: 1,
  later: 2,
};

function compareTimelineTasks(a: Task, b: Task): number {
  const priDiff =
    (TIMELINE_PRIORITY_RANK[a.priority] ?? 1) -
    (TIMELINE_PRIORITY_RANK[b.priority] ?? 1);
  if (priDiff !== 0) return priDiff;
  if (a.due && b.due) {
    const dueDiff = a.due.localeCompare(b.due);
    if (dueDiff !== 0) return dueDiff;
  } else if (a.due) {
    return -1;
  } else if (b.due) {
    return 1;
  }
  return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
}

type TimelineMode = "week" | "month" | "quarter" | "half";

/** Ranges longer than a month: they start on the 1st of the anchor's month and span this many months. */
const MULTI_MONTH_SPAN: Partial<Record<TimelineMode, number>> = {
  quarter: 3,
  half: 6,
};

const RANGE_OPTIONS: readonly { mode: TimelineMode; label: string }[] = [
  { mode: "week", label: "Week" },
  { mode: "month", label: "Month" },
  { mode: "quarter", label: "3 months" },
  { mode: "half", label: "6 months" },
];
type TimelineGroupBy = "initiative" | "project";

const SHORT_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
};

const ALL_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "done"];

function parseUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function getMondayOfWeek(dateStr: string): string {
  const dt = parseUtc(dateStr);
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDays(dateStr, offset);
}

function getMonthBounds(dateStr: string): {
  start: string;
  days: number;
  label: string;
} {
  const [y, m] = dateStr.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  return { start, days, label: `${getMonthName(m)} ${y}` };
}

function getMultiMonthBounds(
  dateStr: string,
  months: number,
): { start: string; days: number; label: string } {
  const first = getMonthBounds(dateStr);
  const last = getMonthBounds(shiftMonth(dateStr, months - 1));
  const days = diffDays(first.start, addDays(last.start, last.days));
  return { start: first.start, days, label: `${first.label} – ${last.label}` };
}

function shiftMonth(dateStr: string, deltaMonths: number): string {
  const [y, m] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 10);
}

interface BarSpan {
  start: string;
  end: string | null; // null => ongoing / permanent (∞)
}

function computeBarGeometry(
  span: BarSpan,
  windowStart: string,
  dayCount: number,
): { leftPct: number; widthPct: number; ongoing: boolean } | null {
  const windowEnd = addDays(windowStart, dayCount - 1);
  const startIdx = diffDays(windowStart, span.start);
  const endIdx = span.end ? diffDays(windowStart, span.end) : dayCount - 1;

  if (span.end && span.end < windowStart) return null;
  if (span.start > windowEnd) return null;

  const clampedStart = Math.max(0, startIdx);
  const clampedEnd = Math.min(dayCount - 1, Math.max(clampedStart, endIdx));
  const leftPct = (clampedStart / dayCount) * 100;
  const widthPct = ((clampedEnd - clampedStart + 1) / dayCount) * 100;
  return { leftPct, widthPct, ongoing: span.end === null };
}

function getTaskSpan(
  task: Task,
  initiativeDue?: string,
  notBefore?: string,
): BarSpan {
  const created = task.createdAt.slice(0, 10);
  const start = notBefore && notBefore > created ? notBefore : created;
  if (task.status === "done" && task.completedAt) {
    const doneDate = task.completedAt.slice(0, 10);
    return { start, end: doneDate >= start ? doneDate : start };
  }
  if (task.due) {
    return { start, end: task.due >= start ? task.due : start };
  }
  if (initiativeDue) {
    return { start, end: initiativeDue >= start ? initiativeDue : start };
  }
  return { start, end: null };
}

/**
 * Bar spans for every task. A task cannot start before the tasks it depends on end, so its
 * start is pushed to the latest end among its prerequisites (following chains). Prerequisites
 * with no end date, or missing ones, do not move it. Derived on render, never stored.
 */
function computeTaskSpans(
  tasks: readonly Task[],
  initiativeDue: (slug: string | undefined) => string | undefined,
): Map<string, BarSpan> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const spans = new Map<string, BarSpan>();
  const visiting = new Set<string>();

  const spanOf = (task: Task): BarSpan => {
    const known = spans.get(task.id);
    if (known) return known;
    visiting.add(task.id);
    let notBefore: string | undefined;
    for (const depId of task.dependsOn ?? []) {
      const dep = byId.get(depId);
      if (!dep || visiting.has(depId)) continue; // missing or circular: ignore
      const depEnd = spanOf(dep).end;
      if (depEnd && (!notBefore || depEnd > notBefore)) notBefore = depEnd;
    }
    visiting.delete(task.id);
    const span = getTaskSpan(task, initiativeDue(task.initiative), notBefore);
    spans.set(task.id, span);
    return span;
  };

  for (const t of tasks) spanOf(t);
  return spans;
}

function computeGroupSpan(
  fallbackStart: string,
  explicitDue: string | undefined,
  childSpans: readonly BarSpan[],
): BarSpan {
  let minStart = fallbackStart;
  let maxEnd: string | null = null;
  let hasOngoing = false;

  for (const s of childSpans) {
    if (s.start < minStart) minStart = s.start;
    if (s.end === null) {
      hasOngoing = true;
    } else if (!maxEnd || s.end > maxEnd) {
      maxEnd = s.end;
    }
  }

  if (explicitDue) {
    return {
      start: minStart,
      end: explicitDue >= minStart ? explicitDue : minStart,
    };
  }
  if (hasOngoing || childSpans.length === 0) {
    return { start: minStart, end: null };
  }
  return { start: minStart, end: maxEnd };
}

function NotepadEventIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="6" y="3" width="13" height="18" rx="2" />
      <path d="M3 7h4M3 12h4M3 17h4M11 8h5M11 12h5M11 16h3" />
    </svg>
  );
}

const FILTER_STORAGE_KEY = "intheloop.timeline.filters";

interface SavedFilters {
  inits?: Record<string, boolean>;
  showRandom?: boolean;
  projects?: Record<string, boolean>;
  statuses?: Partial<Record<TaskStatus, boolean>>;
  groupBy?: TimelineGroupBy;
  expandedInits?: Record<string, boolean>;
  expandedProjects?: Record<string, boolean>;
}

function loadSavedFilters(): SavedFilters {
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? (v as SavedFilters) : {};
  } catch {
    return {};
  }
}

/**
 * Read-only Week/Month Gantt Timeline replacing standalone Journal & Day log.
 * Displays Initiatives in their colors expandable into Projects and Tasks, a Random group,
 * People (Standup) and Notepad (Day log) icons under each day header, and a right-hand filter sidebar.
 */
export function TimelineScreen() {
  const metaQuery = useMeta();
  const today = metaQuery.data?.today ?? new Date().toISOString().slice(0, 10);

  const [saved] = useState(loadSavedFilters);
  const [mode, setMode] = useState<TimelineMode>("week");
  const [groupBy, setGroupBy] = useState<TimelineGroupBy>(
    saved.groupBy === "project" ? "project" : "initiative",
  );
  const [anchorDate, setAnchorDate] = useState<string>(today);
  const [expandedInits, setExpandedInits] = useState<Record<string, boolean>>(
    () => saved.expandedInits ?? {},
  );
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >(() => saved.expandedProjects ?? {});

  // Right-hand filter state
  const [checkedInits, setCheckedInits] = useState<Record<string, boolean>>(
    () => saved.inits ?? {},
  );
  const [initsInitialized, setInitsInitialized] = useState(false);
  const [showRandom, setShowRandom] = useState(saved.showRandom ?? true);
  const [checkedProjects, setCheckedProjects] = useState<
    Record<string, boolean>
  >(() => saved.projects ?? {});
  const [projectsInitialized, setProjectsInitialized] = useState(false);
  const [checkedStatuses, setCheckedStatuses] = useState<
    Record<TaskStatus, boolean>
  >({
    todo: true,
    in_progress: true,
    done: true,
    ...saved.statuses,
  });

  // Remember filters across sessions (UI preference only; kept in renderer localStorage).
  useEffect(() => {
    try {
      localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify({
          inits: checkedInits,
          showRandom,
          projects: checkedProjects,
          statuses: checkedStatuses,
          groupBy,
          expandedInits,
          expandedProjects,
        }),
      );
    } catch {
      /* storage unavailable */
    }
  }, [
    checkedInits,
    showRandom,
    checkedProjects,
    checkedStatuses,
    groupBy,
    expandedInits,
    expandedProjects,
  ]);

  // Day log modal state
  const [modalState, setModalState] = useState<{
    open: boolean;
    date: string;
  }>({ open: false, date: today });

  useEffect(() => {
    if (metaQuery.data?.today) {
      setAnchorDate(metaQuery.data.today);
    }
  }, [metaQuery.data?.today]);

  const { windowStart, dayCount, rangeLabel } = useMemo(() => {
    if (mode === "week") {
      const start = getMondayOfWeek(anchorDate);
      const end = addDays(start, 6);
      return {
        windowStart: start,
        dayCount: 7,
        rangeLabel: `${formatAbbrevDayDate(start)} – ${formatAbbrevDayDate(end)}`,
      };
    }
    const span = MULTI_MONTH_SPAN[mode];
    const mb = span
      ? getMultiMonthBounds(anchorDate, span)
      : getMonthBounds(anchorDate);
    return {
      windowStart: mb.start,
      dayCount: mb.days,
      rangeLabel: mb.label,
    };
  }, [mode, anchorDate]);

  const days = useMemo(() => {
    const list: {
      date: string;
      dow: string;
      dom: number;
      isToday: boolean;
      isWeekend: boolean;
    }[] = [];
    for (let i = 0; i < dayCount; i++) {
      const date = addDays(windowStart, i);
      const dt = parseUtc(date);
      const dayIdx = dt.getUTCDay();
      list.push({
        date,
        dow: SHORT_DOW[dayIdx],
        dom: dt.getUTCDate(),
        isToday: date === today,
        isWeekend: dayIdx === 0 || dayIdx === 6,
      });
    }
    return list;
  }, [windowStart, dayCount, today]);

  const windowEnd = days[days.length - 1]?.date ?? windowStart;

  const initiativesQuery = useInitiatives();
  const projectsQuery = useProjects();
  const tasksQuery = useTasks({ includeDone: true });
  const dayLogDatesQuery = useDayLogDates(windowStart, windowEnd);

  const visibleInitiatives = useMemo(
    () =>
      (initiativesQuery.data ?? [])
        .map((e) => e.data)
        .filter((i) => !i.archived),
    [initiativesQuery.data],
  );

  const visibleProjects = useMemo(
    () =>
      (projectsQuery.data ?? []).map((e) => e.data).filter((p) => !p.archived),
    [projectsQuery.data],
  );

  // Initialize initiative checkboxes: active checked, inactive unchecked by default
  useEffect(() => {
    if (!initsInitialized && visibleInitiatives.length > 0) {
      const initMap: Record<string, boolean> = {};
      for (const init of visibleInitiatives) {
        initMap[init.slug] = init.active !== false;
      }
      setCheckedInits((prev) => ({ ...initMap, ...prev }));
      setInitsInitialized(true);
    }
  }, [initsInitialized, visibleInitiatives]);

  // Initialize project checkboxes: all checked by default
  useEffect(() => {
    if (!projectsInitialized && visibleProjects.length > 0) {
      const projMap: Record<string, boolean> = { __none__: true };
      for (const proj of visibleProjects) {
        projMap[proj.slug] = true;
      }
      setCheckedProjects((prev) => ({ ...projMap, ...prev }));
      setProjectsInitialized(true);
    }
  }, [projectsInitialized, visibleProjects]);

  const dayLogDates = useMemo(
    () => new Set(dayLogDatesQuery.data ?? []),
    [dayLogDatesQuery.data],
  );

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of visibleProjects) map.set(p.slug, p);
    return map;
  }, [visibleProjects]);

  const filteredTasks = useMemo(() => {
    return (tasksQuery.data ?? [])
      .map((e) => e.data)
      .filter((task) => {
        if (task.archived) return false;
        if (!checkedStatuses[task.status]) return false;
        const projKey = task.project ?? "__none__";
        if (projectsInitialized && checkedProjects[projKey] === false)
          return false;
        return true;
      });
  }, [tasksQuery.data, checkedStatuses, checkedProjects, projectsInitialized]);

  const resolveTaskInitiative = (task: Task): string | undefined => task.initiative;

  const taskSpans = useMemo(() => {
    const dueBySlug = new Map(visibleInitiatives.map((i) => [i.slug, i.due]));
    return computeTaskSpans(
      (tasksQuery.data ?? []).map((e) => e.data),
      (slug) => (slug ? dueBySlug.get(slug) : undefined),
    );
  }, [tasksQuery.data, visibleInitiatives]);
  const spanFor = (task: Task): BarSpan =>
    taskSpans.get(task.id) ?? getTaskSpan(task);

  interface ProjectGroup {
    slug: string;
    name: string;
    color?: ProjectColor;
    tasks: { task: Task; span: BarSpan }[];
    span: BarSpan;
  }

  interface InitiativeGroup {
    initiative: Initiative;
    projects: ProjectGroup[];
    directTasks: { task: Task; span: BarSpan }[];
    span: BarSpan;
  }

  const { initiativeGroups, randomTasks, randomSpan } = useMemo(() => {
    const tasksByInit = new Map<string, Task[]>();
    const unassigned: Task[] = [];

    for (const task of filteredTasks) {
      const initSlug = resolveTaskInitiative(task);
      if (initSlug) {
        const arr = tasksByInit.get(initSlug) ?? [];
        arr.push(task);
        tasksByInit.set(initSlug, arr);
      } else {
        unassigned.push(task);
      }
    }

    const groups: InitiativeGroup[] = [];
    for (const init of visibleInitiatives) {
      const isChecked = initsInitialized
        ? Boolean(checkedInits[init.slug])
        : init.active !== false;
      if (!isChecked) continue;

      const initTasks = tasksByInit.get(init.slug) ?? [];
      const byProj = new Map<string, { task: Task; span: BarSpan }[]>();
      const direct: { task: Task; span: BarSpan }[] = [];

      for (const t of initTasks) {
        const span = spanFor(t);
        if (!computeBarGeometry(span, windowStart, dayCount)) continue;
        if (t.project && projectsBySlug.has(t.project)) {
          const arr = byProj.get(t.project) ?? [];
          arr.push({ task: t, span });
          byProj.set(t.project, arr);
        } else {
          direct.push({ task: t, span });
        }
      }

      const projGroups: ProjectGroup[] = [];
      for (const [slug, items] of byProj) {
        items.sort((a, b) => compareTimelineTasks(a.task, b.task));
        const proj = projectsBySlug.get(slug)!;
        projGroups.push({
          slug,
          name: proj.name,
          color: proj.color ?? init.color,
          tasks: items,
          span: computeGroupSpan(
            proj.createdAt.slice(0, 10),
            init.due,
            items.map((x) => x.span),
          ),
        });
      }

      direct.sort((a, b) => compareTimelineTasks(a.task, b.task));

      const allChildSpans = [
        ...direct.map((x) => x.span),
        ...projGroups.flatMap((pg) => pg.tasks.map((x) => x.span)),
      ];

      groups.push({
        initiative: init,
        projects: projGroups,
        directTasks: direct,
        span: computeGroupSpan(
          init.createdAt.slice(0, 10),
          init.due,
          allChildSpans,
        ),
      });
    }

    const randItems = unassigned
      .map((task) => ({ task, span: spanFor(task) }))
      .filter((item) => computeBarGeometry(item.span, windowStart, dayCount) !== null)
      .sort((a, b) => compareTimelineTasks(a.task, b.task));
    const randSpan = computeGroupSpan(
      today,
      undefined,
      randItems.map((x) => x.span),
    );

    return {
      initiativeGroups: groups,
      randomTasks: randItems,
      randomSpan: randSpan,
    };
  }, [
    filteredTasks,
    visibleInitiatives,
    initsInitialized,
    checkedInits,
    projectsBySlug,
    today,
    windowStart,
    dayCount,
    taskSpans,
  ]);

  interface ByProjectGroup {
    key: string;
    name: string;
    color?: ProjectColor;
    gray: boolean;
    tasks: { task: Task; span: BarSpan }[];
    span: BarSpan;
  }

  const projectViewGroups = useMemo<ByProjectGroup[]>(() => {
    if (groupBy !== "project") return [];
    const initBySlug = new Map(visibleInitiatives.map((i) => [i.slug, i]));
    const initVisible = (slug: string | undefined): boolean => {
      if (!slug) return showRandom;
      const init = initBySlug.get(slug);
      if (!init) return true;
      return initsInitialized
        ? Boolean(checkedInits[slug])
        : init.active !== false;
    };

    const byProj = new Map<string, { task: Task; span: BarSpan }[]>();
    const none: { task: Task; span: BarSpan }[] = [];
    for (const task of filteredTasks) {
      const initSlug = resolveTaskInitiative(task);
      if (!initVisible(initSlug)) continue;
      const span = spanFor(task);
      if (!computeBarGeometry(span, windowStart, dayCount)) continue;
      const item = { task, span };
      if (task.project && projectsBySlug.has(task.project)) {
        const arr = byProj.get(task.project) ?? [];
        arr.push(item);
        byProj.set(task.project, arr);
      } else {
        none.push(item);
      }
    }

    const groups: ByProjectGroup[] = [];
    for (const proj of visibleProjects) {
      if (projectsInitialized && checkedProjects[proj.slug] === false) continue;
      const items = byProj.get(proj.slug) ?? [];
      items.sort((a, b) => compareTimelineTasks(a.task, b.task));
      groups.push({
        key: proj.slug,
        name: proj.name,
        color: proj.color,
        gray: false,
        tasks: items,
        span: computeGroupSpan(
          proj.createdAt.slice(0, 10),
          undefined,
          items.map((x) => x.span),
        ),
      });
    }
    groups.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );

    if (none.length > 0) {
      none.sort((a, b) => compareTimelineTasks(a.task, b.task));
      groups.push({
        key: "__none__",
        name: "No project",
        gray: true,
        tasks: none,
        span: computeGroupSpan(
          today,
          undefined,
          none.map((x) => x.span),
        ),
      });
    }
    return groups;
  }, [
    groupBy,
    filteredTasks,
    visibleInitiatives,
    visibleProjects,
    initsInitialized,
    checkedInits,
    showRandom,
    projectsInitialized,
    checkedProjects,
    projectsBySlug,
    today,
    windowStart,
    dayCount,
    taskSpans,
  ]);

  const handlePrev = () => {
    setAnchorDate((prev) =>
      mode === "week"
        ? addDays(prev, -7)
        : shiftMonth(prev, -(MULTI_MONTH_SPAN[mode] ?? 1)),
    );
  };
  const handleNext = () => {
    setAnchorDate((prev) =>
      mode === "week"
        ? addDays(prev, 7)
        : shiftMonth(prev, MULTI_MONTH_SPAN[mode] ?? 1),
    );
  };
  const handleToday = () => setAnchorDate(today);

  const openDayLogModal = (date: string) => {
    setModalState({ open: true, date });
  };

  const isMultiMonth = MULTI_MONTH_SPAN[mode] !== undefined;

  const gridStyle = {
    gridTemplateColumns:
      mode === "week"
        ? `240px repeat(7, minmax(84px, 1fr))`
        : mode === "month"
          ? `220px repeat(${dayCount}, minmax(44px, 1fr))`
          : `220px repeat(${dayCount}, minmax(${mode === "quarter" ? 12 : 6}px, 1fr))`,
  };

  const monthSegments = useMemo(() => {
    const segs: { start: string; col: number; span: number; label: string; short: string }[] = [];
    days.forEach((d, i) => {
      const last = segs[segs.length - 1];
      if (last && last.start.slice(0, 7) === d.date.slice(0, 7)) {
        last.span += 1;
      } else {
        const m = Number(d.date.slice(5, 7));
        const name = getMonthName(m);
        segs.push({
          start: d.date,
          col: i + 1,
          span: 1,
          label: `${name} ${d.date.slice(0, 4)}`,
          short: name.slice(0, 3),
        });
      }
    });
    return segs;
  }, [days]);

  const weekSegments = useMemo(() => {
    const segs: { date: string; dom: number; col: number; span: number }[] = [];
    days.forEach((d, i) => {
      if (d.dow === "Mon") {
        segs.push({
          date: d.date,
          dom: d.dom,
          col: i + 1,
          span: Math.min(7, days.length - i),
        });
      }
    });
    return segs;
  }, [days]);

  const todayIdx = days.findIndex((d) => d.isToday);

  const trackStyle = {
    gridTemplateColumns: `repeat(${dayCount}, 1fr)`,
  };

  const renderBgCells = () =>
    days.map((d) => (
      <div
        key={d.date}
        className={`g-cell-bg${d.isToday ? " today" : ""}${d.isWeekend ? " wknd" : ""}`}
      />
    ));

  return (
    <main className="timeline-page">
      <section className="tl-main" aria-label="Timeline">
        <div className="tl-head">
          <div>
            <h1>Timeline</h1>
            <p className="sub">{rangeLabel} · Read-only Gantt</p>
          </div>
          <div className="tl-controls">
            <button type="button" className="btn sm" onClick={handlePrev}>
              ← Prev
            </button>
            <button type="button" className="btn sm" onClick={handleToday}>
              Today
            </button>
            <button type="button" className="btn sm" onClick={handleNext}>
              Next →
            </button>
            <div
              className="seg seg-timeline"
              role="group"
              aria-label="Timeline range"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  className={`seg-btn${mode === opt.mode ? " on" : ""}`}
                  aria-pressed={mode === opt.mode}
                  onClick={() => setMode(opt.mode)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="gantt-card">
          <div className="gantt-scroll">
            <div className="gantt-grid" style={gridStyle}>
              <div className="g-corner">
                <select
                  className="input g-groupby"
                  aria-label="Group by"
                  value={groupBy}
                  onChange={(e) =>
                    setGroupBy(
                      e.target.value === "project" ? "project" : "initiative",
                    )
                  }
                >
                  <option value="initiative">By initiatives</option>
                  <option value="project">By projects</option>
                </select>
              </div>

              {isMultiMonth && (
                <div className="g-multi-head" role="presentation">
                  <div className="gm-row gm-months" style={trackStyle}>
                    {monthSegments.map((s) => (
                      <div
                        key={s.start}
                        className="gm-month"
                        style={{ gridColumn: `${s.col} / span ${s.span}` }}
                        title={s.label}
                      >
                        <span>{s.span >= 20 ? s.label : s.short}</span>
                      </div>
                    ))}
                  </div>
                  <div className="gm-row gm-weeks" style={trackStyle}>
                    {todayIdx >= 0 && (
                      <div
                        className="gm-today"
                        style={{ gridColumn: `${todayIdx + 1} / span 1` }}
                      />
                    )}
                    {weekSegments.map((w) => (
                      <div
                        key={w.date}
                        className="gm-week"
                        style={{ gridColumn: `${w.col} / span ${w.span}` }}
                        title={`Week of ${formatAbbrevDayDate(w.date)}`}
                      >
                        <span>{w.dom}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isMultiMonth && days.map((d) => {
                const hasDump = dayLogDates.has(d.date);
                return (
                  <div
                    key={d.date}
                    className={`g-day${d.isToday ? " today" : ""}${d.isWeekend ? " wknd" : ""}`}
                  >
                    <span className="dow">{d.dow}</span>
                    <span className="dom">{d.dom}</span>
                    {mode === "week" && (
                      <div className="day-events">
                        <button
                          type="button"
                          className={`ev-btn${hasDump ? " has-dump" : " missing"}`}
                          aria-label={`Day log for ${d.date}${hasDump ? " (saved)" : " (missing)"}`}
                          title={`Day log · ${d.date}${hasDump ? " (saved)" : " (none yet)"}`}
                          onClick={() => openDayLogModal(d.date)}
                        >
                          <NotepadEventIcon />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Initiative groups */}
              {groupBy === "initiative" &&
                initiativeGroups.map((group) => {
                  const init = group.initiative;
                  const isExpanded = expandedInits[init.slug] ?? true;
                  const bar = computeBarGeometry(
                    group.span,
                    windowStart,
                    dayCount,
                  );
                  const totalTasks =
                    group.directTasks.length +
                    group.projects.reduce(
                      (acc, pg) => acc + pg.tasks.length,
                      0,
                    );

                  return (
                    <div key={init.slug} className="g-row">
                      <div className="g-label init-row">
                        <button
                          type="button"
                          className="chev"
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? "Collapse" : "Expand"} ${init.name}`}
                          onClick={() =>
                            setExpandedInits((prev) => ({
                              ...prev,
                              [init.slug]: !isExpanded,
                            }))
                          }
                        >
                          {isExpanded ? "▾" : "▸"}
                        </button>
                        <span {...dotProps(init.color)} aria-hidden="true" />
                        <span className="lbl-text">{init.name}</span>
                        <span
                          className="tl-count"
                          role="img"
                          aria-label={`${totalTasks} ${totalTasks === 1 ? "task" : "tasks"}`}
                        >
                          <span aria-hidden="true">{totalTasks}</span>
                        </span>
                        {!init.active && (
                          <span className="badge-sm b-plan">Planning</span>
                        )}
                      </div>
                      <div className="g-track init-track" style={trackStyle}>
                        {renderBgCells()}
                        {bar && (
                          <div
                            {...ganttBarProps(
                              init.color,
                              "solid",
                              `gbar init-bar${bar.ongoing ? " ongoing" : ""}`,
                              {
                                left: `${bar.leftPct}%`,
                                width: `${bar.widthPct}%`,
                              },
                            )}
                            title={`${init.name} (${totalTasks} tasks)`}
                          >
                            <span>
                              {init.name}
                              {init.due ? ` · due ${init.due}` : ""}
                            </span>
                            {bar.ongoing && (
                              <span
                                className="inf"
                                role="img"
                                aria-label="Ongoing"
                                title="No end date"
                              >
                                <span aria-hidden="true">∞</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {isExpanded &&
                        group.projects.map((pg) => {
                          const projKey = `${init.slug}:${pg.slug}`;
                          const projOpen = expandedProjects[projKey] ?? true;
                          const projBar = computeBarGeometry(
                            pg.span,
                            windowStart,
                            dayCount,
                          );
                          return (
                            <div key={projKey} className="g-row">
                              <div className="g-label proj-row">
                                <button
                                  type="button"
                                  className="chev"
                                  aria-expanded={projOpen}
                                  aria-label={`${projOpen ? "Collapse" : "Expand"} ${pg.name}`}
                                  onClick={() =>
                                    setExpandedProjects((prev) => ({
                                      ...prev,
                                      [projKey]: !projOpen,
                                    }))
                                  }
                                >
                                  {projOpen ? "▾" : "▸"}
                                </button>
                                <span className="lbl-text">{pg.name}</span>
                              </div>
                              <div className="g-track" style={trackStyle}>
                                {renderBgCells()}
                                {projBar && (
                                  <div
                                    {...ganttBarProps(
                                      pg.color,
                                      "soft",
                                      `gbar proj-bar${projBar.ongoing ? " ongoing" : ""}`,
                                      {
                                        left: `${projBar.leftPct}%`,
                                        width: `${projBar.widthPct}%`,
                                      },
                                    )}
                                  >
                                    <span>
                                      {pg.name} · {pg.tasks.length}{" "}
                                      {pg.tasks.length === 1 ? "task" : "tasks"}
                                    </span>
                                    {projBar.ongoing && (
                                      <span
                                        className="inf"
                                        role="img"
                                        aria-label="Ongoing"
                                        title="No end date"
                                      >
                                        <span aria-hidden="true">∞</span>
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>

                              {projOpen &&
                                pg.tasks.map(({ task, span }) => {
                                  const tBar = computeBarGeometry(
                                    span,
                                    windowStart,
                                    dayCount,
                                  );
                                  return (
                                    <div key={task.id} className="g-row">
                                      <div className="g-label task-row">
                                        <PriorityIcon
                                          priority={task.priority}
                                        />
                                        <Link
                                          to={`/tasks/${task.id}`}
                                          className="lbl-text"
                                        >
                                          {task.title}
                                        </Link>
                                        {task.risk && (
                                          <span className="badge-sm b-risk">
                                            Risk
                                          </span>
                                        )}
                                        {task.blocked && (
                                          <span className="badge-sm b-blk">
                                            Blocked
                                          </span>
                                        )}
                                        {task.status === "done" && (
                                          <span className="badge-sm b-done">
                                            Done
                                          </span>
                                        )}
                                      </div>
                                      <div
                                        className="g-track"
                                        style={trackStyle}
                                      >
                                        {renderBgCells()}
                                        {tBar && (
                                          <Link
                                            to={`/tasks/${task.id}`}
                                            {...ganttBarProps(
                                              pg.color,
                                              "soft",
                                              `gbar task-bar${task.status === "done" ? " done" : ""}${task.blocked ? " blocked" : ""}${tBar.ongoing ? " ongoing" : ""}`,
                                              {
                                                left: `${tBar.leftPct}%`,
                                                width: `${tBar.widthPct}%`,
                                              },
                                            )}
                                            title={task.title}
                                          >
                                            <span>{task.title}</span>
                                            {tBar.ongoing && (
                                              <span
                                                className="inf"
                                                role="img"
                                                aria-label="Ongoing"
                                                title="No due date"
                                              >
                                                <span aria-hidden="true">
                                                  ∞
                                                </span>
                                              </span>
                                            )}
                                          </Link>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          );
                        })}

                      {isExpanded &&
                        group.directTasks.map(({ task, span }) => {
                          const tBar = computeBarGeometry(
                            span,
                            windowStart,
                            dayCount,
                          );
                          return (
                            <div key={task.id} className="g-row">
                              <div className="g-label task-row">
                                <PriorityIcon priority={task.priority} />
                                <Link
                                  to={`/tasks/${task.id}`}
                                  className="lbl-text"
                                >
                                  {task.title}
                                </Link>
                                {task.risk && (
                                  <span className="badge-sm b-risk">Risk</span>
                                )}
                                {task.blocked && (
                                  <span className="badge-sm b-blk">
                                    Blocked
                                  </span>
                                )}
                                {task.status === "done" && (
                                  <span className="badge-sm b-done">Done</span>
                                )}
                              </div>
                              <div className="g-track" style={trackStyle}>
                                {renderBgCells()}
                                {tBar && (
                                  <Link
                                    to={`/tasks/${task.id}`}
                                    {...ganttBarProps(
                                      init.color,
                                      "soft",
                                      `gbar task-bar${task.status === "done" ? " done" : ""}${task.blocked ? " blocked" : ""}${tBar.ongoing ? " ongoing" : ""}`,
                                      {
                                        left: `${tBar.leftPct}%`,
                                        width: `${tBar.widthPct}%`,
                                      },
                                    )}
                                    title={task.title}
                                  >
                                    <span>{task.title}</span>
                                    {tBar.ongoing && (
                                      <span
                                        className="inf"
                                        role="img"
                                        aria-label="Ongoing"
                                        title="No due date"
                                      >
                                        <span aria-hidden="true">∞</span>
                                      </span>
                                    )}
                                  </Link>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })}

              {/* Random group (tasks without an initiative) */}
              {groupBy === "initiative" &&
                showRandom &&
                randomTasks.length > 0 &&
                (() => {
                  const randExpanded = expandedInits.__random__ ?? true;
                  const randBar = computeBarGeometry(
                    randomSpan,
                    windowStart,
                    dayCount,
                  );
                  return (
                    <div className="g-row">
                      <div className="g-label random-row">
                        <button
                          type="button"
                          className="chev"
                          aria-expanded={randExpanded}
                          aria-label={`${randExpanded ? "Collapse" : "Expand"} Random`}
                          onClick={() =>
                            setExpandedInits((prev) => ({
                              ...prev,
                              __random__: !randExpanded,
                            }))
                          }
                        >
                          {randExpanded ? "▾" : "▸"}
                        </button>
                        <span className="dot dot-gray" aria-hidden="true" />
                        <span className="lbl-text">Random</span>
                        <span
                          className="tl-count"
                          role="img"
                          aria-label={`${randomTasks.length} ${randomTasks.length === 1 ? "task" : "tasks"}`}
                        >
                          <span aria-hidden="true">{randomTasks.length}</span>
                        </span>
                      </div>
                      <div className="g-track random-track" style={trackStyle}>
                        {renderBgCells()}
                        {randBar && (
                          <div
                            className={`gbar init-bar gbar-gray${randBar.ongoing ? " ongoing" : ""}`}
                            style={{
                              left: `${randBar.leftPct}%`,
                              width: `${randBar.widthPct}%`,
                            }}
                          >
                            <span>
                              Random · {randomTasks.length}{" "}
                              {randomTasks.length === 1 ? "task" : "tasks"}
                            </span>
                            {randBar.ongoing && (
                              <span
                                className="inf"
                                role="img"
                                aria-label="Ongoing"
                                title="No end date"
                              >
                                <span aria-hidden="true">∞</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {randExpanded &&
                        randomTasks.map(({ task, span }) => {
                          const tBar = computeBarGeometry(
                            span,
                            windowStart,
                            dayCount,
                          );
                          return (
                            <div key={task.id} className="g-row">
                              <div className="g-label task-row">
                                <PriorityIcon priority={task.priority} />
                                <Link
                                  to={`/tasks/${task.id}`}
                                  className="lbl-text"
                                >
                                  {task.title}
                                </Link>
                                {task.risk && (
                                  <span className="badge-sm b-risk">Risk</span>
                                )}
                                {task.blocked && (
                                  <span className="badge-sm b-blk">
                                    Blocked
                                  </span>
                                )}
                                {task.status === "done" && (
                                  <span className="badge-sm b-done">Done</span>
                                )}
                              </div>
                              <div className="g-track" style={trackStyle}>
                                {renderBgCells()}
                                {tBar && (
                                  <Link
                                    to={`/tasks/${task.id}`}
                                    className={`gbar task-bar gbar-soft-gray${task.status === "done" ? " done" : ""}${task.blocked ? " blocked" : ""}${tBar.ongoing ? " ongoing" : ""}`}
                                    style={{
                                      left: `${tBar.leftPct}%`,
                                      width: `${tBar.widthPct}%`,
                                    }}
                                    title={task.title}
                                  >
                                    <span>{task.title}</span>
                                    {tBar.ongoing && (
                                      <span
                                        className="inf"
                                        role="img"
                                        aria-label="Ongoing"
                                        title="No due date"
                                      >
                                        <span aria-hidden="true">∞</span>
                                      </span>
                                    )}
                                  </Link>
                                )}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })()}

              {/* Project groups (By projects view) */}
              {groupBy === "project" &&
                projectViewGroups.map((pg) => {
                  const key = `by:${pg.key}`;
                  const open = expandedProjects[key] ?? true;
                  const bar = computeBarGeometry(
                    pg.span,
                    windowStart,
                    dayCount,
                  );
                  const n = pg.tasks.length;
                  return (
                    <div key={key} className="g-row">
                      <div
                        className={`g-label init-row${pg.gray ? " random-row" : ""}`}
                      >
                        <button
                          type="button"
                          className="chev"
                          aria-expanded={open}
                          aria-label={`${open ? "Collapse" : "Expand"} ${pg.name}`}
                          onClick={() =>
                            setExpandedProjects((prev) => ({
                              ...prev,
                              [key]: !open,
                            }))
                          }
                        >
                          {open ? "▾" : "▸"}
                        </button>
                        {pg.gray ? (
                          <span className="dot dot-gray" aria-hidden="true" />
                        ) : (
                          <span {...dotProps(pg.color)} aria-hidden="true" />
                        )}
                        <span className="lbl-text">{pg.name}</span>
                        <span
                          className="tl-count"
                          role="img"
                          aria-label={`${n} ${n === 1 ? "task" : "tasks"}`}
                        >
                          <span aria-hidden="true">{n}</span>
                        </span>
                      </div>
                      <div className="g-track init-track" style={trackStyle}>
                        {renderBgCells()}
                        {bar &&
                          (pg.gray ? (
                            <div
                              className={`gbar init-bar gbar-gray${bar.ongoing ? " ongoing" : ""}`}
                              style={{
                                left: `${bar.leftPct}%`,
                                width: `${bar.widthPct}%`,
                              }}
                            >
                              <span>
                                {pg.name} · {n} {n === 1 ? "task" : "tasks"}
                              </span>
                            </div>
                          ) : (
                            <div
                              {...ganttBarProps(
                                pg.color,
                                "solid",
                                `gbar init-bar${bar.ongoing ? " ongoing" : ""}`,
                                {
                                  left: `${bar.leftPct}%`,
                                  width: `${bar.widthPct}%`,
                                },
                              )}
                              title={`${pg.name} (${n} tasks)`}
                            >
                              <span>{pg.name}</span>
                              {bar.ongoing && (
                                <span
                                  className="inf"
                                  role="img"
                                  aria-label="Ongoing"
                                  title="No end date"
                                >
                                  <span aria-hidden="true">∞</span>
                                </span>
                              )}
                            </div>
                          ))}
                      </div>

                      {open &&
                        pg.tasks.map(({ task, span }) => {
                          const tBar = computeBarGeometry(
                            span,
                            windowStart,
                            dayCount,
                          );
                          const cls = `task-bar${task.status === "done" ? " done" : ""}${task.blocked ? " blocked" : ""}${tBar?.ongoing ? " ongoing" : ""}`;
                          const style = tBar
                            ? {
                                left: `${tBar.leftPct}%`,
                                width: `${tBar.widthPct}%`,
                              }
                            : undefined;
                          const inner = (
                            <>
                              <span>{task.title}</span>
                              {tBar?.ongoing && (
                                <span
                                  className="inf"
                                  role="img"
                                  aria-label="Ongoing"
                                  title="No due date"
                                >
                                  <span aria-hidden="true">∞</span>
                                </span>
                              )}
                            </>
                          );
                          return (
                            <div key={task.id} className="g-row">
                              <div className="g-label task-row">
                                <PriorityIcon priority={task.priority} />
                                <Link
                                  to={`/tasks/${task.id}`}
                                  className="lbl-text"
                                >
                                  {task.title}
                                </Link>
                                {task.risk && (
                                  <span className="badge-sm b-risk">Risk</span>
                                )}
                                {task.blocked && (
                                  <span className="badge-sm b-blk">
                                    Blocked
                                  </span>
                                )}
                                {task.status === "done" && (
                                  <span className="badge-sm b-done">Done</span>
                                )}
                              </div>
                              <div className="g-track" style={trackStyle}>
                                {renderBgCells()}
                                {tBar &&
                                  (pg.gray ? (
                                    <Link
                                      to={`/tasks/${task.id}`}
                                      className={`gbar gbar-soft-gray ${cls}`}
                                      style={style}
                                      title={task.title}
                                    >
                                      {inner}
                                    </Link>
                                  ) : (
                                    <Link
                                      to={`/tasks/${task.id}`}
                                      {...ganttBarProps(
                                        pg.color,
                                        "soft",
                                        `gbar ${cls}`,
                                        style ?? {},
                                      )}
                                      title={task.title}
                                    >
                                      {inner}
                                    </Link>
                                  ))}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </section>

      {/* Right-hand Filter Panel */}
      <aside className="tl-filters card" aria-label="Timeline filters">
        <h2>Filters</h2>

        <div className="fgroup">
          <div className="fgroup-title">Initiatives</div>
          {visibleInitiatives.map((init) => {
            const checked = initsInitialized
              ? Boolean(checkedInits[init.slug])
              : init.active !== false;
            return (
              <label key={init.slug} className="fitem">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    setInitsInitialized(true);
                    setCheckedInits((prev) => ({
                      ...prev,
                      [init.slug]: e.target.checked,
                    }));
                  }}
                />
                <span {...dotProps(init.color)} aria-hidden="true" />
                <span className="fitem-name">{init.name}</span>
                {!init.active && (
                  <span className="badge-sm b-plan">Planning</span>
                )}
              </label>
            );
          })}
          <label className="fitem">
            <input
              type="checkbox"
              checked={showRandom}
              onChange={(e) => setShowRandom(e.target.checked)}
            />
            <span className="dot dot-gray" aria-hidden="true" />
            <span className="fitem-name">Random</span>
          </label>
        </div>

        <div className="fgroup">
          <div className="fgroup-title">Projects</div>
          {visibleProjects.map((proj) => {
            const checked = projectsInitialized
              ? checkedProjects[proj.slug] !== false
              : true;
            return (
              <label key={proj.slug} className="fitem">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    setProjectsInitialized(true);
                    setCheckedProjects((prev) => ({
                      ...prev,
                      [proj.slug]: e.target.checked,
                    }));
                  }}
                />
                <span {...dotProps(proj.color)} aria-hidden="true" />
                <span className="fitem-name">{proj.name}</span>
              </label>
            );
          })}
        </div>

        <div className="fgroup">
          <div className="fgroup-title">Task status</div>
          {ALL_STATUSES.map((status) => (
            <label key={status} className="fitem">
              <input
                type="checkbox"
                checked={checkedStatuses[status]}
                onChange={(e) =>
                  setCheckedStatuses((prev) => ({
                    ...prev,
                    [status]: e.target.checked,
                  }))
                }
              />
              <span className="fitem-name">{STATUS_LABELS[status]}</span>
            </label>
          ))}
        </div>
      </aside>

      <DayEventModal
        open={modalState.open}
        date={modalState.date}
        onClose={() => setModalState((prev) => ({ ...prev, open: false }))}
      />
    </main>
  );
}
