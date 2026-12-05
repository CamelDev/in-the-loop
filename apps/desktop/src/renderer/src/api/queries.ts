import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  CoreAboutEvent,
  MyDayFilter,
  TaskListFilter,
  ThemeState,
  WallFilter,
  WorkspacesState,
} from "./types";

export const queryKeys = {
  meta: ["meta"] as const,
  theme: ["theme"] as const,
  workspaces: ["workspaces"] as const,
  apiServer: ["apiServer"] as const,
  apiServerSkill: (inlineToken: boolean) =>
    ["apiServer", "skill", inlineToken] as const,
  myDayRoot: ["myDay"] as const,
  myDay: (filter?: MyDayFilter) =>
    [
      "myDay",
      filter?.risksOnly ?? false,
      filter?.person ?? "",
      filter?.date ?? "",
      filter?.search ?? "",
    ] as const,
  breadcrumbsRoot: ["breadcrumbs"] as const,
  breadcrumbs: (date?: string) => ["breadcrumbs", date ?? "today"] as const,
  people: ["people"] as const,
  personDeleteImpact: (slug: string | undefined) =>
    ["people", "deleteImpact", slug ?? ""] as const,
  projects: ["projects"] as const,
  projectDeleteImpact: (slug: string | undefined) =>
    ["projects", "deleteImpact", slug ?? ""] as const,
  initiatives: ["initiatives"] as const,
  problems: ["problems"] as const,
  clock: ["clock"] as const,
  settingsRoot: ["settings"] as const,
  focusState: ["focus", "state"] as const,
  dayStateRoot: ["dayState"] as const,
  dayState: (date: string | undefined) => ["dayState", date ?? ""] as const,
  noticeBanner: ["noticeBanner"] as const,
  tasksRoot: ["tasks"] as const,
  tasks: (filter?: TaskListFilter) =>
    [
      "tasks",
      "list",
      filter?.status ?? "",
      filter?.triage ?? "",
      filter?.project ?? "",
      filter?.initiative ?? "",
      filter?.person ?? "",
      filter?.risk ?? "",
      filter?.blocked ?? "",
      filter?.dueBefore ?? "",
      filter?.includeDone ?? false,
      filter?.includeArchived ?? false,
      filter?.search ?? "",
    ] as const,
  projectTasks: (slug: string | undefined) =>
    ["tasks", "project", slug ?? ""] as const,
  task: (id: string | undefined) => ["tasks", "detail", id ?? ""] as const,
  taskNote: (id: string | undefined) => ["tasks", "note", id ?? ""] as const,
  viewsRoot: ["views"] as const,
  wall: (filter?: WallFilter) =>
    [
      "views",
      "wall",
      filter?.initiative ?? "",
      filter?.person ?? "",
      filter?.types ? [...filter.types].sort().join(",") : "all",
      filter?.search ?? "",
    ] as const,
  initiativeSummary: (slug: string | undefined) =>
    ["views", "initiativeSummary", slug ?? ""] as const,
  rulesRoot: ["rules"] as const,
  rulesList: ["rules", "list"] as const,
  rulesNext: ["rules", "next"] as const,
  dayLogRoot: ["dayLog"] as const,
  dayLogDay: (date: string | undefined) =>
    ["dayLog", "day", date ?? ""] as const,
  dayLogListRoot: ["dayLog", "list"] as const,
  dayLogList: (from?: string, to?: string) =>
    ["dayLog", "list", from ?? "", to ?? ""] as const,
  shutdownRoot: ["shutdown"] as const,
  shutdownState: (date?: string) => ["shutdown", date ?? "today"] as const,
  shutdownDueSignal: ["shutdown", "dueSignal"] as const,
  aboutSignal: ["about", "signal"] as const,
};

interface QueryHookOptions {
  enabled?: boolean;
}

/** Fetches current data folder metadata, config, today's date, and problem counts. */
export function useMeta() {
  return useQuery({
    queryKey: queryKeys.meta,
    queryFn: () => window.intheloop.meta.get(),
  });
}

function defaultThemeFallback(): ThemeState {
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  return { mode: "auto", resolved: prefersDark ? "night" : "day" };
}

/** Fetches the current theme preference and resolved theme ("day" or "night"). */
export function useTheme() {
  return useQuery<ThemeState>({
    queryKey: queryKeys.theme,
    queryFn: () => {
      const getTheme = window.intheloop?.theme?.get;
      return getTheme ? getTheme() : Promise.resolve(defaultThemeFallback());
    },
  });
}

/** Lists saved workspaces and the currently active workspace id/path. */
export function useWorkspaces() {
  return useQuery<WorkspacesState>({
    queryKey: queryKeys.workspaces,
    queryFn: () => {
      const list = window.intheloop?.workspaces?.list;
      return list
        ? list()
        : Promise.resolve({
            workspaces: [],
            activeId: null,
            currentPath: null,
          });
    },
  });
}

/** Fetches the derived My Day view with optional risk, person, future peek date, and search filters. */
export function useMyDay(filter?: MyDayFilter, options?: QueryHookOptions) {
  const trimmedSearch = filter?.search?.trim();
  const normalizedSearch =
    trimmedSearch && trimmedSearch.length >= 3 ? trimmedSearch : undefined;
  const normalized: MyDayFilter | undefined =
    filter?.risksOnly || filter?.person || filter?.date || normalizedSearch
      ? {
          ...(filter?.risksOnly ? { risksOnly: true } : {}),
          ...(filter?.person ? { person: filter.person } : {}),
          ...(filter?.date ? { date: filter.date } : {}),
          ...(normalizedSearch ? { search: normalizedSearch } : {}),
        }
      : undefined;

  return useQuery({
    queryKey: queryKeys.myDay(normalized),
    queryFn: () => window.intheloop.views.myDay(normalized),
    enabled: options?.enabled ?? true,
    // Keep the last view on screen while another day or filter loads, so the list never collapses.
    placeholderData: keepPreviousData,
  });
}

/** Fetches the most recent non-empty breadcrumbs up to 14 days before `date`. */
export function useBreadcrumbs(date?: string, options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.breadcrumbs(date),
    queryFn: () => window.intheloop.views.breadcrumbs(date),
    enabled: options?.enabled ?? true,
  });
}

/** Lists all people in the open data folder. */
export function usePeople(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.people,
    queryFn: () => window.intheloop.people.list(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches delete impact counts (tasks, notes, rules) for a person slug. */
export function usePersonDeleteImpact(
  slug: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.personDeleteImpact(slug),
    queryFn: () => window.intheloop.people.deleteImpact(slug!),
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

/** Lists all projects in the open data folder. */
export function useProjects(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: () => window.intheloop.projects.list(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches delete impact counts (tasks, notes, rules) for a project slug. */
export function useProjectDeleteImpact(
  slug: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.projectDeleteImpact(slug),
    queryFn: () => window.intheloop.projects.deleteImpact(slug!),
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

/** Lists all initiatives in the open data folder. */
export function useInitiatives(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.initiatives,
    queryFn: () => window.intheloop.initiatives.list(),
    enabled: options?.enabled ?? true,
  });
}

/** Lists validation problems and blocked multi-file intents. */
export function useProblems(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.problems,
    queryFn: () => window.intheloop.meta.problems(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches the current Time Guardian clock snapshot. */
export function useClock(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.clock,
    queryFn: () => window.intheloop.day.clock(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches schedule settings (or default schedule) with its current ETag. */
export function useSettings(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.settingsRoot,
    queryFn: () => window.intheloop.settings.get(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches the current focus timer snapshot. */
export function useFocusState(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.focusState,
    queryFn: () => window.intheloop.focus.state(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches the persisted day-state.json for `date`, or null if absent. */
export function useDayState(
  date: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.dayState(date),
    queryFn: () => window.intheloop.day.get(date!),
    enabled: Boolean(date) && (options?.enabled ?? true),
  });
}

/** Subscribes to the ephemeral 10-second notification fallback banner message. */
export function useNoticeBanner() {
  return useQuery<string | null>({
    queryKey: queryKeys.noticeBanner,
    queryFn: () => null,
    enabled: false,
    initialData: null,
  });
}

/** Lists tasks matching an optional filter. */
export function useTasks(filter?: TaskListFilter, options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.tasks(filter),
    queryFn: () => window.intheloop.tasks.list(filter),
    enabled: options?.enabled ?? true,
  });
}

/** Lists all tasks (including done and archived) belonging to a project. */
export function useProjectTasks(
  slug: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.projectTasks(slug),
    queryFn: () =>
      window.intheloop.tasks.list({
        project: slug!,
        includeDone: true,
        includeArchived: true,
      }),
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

/** Lists all open tasks currently in Triage (no project). */
export function useTriageTasks(search?: string, options?: QueryHookOptions) {
  const trimmedSearch = search?.trim();
  const normalizedSearch =
    trimmedSearch && trimmedSearch.length >= 3 ? trimmedSearch : undefined;
  const filter: TaskListFilter = normalizedSearch
    ? { triage: true, search: normalizedSearch }
    : { triage: true };
  return useQuery({
    queryKey: queryKeys.tasks(filter),
    queryFn: () => window.intheloop.tasks.list(filter),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches a single task with its current ETag. */
export function useTask(id: string | undefined, options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.task(id),
    queryFn: () => window.intheloop.tasks.get(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

/** Fetches the Markdown note document for a task. */
export function useTaskNote(
  id: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.taskNote(id),
    queryFn: () => window.intheloop.tasks.note.get(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

/** Fetches the derived Initiatives wall items filtered by initiative, person, types, and search. */
export function useWall(filter?: WallFilter, options?: QueryHookOptions) {
  const trimmedSearch = filter?.search?.trim();
  const normalizedSearch =
    trimmedSearch && trimmedSearch.length >= 3 ? trimmedSearch : undefined;
  const hasFilter =
    Boolean(filter?.initiative) ||
    Boolean(filter?.person) ||
    filter?.types !== undefined ||
    Boolean(normalizedSearch);
  const normalized: WallFilter | undefined = hasFilter
    ? {
        ...(filter?.initiative ? { initiative: filter.initiative } : {}),
        ...(filter?.person ? { person: filter.person } : {}),
        ...(filter?.types !== undefined ? { types: filter.types } : {}),
        ...(normalizedSearch ? { search: normalizedSearch } : {}),
      }
    : undefined;

  return useQuery({
    queryKey: queryKeys.wall(normalized),
    queryFn: () => window.intheloop.views.wall(normalized),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches derived summary statistics and involved people for an initiative. */
export function useInitiativeSummary(
  slug: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.initiativeSummary(slug),
    queryFn: () => window.intheloop.views.initiativeSummary(slug!),
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

/** Lists the dates that have a day log, newest first, optionally bounded by `[from, to]`. */
export function useDayLogDates(
  from?: string,
  to?: string,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.dayLogList(from, to),
    queryFn: () => window.intheloop.dayLog.list(from, to),
    enabled: options?.enabled ?? true,
  });
}

/** Lists all repeat rules with their current ETags. */
export function useRules(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.rulesList,
    queryFn: () => window.intheloop.rules.list(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches plain-language descriptions and next occurrence dates for all repeat rules. */
export function useRulesNext(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.rulesNext,
    queryFn: () => window.intheloop.rules.next(),
    enabled: options?.enabled ?? true,
  });
}

/** Fetches the day log text, existence flag, etag, for `date`. */
export function useDayLog(
  date: string | undefined,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.dayLogDay(date),
    queryFn: () => window.intheloop.dayLog.get(date!),
    enabled: Boolean(date) && (options?.enabled ?? true),
  });
}

/** Fetches the shutdown ritual state, summary stats, risk tasks, and late-banner flag. */
export function useShutdownState(date?: string, options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.shutdownState(date),
    queryFn: () => window.intheloop.shutdown.state(date),
    enabled: options?.enabled ?? true,
  });
}

export interface ShutdownDueSignal {
  date: string;
  seq: number;
}

/** Subscribes to main-process `shutdownDue` auto-open signals. */
export function useShutdownDueSignal() {
  return useQuery<ShutdownDueSignal | null>({
    queryKey: queryKeys.shutdownDueSignal,
    queryFn: () => null,
    enabled: false,
    initialData: null,
  });
}

export interface AboutSignal {
  info: CoreAboutEvent;
  seq: number;
}

/** Subscribes to main-process `about` menu signals. */
export function useAboutSignal() {
  return useQuery<AboutSignal | null>({
    queryKey: queryKeys.aboutSignal,
    queryFn: () => null,
    enabled: false,
    initialData: null,
  });
}

/** Fetches the local REST API & MCP server status and configuration. */
export function useApiServer(options?: QueryHookOptions) {
  return useQuery({
    queryKey: queryKeys.apiServer,
    queryFn: () => {
      if (!window.intheloop.apiServer) {
        return {
          enabled: false,
          mode: "read_only" as const,
          port: 47831,
          running: false,
          bindAddress: "127.0.0.1",
          token: "",
        };
      }
      return window.intheloop.apiServer.get();
    },
    enabled: options?.enabled ?? true,
  });
}

/** Fetches the live-generated Agent Skill Markdown for the local REST API. */
export function useApiServerSkill(
  inlineToken: boolean,
  options?: QueryHookOptions,
) {
  return useQuery({
    queryKey: queryKeys.apiServerSkill(inlineToken),
    queryFn: () => {
      if (!window.intheloop.apiServer) {
        return "";
      }
      return window.intheloop.apiServer.skillMarkdown({ inlineToken });
    },
    enabled: options?.enabled ?? true,
  });
}
