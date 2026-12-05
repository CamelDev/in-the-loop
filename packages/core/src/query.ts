import { addDays, isValidTimeZone, toDayNumber, todayIn } from "./common.ts";
import { computeClock, defaultSchedule, type ClockSnapshot } from "./dayplan.ts";
import type { DataStore } from "./store.ts";
import { InTheLoopError, type Priority, type Task } from "./types.ts";

export type MyDaySectionKey = "overdue" | "today" | "inProgress" | "waiting" | "backlog";

export const MY_DAY_SECTION_ORDER: readonly MyDaySectionKey[] = [
  "overdue",
  "today",
  "inProgress",
  "waiting",
  "backlog",
];

const SECTION_LABELS: Record<MyDaySectionKey, string> = {
  overdue: "Overdue",
  today: "Today",
  inProgress: "In progress",
  waiting: "Waiting on others",
  backlog: "Backlog",
};

const PRIORITY_ORDER: Record<Priority, number> = {
  high: 0,
  normal: 1,
  later: 2,
};

export const MIN_SEARCH_LENGTH = 3;

export interface MyDayFilter {
  risksOnly?: boolean;
  person?: string;
  date?: string;
  search?: string;
}

export interface MyDaySection {
  key: MyDaySectionKey;
  label: string;
  tasks: Task[];
}

export interface OpenBlockerInfo {
  task: Task;
  ageDays: number;
}

export interface MyDaySummary {
  totalOpen: number;
  triage: number;
  overdue: number;
  today: number;
  inProgress: number;
  waiting: number;
  backlog: number;
  risks: number;
  openBlockers: number;
}

export interface MyDayView {
  today: string;
  sections: Record<MyDaySectionKey, Task[]>;
  orderedSections: MyDaySection[];
  openBlockers: OpenBlockerInfo[];
  summary: MyDaySummary;
}

export interface BreadcrumbsResult {
  date: string;
  items: string[];
  shutdownCompletedAt?: string;
}

export type WallItemType = "task" | "blocker" | "archived";

export interface WallFilter {
  initiative?: string;
  person?: string;
  types?: WallItemType[];
  search?: string;
}

export type WallItem =
  | { type: "blocker"; task: Task; etag: string; ageDays: number }
  | { type: "task"; task: Task; etag: string }
  | { type: "archived"; task: Task; etag: string };

export interface InitiativePersonCount {
  slug: string;
  name: string;
  taskCount: number;
  blockerCount: number;
  total: number;
}

export interface InitiativeSummary {
  slug: string;
  name: string;
  description?: string;
  due?: string;
  openTasks: number;
  overdue: number;
  openBlockers: number;
  people: InitiativePersonCount[];
}

/**
 * Normalizes a free-text search query. Returns undefined when fewer than
 * `MIN_SEARCH_LENGTH` (3) non-whitespace characters are present.
 */
export function normalizeSearchQuery(search?: string): string | undefined {
  if (search === undefined) return undefined;
  const trimmed = search.trim().toLowerCase();
  return trimmed.length >= MIN_SEARCH_LENGTH ? trimmed : undefined;
}

/**
 * Returns true when `normalizedQuery` (already trimmed and lowercased) appears
 * in the task's title or its Markdown note (`tasks/<id>.md`).
 */
export function taskMatchesSearch(
  store: DataStore,
  task: Task,
  normalizedQuery: string,
): boolean {
  if (task.title.toLowerCase().includes(normalizedQuery)) return true;
  const note = store.getTaskNote(task.id);
  if (note.exists && note.text.toLowerCase().includes(normalizedQuery)) return true;
  return false;
}

/**
 * Returns true when an open task has no project and therefore appears in the
 * derived Triage inbox. An initiative, people or waitingOn do not take it out of Triage.
 */
export function isTriageTask(task: Task): boolean {
  return (
    task.status !== "done" && (task.project as string | undefined) === undefined
  );
}

/** A task belongs to an initiative only through its own `initiative` label: one at most. Projects do not carry initiatives. */
export function taskBelongsToInitiative(task: Task, slug: string): boolean {
  return task.initiative === slug;
}

/**
 * Computes the age in whole calendar days between `createdAt`'s local calendar
 * date in `timezone` and `today`.
 */
export function blockerAgeDays(createdAt: string, today: string, timezone: string): number {
  const createdDate = todayIn(timezone, new Date(createdAt));
  return Math.max(0, toDayNumber(today) - toDayNumber(createdDate));
}

/**
 * Extracts non-empty list items under the `## Breadcrumbs` heading of a day log.
 */
export function extractBreadcrumbs(markdownText: string): string[] {
  const lines = markdownText.split(/\r?\n/);
  const items: string[] = [];
  let inBreadcrumbs = false;
  let fenceChar: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (fenceChar === null) {
        fenceChar = ch;
      } else if (fenceChar === ch) {
        fenceChar = null;
      }
      continue;
    }
    if (fenceChar !== null) continue;

    if (/^#{1,6}\s/.test(trimmed)) {
      if (inBreadcrumbs) break;
      if (/^##\s+Breadcrumbs\b/i.test(trimmed)) {
        inBreadcrumbs = true;
      }
      continue;
    }

    if (!inBreadcrumbs) continue;

    const itemMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (itemMatch) {
      const text = itemMatch[1].trim();
      if (text.length > 0) {
        items.push(text);
      }
    }
  }

  return items;
}

/**
 * Looks back up to 14 days before `today` for the most recent day log
 * containing at least one non-empty breadcrumb item.
 */
export function queryBreadcrumbs(store: DataStore, today: string): BreadcrumbsResult | null {
  for (let offset = 1; offset <= 14; offset++) {
    const date = addDays(today, -offset);
    const doc = store.getDayLog(date);
    if (!doc.exists) continue;
    const items = extractBreadcrumbs(doc.text);
    if (items.length === 0) continue;
    const shutdownCompletedAt = store.getDayState(date)?.data.shutdown.completedAt;
    return {
      date,
      items,
      ...(shutdownCompletedAt !== undefined ? { shutdownCompletedAt } : {}),
    };
  }
  return null;
}

function assignMyDaySection(task: Task, today: string): MyDaySectionKey {
  if (task.waitingOn !== undefined && task.waitingOn.length > 0) return "waiting";
  if (task.due !== undefined && task.due < today) return "overdue";
  if (task.status === "in_progress") return "inProgress";
  if (task.due === today) return "today";
  return "backlog";
}

export function compareMyDayTasks(a: Task, b: Task): number {
  if (a.risk !== b.risk) return a.risk ? -1 : 1;

  const priDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
  if (priDiff !== 0) return priDiff;

  if (a.due !== undefined && b.due !== undefined) {
    if (a.due < b.due) return -1;
    if (a.due > b.due) return 1;
  } else if (a.due !== undefined) {
    return -1;
  } else if (b.due !== undefined) {
    return 1;
  }

  if (a.rank < b.rank) return -1;
  if (a.rank > b.rank) return 1;
  return a.id.localeCompare(b.id);
}

function timezoneForStore(store: DataStore): string {
  const cfgTz = store.getConfig()?.data.timezone;
  return cfgTz && isValidTimeZone(cfgTz) ? cfgTz : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Computes the derived My Day view: five mutually-exclusive sections in display
 * order, sorted by risk/priority/due/rank, plus open blockers and summary counts.
 */
export function queryMyDay(
  store: DataStore,
  today: string,
  filter?: MyDayFilter,
): MyDayView {
  const sections: Record<MyDaySectionKey, Task[]> = {
    overdue: [],
    today: [],
    inProgress: [],
    waiting: [],
    backlog: [],
  };

  const timezone = timezoneForStore(store);
  const searchQuery = normalizeSearchQuery(filter?.search);
  const blockedTasks: Task[] = [];
  let triage = 0;
  let risks = 0;

  for (const { data: task } of store.listTasks()) {
    if (task.status === "done") continue;
    if (task.blocked === true) {
      blockedTasks.push(task);
    }
    if (isTriageTask(task)) {
      triage++;
      continue;
    }
    if (filter?.risksOnly && !task.risk) continue;
    if (
      filter?.person !== undefined &&
      !task.people.includes(filter.person) &&
      task.waitingOn !== filter.person
    ) {
      continue;
    }
    if (searchQuery !== undefined && !taskMatchesSearch(store, task, searchQuery)) {
      continue;
    }

    const sectionKey = assignMyDaySection(task, today);
    sections[sectionKey].push(task);
    if (task.risk) risks++;
  }

  for (const key of MY_DAY_SECTION_ORDER) {
    sections[key].sort(compareMyDayTasks);
  }

  const orderedSections: MyDaySection[] = MY_DAY_SECTION_ORDER.map((key) => ({
    key,
    label: SECTION_LABELS[key],
    tasks: sections[key],
  }));

  blockedTasks.sort(compareMyDayTasks);
  const openBlockers: OpenBlockerInfo[] = blockedTasks.map((task) => ({
    task,
    ageDays: blockerAgeDays(task.createdAt, today, timezone),
  }));

  const totalOpen =
    sections.overdue.length +
    sections.today.length +
    sections.inProgress.length +
    sections.waiting.length +
    sections.backlog.length;

  return {
    today,
    sections,
    orderedSections,
    openBlockers,
    summary: {
      totalOpen,
      triage,
      overdue: sections.overdue.length,
      today: sections.today.length,
      inProgress: sections.inProgress.length,
      waiting: sections.waiting.length,
      backlog: sections.backlog.length,
      risks,
      openBlockers: openBlockers.length,
    },
  };
}

/**
 * Computes the Initiatives wall items (open blocked tasks, open tasks, and optionally archived done tasks)
 * filtered by initiative, person, and item types with AND semantics.
 */
export function queryWall(
  store: DataStore,
  today: string,
  filter?: WallFilter,
): WallItem[] {
  const allowedTypes = filter?.types !== undefined ? new Set(filter.types) : null;
  if (allowedTypes && allowedTypes.size === 0) return [];

  const wantBlockers = allowedTypes === null || allowedTypes.has("blocker");
  const wantTasks = allowedTypes === null || allowedTypes.has("task");
  const wantArchived = allowedTypes !== null && allowedTypes.has("archived");

  const timezone = timezoneForStore(store);
  const searchQuery = normalizeSearchQuery(filter?.search);
  const blockers: Extract<WallItem, { type: "blocker" }>[] = [];
  const tasks: Extract<WallItem, { type: "task" }>[] = [];
  const archived: Extract<WallItem, { type: "archived" }>[] = [];

  if (wantBlockers || wantTasks || wantArchived) {
    for (const { data: task, etag } of store.listTasks()) {
      if (
        filter?.initiative !== undefined &&
        !taskBelongsToInitiative(task, filter.initiative)
      ) {
        continue;
      }
      if (
        filter?.person !== undefined &&
        !task.people.includes(filter.person) &&
        task.waitingOn !== filter.person
      ) {
        continue;
      }
      if (searchQuery !== undefined && !taskMatchesSearch(store, task, searchQuery)) {
        continue;
      }
      if (task.status === "done") {
        if (wantArchived && task.archived === true) {
          archived.push({ type: "archived", task, etag });
        }
        continue;
      }
      if (isTriageTask(task)) continue;
      if (task.blocked === true) {
        if (wantBlockers) {
          blockers.push({
            type: "blocker",
            task,
            etag,
            ageDays: blockerAgeDays(task.createdAt, today, timezone),
          });
        }
      } else if (wantTasks) {
        tasks.push({ type: "task", task, etag });
      }
    }
  }

  blockers.sort((a, b) => {
    if (b.ageDays !== a.ageDays) return b.ageDays - a.ageDays;
    return compareMyDayTasks(a.task, b.task);
  });

  tasks.sort((a, b) => compareMyDayTasks(a.task, b.task));

  archived.sort((a, b) => {
    const ca = a.task.completedAt ?? "";
    const cb = b.task.completedAt ?? "";
    if (ca !== cb) return cb.localeCompare(ca);
    return a.task.id.localeCompare(b.task.id);
  });

  return [...blockers, ...tasks, ...archived];
}

/**
 * Computes derived summary statistics and involved people for an initiative.
 * Throws InTheLoopError("not_found") if `slug` does not exist.
 */
export function queryInitiativeSummary(
  store: DataStore,
  slug: string,
  today: string,
): InitiativeSummary {
  const initiative = store.getInitiative(slug);
  if (!initiative) {
    throw new InTheLoopError("not_found", `Initiative not found: ${slug}`, {
      path: `initiatives/${slug}.json`,
    });
  }

  let openTasks = 0;
  let overdue = 0;
  let openBlockers = 0;

  const counts = new Map<string, { taskCount: number; blockerCount: number }>();
  const ensurePerson = (personSlug: string) => {
    let entry = counts.get(personSlug);
    if (!entry) {
      entry = { taskCount: 0, blockerCount: 0 };
      counts.set(personSlug, entry);
    }
    return entry;
  };

  for (const { data: task } of store.listTasks()) {
    if (task.status === "done" || isTriageTask(task)) continue;
    if (!taskBelongsToInitiative(task, slug)) continue;
    openTasks++;
    if (task.due !== undefined && task.due < today) overdue++;
    if (task.blocked === true) openBlockers++;

    const involved = new Set(task.people);
    if (task.waitingOn !== undefined) involved.add(task.waitingOn);
    for (const personSlug of involved) {
      if (task.blocked === true) {
        ensurePerson(personSlug).blockerCount++;
      } else {
        ensurePerson(personSlug).taskCount++;
      }
    }
  }

  const people: InitiativePersonCount[] = Array.from(counts.entries())
    .map(([personSlug, c]) => ({
      slug: personSlug,
      name: store.getPerson(personSlug)?.data.name ?? personSlug,
      taskCount: c.taskCount,
      blockerCount: c.blockerCount,
      total: c.taskCount + c.blockerCount,
    }))
    .sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      const byName = a.name.localeCompare(b.name);
      return byName !== 0 ? byName : a.slug.localeCompare(b.slug);
    });

  return {
    slug,
    name: initiative.data.name,
    ...(initiative.data.description !== undefined
      ? { description: initiative.data.description }
      : {}),
    ...(initiative.data.due !== undefined ? { due: initiative.data.due } : {}),
    openTasks,
    overdue,
    openBlockers,
    people,
  };
}

export interface WorkspaceContextPerson {
  slug: string;
  name: string;
  role?: string;
}

export interface WorkspaceContextProject {
  slug: string;
  name: string;
}

export interface WorkspaceContextInitiative {
  slug: string;
  name: string;
  active: boolean;
  due?: string;
}

export interface WorkspaceContext {
  today: string;
  timezone: string;
  displayName?: string;
  people: WorkspaceContextPerson[];
  projects: WorkspaceContextProject[];
  initiatives: WorkspaceContextInitiative[];
  clock: ClockSnapshot;
}

/**
 * Returns a single-call orientation payload for AI agents and external tools:
 * today's date, timezone, active people/projects/initiatives, and current block clock.
 */
export function queryWorkspaceContext(store: DataStore, now: Date): WorkspaceContext {
  const config = store.getConfig()?.data;
  const timezone = timezoneForStore(store);
  const today = todayIn(timezone, now);
  const schedule = store.getSchedule()?.data ?? defaultSchedule();
  const clock = computeClock(schedule, timezone, now);

  const people: WorkspaceContextPerson[] = store
    .listPeople()
    .map((p) => p.data)
    .filter((p) => p.archived !== true)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      ...(p.role !== undefined ? { role: p.role } : {}),
    }));

  const projects: WorkspaceContextProject[] = store
    .listProjects()
    .map((p) => p.data)
    .filter((p) => p.archived !== true)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
    }));

  const initiatives: WorkspaceContextInitiative[] = store
    .listInitiatives()
    .map((i) => i.data)
    .filter((i) => i.archived !== true)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((i) => ({
      slug: i.slug,
      name: i.name,
      active: i.active,
      ...(i.due !== undefined ? { due: i.due } : {}),
    }));

  return {
    today,
    timezone,
    ...(config?.displayName !== undefined ? { displayName: config.displayName } : {}),
    people,
    projects,
    initiatives,
    clock,
  };
}

export interface AttentionSummaryCounts {
  overdue: number;
  risks: number;
  blocked: number;
  waitingOn: number;
  dueToday: number;
  dueSoon: number;
  triage: number;
}

export interface AttentionSummary {
  today: string;
  daysAhead: number;
  counts: AttentionSummaryCounts;
  overdue: Task[];
  risks: Task[];
  blocked: Task[];
  waitingOn: Task[];
  dueToday: Task[];
  dueSoon: Task[];
  triage: Task[];
  breadcrumbs: BreadcrumbsResult | null;
}

/**
 * Computes a derived attention briefing across all open tasks: overdue, risks,
 * blocked, waiting on others, due today, due within `daysAhead`, triage, and
 * the most recent breadcrumbs.
 */
export function queryAttentionSummary(
  store: DataStore,
  today: string,
  daysAhead = 3,
): AttentionSummary {
  const safeDaysAhead = Number.isFinite(daysAhead) && daysAhead >= 0 ? Math.floor(daysAhead) : 3;
  const soonCutoff = addDays(today, safeDaysAhead);

  const overdue: Task[] = [];
  const risks: Task[] = [];
  const blocked: Task[] = [];
  const waitingOn: Task[] = [];
  const dueToday: Task[] = [];
  const dueSoon: Task[] = [];
  const triage: Task[] = [];

  for (const { data: task } of store.listTasks()) {
    if (task.status === "done") continue;
    if (task.due !== undefined && task.due < today) overdue.push(task);
    if (task.risk) risks.push(task);
    if (task.blocked === true) blocked.push(task);
    if (task.waitingOn !== undefined && task.waitingOn.length > 0) waitingOn.push(task);
    if (task.due === today) dueToday.push(task);
    if (task.due !== undefined && task.due > today && task.due <= soonCutoff) dueSoon.push(task);
    if (isTriageTask(task)) triage.push(task);
  }

  overdue.sort(compareMyDayTasks);
  risks.sort(compareMyDayTasks);
  blocked.sort(compareMyDayTasks);
  waitingOn.sort(compareMyDayTasks);
  dueToday.sort(compareMyDayTasks);
  dueSoon.sort(compareMyDayTasks);
  triage.sort(compareMyDayTasks);

  return {
    today,
    daysAhead: safeDaysAhead,
    counts: {
      overdue: overdue.length,
      risks: risks.length,
      blocked: blocked.length,
      waitingOn: waitingOn.length,
      dueToday: dueToday.length,
      dueSoon: dueSoon.length,
      triage: triage.length,
    },
    overdue,
    risks,
    blocked,
    waitingOn,
    dueToday,
    dueSoon,
    triage,
    breadcrumbs: queryBreadcrumbs(store, today),
  };
}
