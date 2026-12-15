import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import { dayLogTemplate, listDayLogDates, type DayLogGetResult } from "../daylog.ts";
import {
  ID_PATTERNS,
  RESERVED_SLUGS,
  SCHEMA_VERSION,
  SLUG_MAX,
  SLUG_RE,
  TASK_STATUSES,
  addDays,
  canonicalJson,
  isValidDate,
  isValidTimeZone,
  isValidTimestamp,
  nowTimestamp,
  rankAfter,
  rankBetween,
  todayIn,
} from "../common.ts";
import { computeClock, defaultSchedule, nextWorkday, type ClockSnapshot } from "../dayplan.ts";
import {
  advanceFocusIfDue,
  computeFocusSnapshot,
  emptyDayState,
  pauseFocus,
  resetFocus,
  resumeFocus,
  skipBreak,
  startFocus,
  type FocusSnapshot,
} from "../focus.ts";
import {
  parseQuickAdd,
  parseQuickAddWithCreations,
  type QuickAddChoicesInput,
  type QuickAddContext,
  type QuickAddParseResult,
} from "../quickadd.ts";
import {
  compareMyDayTasks,
  isTriageTask,
  normalizeSearchQuery,
  queryBreadcrumbs,
  queryInitiativeSummary,
  queryMyDay,
  queryWall,
  taskBelongsToInitiative,
  taskMatchesSearch,
  type BreadcrumbsResult,
  type InitiativeSummary,
  type MyDayFilter,
  type MyDayView,
  type WallFilter,
  type WallItem,
} from "../query.ts";
import {
  computeShutdownSummary,
  findShutdownBlock,
  isShutdownLateBannerDue,
  type ShutdownStateResult,
  type ShutdownStepPatch,
} from "../shutdown.ts";
import type {
  ApiServerInfo,
  ApiServerSkillOptions,
  ApiServerUpdatePatch,
  ChannelMap,
  ChooseFolderResult,
  FolderInspection,
  FolderInspectionFile,
  CreateInitiativeInput,
  CreatePersonInput,
  CreateProjectInput,
  CreateRuleInput,
  CreateTaskInput,
  DeleteImpact,
  MetaInfo,
  MoveTaskInput,
  QuickMoveAction,
  RuleNextInfo,
  ScheduleRunResult,
  SettingsGetResult,
  TaskListFilter,
  TestNotificationResult,
  ThemeMode,
  ThemeState,
  UpdateConfigPatch,
  UpdateInitiativePatch,
  UpdatePersonPatch,
  UpdateProjectPatch,
  UpdateRulePatch,
  UpdateTaskPatch,
  WorkspaceMutationResult,
  WorkspacesState,
} from "../ipc-contract.ts";
import { describeRule, nextOccurrence, planRun, type Rule } from "../schedule.ts";
import { generateApiSkillMarkdown } from "../skill-generator.ts";
import type { DataStore } from "../store.ts";
import {
  InTheLoopError,
  type Config,
  type DayState,
  type Initiative,
  type IntentStep,
  type MarkdownDoc,
  type Person,
  type Project,
  type RepeatRule,
  type Schedule,
  type Task,
  type TaskStatus,
  type WithEtag,
} from "../types.ts";
import { checkTree, summarize, validateObject, wouldCreateDependencyCycle } from "../validate.ts";

export interface HostCallbacks {
  chooseDataFolder?: () => Promise<ChooseFolderResult>;
  createDataFolder?: () => Promise<{ changed: boolean; path?: string }>;
  repairDataFolder?: () => Promise<{ changed: boolean; path?: string; created: string[] }>;
  reveal?: () => Promise<void>;
  copyText?: (text: string) => Promise<void> | void;
  testNotification?: () => Promise<TestNotificationResult> | TestNotificationResult;
  onFocusChanged?: (snapshot: FocusSnapshot) => void;
  quitApp?: () => Promise<void> | void;
  /** The user's answer to the in-app close question. */
  answerClose?: (close: boolean) => void;
  getTheme?: () => ThemeState;
  setTheme?: (mode: ThemeMode) => ThemeState;
  listWorkspaces?: () => Promise<WorkspacesState> | WorkspacesState;
  switchWorkspace?: (id: string) => Promise<WorkspacesState>;
  addExistingWorkspace?: () => Promise<WorkspaceMutationResult>;
  createWorkspace?: () => Promise<WorkspaceMutationResult>;
  renameWorkspace?: (id: string, name: string) => Promise<WorkspacesState> | WorkspacesState;
  removeWorkspace?: (id: string) => Promise<WorkspacesState>;
  revealWorkspace?: (id: string) => Promise<void>;
  getApiServer?: () => Promise<ApiServerInfo> | ApiServerInfo;
  updateApiServer?: (patch: ApiServerUpdatePatch) => Promise<ApiServerInfo> | ApiServerInfo;
  regenerateApiServerToken?: () => Promise<ApiServerInfo> | ApiServerInfo;
  getApiServerSkillMarkdown?: (options?: ApiServerSkillOptions) => Promise<string> | string;
}

export interface CoreServiceContext {
  getStore: () => DataStore | undefined;
  clock?: () => Date;
  host?: HostCallbacks;
}

export type CoreServiceHandlers = {
  [K in keyof ChannelMap]: (...args: ChannelMap[K]["args"]) => Promise<ChannelMap[K]["result"]>;
};

const TASK_EDITABLE_KEYS = [
  "title",
  "status",
  "priority",
  "risk",
  "blocked",
  "archived",
  "rank",
  "people",
  "subtasks",
  "due",
  "dependsOn",
  "external",
  "links",
  "project",
  "initiative",
  "waitingOn",
] as const;

const TASK_READONLY_KEYS = ["id", "createdAt", "recurringId", "source", "completedAt"] as const;
const SLUG_READONLY_KEYS = ["slug", "createdAt"] as const;
const RULE_EDITABLE_KEYS = [
  "frequency",
  "interval",
  "weekdays",
  "dayOfMonth",
  "startDate",
  "endDate",
  "paused",
] as const;
const RULE_TASK_EDITABLE_KEYS = [
  "title",
  "priority",
  "risk",
  "people",
  "project",
  "initiative",
] as const;
const RULE_READONLY_KEYS = ["id", "createdAt", "lastGeneratedFor"] as const;

/**
 * Initializes a new InTheLoop data folder with canonical LF config.json,
 * default schedule.json, .gitattributes, and .gitignore.
 */
export async function createDataFolder(
  dirPath: string,
  timezone?: string,
  displayName?: string,
): Promise<void> {
  const tz = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!isValidTimeZone(tz)) {
    throw new InTheLoopError("invalid", `Invalid timezone: ${String(tz)}`);
  }

  const config: Config = {
    schemaVersion: SCHEMA_VERSION,
    timezone: tz,
    ...(displayName !== undefined ? { displayName } : {}),
  };

  const configProblems = validateObject(
    "config",
    config as Record<string, unknown>,
    "config.json",
    "config.json",
  );
  const errors = configProblems.filter((p) => p.severity === "error");
  if (errors.length > 0) {
    throw new InTheLoopError("invalid", errors.map((p) => `${p.rule}: ${p.message}`).join("; "));
  }

  mkdirSync(dirPath, { recursive: true });
  writeFileAtomic.sync(join(dirPath, "config.json"), canonicalJson(config), { encoding: "utf8" });
  writeFileAtomic.sync(join(dirPath, "schedule.json"), canonicalJson(defaultSchedule()), {
    encoding: "utf8",
  });
  writeFileAtomic.sync(join(dirPath, ".gitattributes"), GITATTRIBUTES_TEXT, { encoding: "utf8" });
  writeFileAtomic.sync(join(dirPath, ".gitignore"), GITIGNORE_TEXT, { encoding: "utf8" });
}

const GITATTRIBUTES_TEXT = "*.json text eol=lf\n*.md text eol=lf\n";
const GITIGNORE_TEXT = ".intheloop/\n";

/**
 * Looks inside a folder without changing it: which standard files exist, whether
 * config.json and schedule.json parse and satisfy the contract, and how many valid
 * items of each kind it holds.
 */
export function inspectDataFolder(dirPath: string): FolderInspection {
  const isDir = existsSync(dirPath) && statSync(dirPath).isDirectory();
  if (!isDir) {
    const problem = { path: ".", rule: "io", message: "Folder not found", severity: "error" as const };
    return {
      path: dirPath,
      state: "invalid",
      files: STANDARD_FILES.map((path) => ({ path, status: "missing" as const })),
      counts: {},
      filesChecked: 0,
      errors: 1,
      warnings: 0,
      problems: [problem],
    };
  }

  const entries = readdirSync(dirPath);
  const tree = checkTree(dirPath);
  const counts = summarize(tree);

  const fileStatus = (path: string): FolderInspectionFile => {
    if (!existsSync(join(dirPath, path))) return { path, status: "missing" };
    const errs = tree.problems.filter((p) => p.path === path && p.severity === "error");
    if (errs.length > 0) {
      return { path, status: "invalid", message: errs.map((p) => p.message).join("; ") };
    }
    return { path, status: "ok" };
  };

  const files: FolderInspectionFile[] = STANDARD_FILES.map((path) =>
    path === ".gitattributes" || path === ".gitignore"
      ? { path, status: existsSync(join(dirPath, path)) ? ("ok" as const) : ("missing" as const) }
      : fileStatus(path),
  );

  const config = files[0]!;
  const schedule = files[1]!;
  let state: FolderInspection["state"];
  if (config.status === "invalid" || schedule.status === "invalid") state = "invalid";
  else if (config.status === "ok" && schedule.status === "ok") state = "ready";
  else if (entries.length === 0) state = "empty";
  else state = "incomplete";

  return {
    path: dirPath,
    state,
    files,
    counts: {
      people: tree.people.size,
      initiatives: tree.initiatives.size,
      projects: tree.projects.size,
      tasks: tree.tasks.size,
      rules: tree.rules.size,
    },
    filesChecked: tree.filesChecked,
    errors: counts.errors,
    warnings: counts.warnings,
    problems: tree.problems,
  };
}

const STANDARD_FILES = ["config.json", "schedule.json", ".gitattributes", ".gitignore"] as const;

/**
 * Creates the standard files that are missing from a folder and nothing else.
 * Existing files are never overwritten; a folder whose config.json or schedule.json
 * is damaged is refused so the user can fix it by hand.
 */
export async function repairDataFolder(
  dirPath: string,
  timezone?: string,
): Promise<{ created: string[] }> {
  const report = inspectDataFolder(dirPath);
  const damaged = report.files.filter((f) => f.status === "invalid");
  if (damaged.length > 0 || !existsSync(dirPath)) {
    const detail = damaged.map((f) => `${f.path}: ${f.message ?? "invalid"}`).join("; ");
    throw new InTheLoopError(
      "invalid",
      detail ? `Cannot set up this folder: ${detail}` : "Cannot set up this folder: it was not found",
      { path: damaged[0]?.path ?? "." },
    );
  }

  const missing = new Set(report.files.filter((f) => f.status === "missing").map((f) => f.path));
  const created: string[] = [];

  if (missing.has("config.json")) {
    const tz = timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!isValidTimeZone(tz)) {
      throw new InTheLoopError("invalid", `Invalid timezone: ${String(tz)}`);
    }
    const config: Config = { schemaVersion: SCHEMA_VERSION, timezone: tz };
    writeFileAtomic.sync(join(dirPath, "config.json"), canonicalJson(config), { encoding: "utf8" });
    created.push("config.json");
  }
  if (missing.has("schedule.json")) {
    writeFileAtomic.sync(join(dirPath, "schedule.json"), canonicalJson(defaultSchedule()), {
      encoding: "utf8",
    });
    created.push("schedule.json");
  }
  if (missing.has(".gitattributes")) {
    writeFileAtomic.sync(join(dirPath, ".gitattributes"), GITATTRIBUTES_TEXT, { encoding: "utf8" });
    created.push(".gitattributes");
  }
  if (missing.has(".gitignore")) {
    writeFileAtomic.sync(join(dirPath, ".gitignore"), GITIGNORE_TEXT, { encoding: "utf8" });
    created.push(".gitignore");
  }
  return { created };
}

/**
 * Evaluates repeat rules against `today` in the store's timezone and writes
 * any generated tasks and rule updates exclusively through `DataStore`.
 */
export async function runRepeatScheduler(
  store: DataStore,
  now: Date = new Date(),
): Promise<{ today: string; created: string[]; marked: string[] }> {
  const cfg = store.getConfig()?.data;
  const tz =
    cfg && isValidTimeZone(cfg.timezone)
      ? cfg.timezone
      : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(tz, now);

  if (store.isReadOnly() || !cfg || !isValidTimeZone(cfg.timezone)) {
    return { today, created: [], marked: [] };
  }

  const ruleEntries = store.listRules();
  const taskEntries = store.listTasks();
  const rules = ruleEntries.map((entry) => entry.data as unknown as Rule);
  const tasks = taskEntries.map((entry) => entry.data);
  const plan = planRun(rules, tasks, today);

  let lastTodo = tasks
    .filter((t) => t.status === "todo")
    .map((t) => t.rank)
    .sort()
    .pop();

  const created: string[] = [];
  const marked: string[] = [];

  for (const step of plan) {
    const ruleEntry = ruleEntries.find((r) => r.data.id === step.rule);
    if (!ruleEntry) continue;
    const rule = ruleEntry.data;

    if (step.action === "create") {
      const rank = rankAfter(lastTodo);
      lastTodo = rank;
      const createdTask = await store.createTask({
        title: rule.task.title,
        status: "todo",
        priority: rule.task.priority,
        risk: rule.task.risk,
        rank,
        people: [...rule.task.people],
        subtasks: [],
        createdAt: nowTimestamp(now),
        due: step.date,
        ...(rule.task.project !== undefined ? { project: rule.task.project } : {}),
        ...(rule.task.initiative !== undefined ? { initiative: rule.task.initiative } : {}),
        recurringId: rule.id,
      });
      created.push(createdTask.data.id);
    } else {
      marked.push(step.existingTask ?? step.rule);
    }

    await store.updateRule(
      rule.id,
      { ...rule, lastGeneratedFor: step.date },
      ruleEntry.etag,
    );
  }

  return { today, created, marked };
}

function rejectReadOnlyKeys(
  patch: Record<string, unknown>,
  readOnlyKeys: readonly string[],
): void {
  for (const key of readOnlyKeys) {
    if (key in patch) {
      throw new InTheLoopError("invalid", `${key} is read-only and cannot be modified`);
    }
  }
}

function applyPatch<T extends Record<string, unknown>>(
  base: T,
  patch: Record<string, unknown>,
  allowedKeys: readonly string[],
): T {
  const next = structuredClone(base);
  for (const key of allowedKeys) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === undefined) {
      delete next[key];
    } else {
      (next as Record<string, unknown>)[key] = structuredClone(value);
    }
  }
  return next;
}

function assertValidTaskId(id: string): void {
  if (!ID_PATTERNS.task.test(id)) {
    throw new InTheLoopError("invalid", `task id is invalid: ${id}`);
  }
}

function assertValidRuleId(id: string): void {
  if (!ID_PATTERNS.rule.test(id)) {
    throw new InTheLoopError("invalid", `rule id is invalid: ${id}`);
  }
}

function assertValidSlugFormat(slug: string, label: string): void {
  if (!SLUG_RE.test(slug) || slug.length > SLUG_MAX || RESERVED_SLUGS.has(slug)) {
    throw new InTheLoopError("invalid", `${label} slug is invalid: ${slug}`);
  }
}

function maxRankInStatus(store: DataStore, status: TaskStatus, excludeId?: string): string | undefined {
  let max: string | undefined;
  for (const { data: task } of store.listTasks()) {
    if (task.status !== status || task.id === excludeId) continue;
    if (max === undefined || task.rank > max) max = task.rank;
  }
  return max;
}

/** Every repeat rule belongs to a project; there is no default, so callers must name one. Tasks may have none (Triage). */
function requireProject(slug: string | undefined, what: string): string {
  if (slug === undefined) {
    throw new InTheLoopError("invalid", `project is required: every ${what} belongs to a project`);
  }
  return slug;
}

function assertEntityReferences(
  store: DataStore,
  fields: {
    project?: string;
    initiative?: string;
    waitingOn?: string;
    people?: string[];
    dependsOn?: string[];
  },
): void {
  if (fields.project !== undefined && !store.getProject(fields.project)) {
    throw new InTheLoopError("invalid", `project: no project ${fields.project}`);
  }
  if (fields.initiative !== undefined && !store.getInitiative(fields.initiative)) {
    throw new InTheLoopError("invalid", `initiative: no initiative ${fields.initiative}`);
  }
  if (fields.waitingOn !== undefined && !store.getPerson(fields.waitingOn)) {
    throw new InTheLoopError("invalid", `waitingOn: no person ${fields.waitingOn}`);
  }
  if (fields.people !== undefined) {
    for (const personSlug of fields.people) {
      if (!store.getPerson(personSlug)) {
        throw new InTheLoopError("invalid", `people: no person ${personSlug}`);
      }
    }
  }
  if (fields.dependsOn !== undefined) {
    for (const depId of fields.dependsOn) {
      if (!store.getTask(depId)) {
        throw new InTheLoopError("invalid", `dependsOn: no task ${depId}`);
      }
    }
  }
}

function timezoneForStore(store: DataStore): string {
  const tz = store.getConfig()?.data.timezone;
  return tz && isValidTimeZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function todayForStore(store: DataStore, now: Date): string {
  return todayIn(timezoneForStore(store), now);
}

function quickAddContextForStore(store: DataStore, now: Date): QuickAddContext {
  return {
    today: todayForStore(store, now),
    people: store.listPeople().map((p) => p.data),
    projects: store.listProjects().map((p) => p.data),
    initiatives: store.listInitiatives().map((i) => i.data),
  };
}

function findActiveFocusEntry(store: DataStore, today: string): WithEtag<DayState> | undefined {
  const todayEntry = store.getDayState(today);
  if (todayEntry?.data.focus.session) return todayEntry;
  const yesterdayEntry = store.getDayState(addDays(today, -1));
  if (yesterdayEntry?.data.focus.session) return yesterdayEntry;
  return undefined;
}

/**
 * Reconciles any active focus or break session on `today` or `yesterday` against `now`,
 * persisting completed transitions via `store.saveDayState` and returning the current snapshot.
 */
export async function reconcileFocusTimer(
  store: DataStore,
  now: Date = new Date(),
  opts?: { fromRestart?: boolean },
): Promise<{ snapshot: FocusSnapshot; event?: "focus_ended" | "break_ended" }> {
  const today = todayForStore(store, now);
  const config = (store.getSchedule()?.data ?? defaultSchedule()).focusTimer;
  const todayEntry = store.getDayState(today);
  const activeEntry = findActiveFocusEntry(store, today);

  if (!activeEntry) {
    return {
      snapshot: computeFocusSnapshot(todayEntry?.data, config, today, now),
    };
  }

  const res = advanceFocusIfDue(activeEntry.data, config, now, opts);
  if (!res.changed) {
    return {
      snapshot: computeFocusSnapshot(activeEntry.data, config, activeEntry.data.date, now),
    };
  }

  if (store.isReadOnly()) {
    return {
      snapshot: computeFocusSnapshot(activeEntry.data, config, activeEntry.data.date, now),
    };
  }

  const saved = await store.saveDayState(activeEntry.data.date, res.state, activeEntry.etag);
  const snapshot = saved.data.focus.session
    ? computeFocusSnapshot(saved.data, config, saved.data.date, now)
    : computeFocusSnapshot(store.getDayState(today)?.data, config, today, now);

  return {
    snapshot,
    ...(res.event !== undefined ? { event: res.event } : {}),
  };
}

/**
 * Creates the service handlers backing every IPC channel in `ChannelMap`.
 * All reads and writes go strictly through `DataStore`.
 */
export function createCoreService(ctx: CoreServiceContext): CoreServiceHandlers {
  const now = (): Date => (ctx.clock ? ctx.clock() : new Date());
  let fallbackTheme: ThemeMode = "auto";

  const requireStore = (): DataStore => {
    const store = ctx.getStore();
    if (!store) {
      throw new InTheLoopError("not_found", "No data folder is open");
    }
    return store;
  };

  const applyFocusMutation = async (
    mutate: (state: DayState, d: Date) => DayState,
    opts?: { reconcileFirst?: boolean; returnTodayAfterSave?: boolean },
  ): Promise<FocusSnapshot> => {
    const store = requireStore();
    const d = now();
    if (opts?.reconcileFirst) {
      await reconcileFocusTimer(store, d);
    }
    const today = todayForStore(store, d);
    const config = (store.getSchedule()?.data ?? defaultSchedule()).focusTimer;
    const target = findActiveFocusEntry(store, today) ?? store.getDayState(today);
    const next = mutate(target?.data ?? emptyDayState(today, d), d);
    const saved = await store.saveDayState(next.date, next, target?.etag);
    const resultData =
      opts?.returnTodayAfterSave && next.date !== today
        ? store.getDayState(today)?.data
        : saved.data;
    const resultDate = opts?.returnTodayAfterSave ? today : next.date;
    const snapshot = computeFocusSnapshot(resultData, config, resultDate, d);
    ctx.host?.onFocusChanged?.(snapshot);
    return snapshot;
  };

  const buildShutdownStateResult = (
    store: DataStore,
    date: string,
    d: Date,
  ): ShutdownStateResult => {
    const tz = timezoneForStore(store);
    const schedule = store.getSchedule()?.data ?? defaultSchedule();
    const entry = store.getDayState(date);
    const dayState = entry?.data ?? emptyDayState(date, d);
    const summary = computeShutdownSummary(store, date, tz);
    const riskTasks = store
      .listTasks()
      .filter(({ data: t }) => t.status !== "done" && t.risk === true)
      .sort((a, b) => compareMyDayTasks(a.data, b.data));
    const dueTasks = store
      .listTasks()
      .filter(
        ({ data: t }) =>
          t.status !== "done" && !t.archived && t.due !== undefined && t.due <= date,
      )
      .sort((a, b) => compareMyDayTasks(a.data, b.data));
    const shutdownBlock = findShutdownBlock(schedule);
    const clock = computeClock(schedule, tz, d);
    const isLateBannerDue =
      date === clock.today && isShutdownLateBannerDue(schedule, entry?.data, clock);
    return {
      date,
      dayState,
      ...(entry?.etag !== undefined ? { etag: entry.etag } : {}),
      summary,
      riskTasks,
      dueTasks,
      shutdownBlock,
      isLateBannerDue,
    };
  };

  return {
    "meta:get": async (): Promise<MetaInfo> => {
      const store = requireStore();
      const cfg = store.getConfig();
      return {
        config: cfg?.data,
        configEtag: cfg?.etag,
        dataPath: store.getRoot(),
        today: todayForStore(store, now()),
        problemCount: store.getProblems().length,
        blockedCount: store.getBlockedIntents().length,
        readOnly: store.isReadOnly(),
      };
    },

    "meta:updateConfig": async (patch: UpdateConfigPatch, etag: string) => {
      const store = requireStore();
      rejectReadOnlyKeys(patch as Record<string, unknown>, ["schemaVersion"]);
      const existing = store.getConfig();
      if (!existing) {
        throw new InTheLoopError("not_found", "config.json not found", { path: "config.json" });
      }
      if ("timezone" in patch && patch.timezone === undefined) {
        throw new InTheLoopError("invalid", "timezone is required");
      }
      const next = applyPatch(
        existing.data,
        patch as Record<string, unknown>,
        ["timezone", "displayName"],
      );
      return store.saveConfig(next, etag);
    },

    "meta:problems": async () => {
      const store = requireStore();
      return {
        problems: store.getProblems(),
        blockedIntents: store.getBlockedIntents(),
      };
    },

    "meta:assignProject": async (path: string, project: string) => {
      const store = requireStore();
      await store.assignProject(path, project);
    },

    "meta:fixFormat": async (path: string) => {
      const store = requireStore();
      await store.fixFormat(path);
    },

    "meta:chooseDataFolder": async () => {
      if (ctx.host?.chooseDataFolder) {
        return ctx.host.chooseDataFolder();
      }
      return { changed: false };
    },

    "meta:createDataFolder": async () => {
      if (ctx.host?.createDataFolder) {
        return ctx.host.createDataFolder();
      }
      return { changed: false };
    },

    "meta:repairDataFolder": async () => {
      if (ctx.host?.repairDataFolder) {
        return ctx.host.repairDataFolder();
      }
      return { changed: false, created: [] };
    },

    "meta:reveal": async () => {
      if (ctx.host?.reveal) {
        await ctx.host.reveal();
        return;
      }
      requireStore();
    },

    "meta:validate": async () => {
      const store = requireStore();
      const tree = checkTree(store.getRoot());
      const counts = summarize(tree);
      return {
        filesChecked: tree.filesChecked,
        errors: counts.errors,
        warnings: counts.warnings,
        problems: tree.problems,
      };
    },

    "meta:retryIntent": async (id: string) => {
      const store = requireStore();
      await store.retryIntent(id);
    },

    "meta:discardIntent": async (id: string) => {
      const store = requireStore();
      await store.discardIntent(id);
    },

    "meta:copyText": async (text: string): Promise<void> => {
      if (ctx.host?.copyText) {
        await ctx.host.copyText(text);
      }
    },

    "meta:quit": async (): Promise<void> => {
      if (ctx.host?.quitApp) {
        await ctx.host.quitApp();
      }
    },

    "meta:answerClose": async (close: boolean): Promise<void> => {
      ctx.host?.answerClose?.(close);
    },

    "tasks:list": async (filter?: TaskListFilter): Promise<WithEtag<Task>[]> => {
      const store = requireStore();
      const searchQuery = normalizeSearchQuery(filter?.search);
      const today = filter?.overdue !== undefined ? todayForStore(store, now()) : undefined;
      const items = store.listTasks().filter(({ data: t }) => {
        if (filter?.triage === true) {
          if (!isTriageTask(t)) return false;
        } else if (filter?.triage === false) {
          if (t.status === "done" || isTriageTask(t)) return false;
        }
        if (filter?.status !== undefined) {
          if (t.status !== filter.status) return false;
        } else if (!filter?.includeDone && t.status === "done") {
          return false;
        }
        if (!filter?.includeArchived && t.archived === true) {
          return false;
        }
        if (filter?.project !== undefined && t.project !== filter.project) return false;
        if (filter?.initiative !== undefined && !taskBelongsToInitiative(t, filter.initiative)) {
          return false;
        }
        if (
          filter?.person !== undefined &&
          !t.people.includes(filter.person) &&
          t.waitingOn !== filter.person
        ) {
          return false;
        }
        if (filter?.waitingOn !== undefined && t.waitingOn !== filter.waitingOn) return false;
        if (filter?.priority !== undefined && t.priority !== filter.priority) return false;
        if (filter?.risk !== undefined && t.risk !== filter.risk) return false;
        if (filter?.blocked !== undefined && Boolean(t.blocked) !== filter.blocked) return false;
        if (filter?.overdue !== undefined && today !== undefined) {
          const isOverdue = t.status !== "done" && t.due !== undefined && t.due < today;
          if (isOverdue !== filter.overdue) return false;
        }
        if (filter?.dueAfter !== undefined && (t.due === undefined || t.due < filter.dueAfter)) {
          return false;
        }
        if (filter?.dueBefore !== undefined && (t.due === undefined || t.due > filter.dueBefore)) {
          return false;
        }
        if (
          filter?.externalKey !== undefined &&
          t.external?.key.toLowerCase() !== filter.externalKey.toLowerCase()
        ) {
          return false;
        }
        if (
          filter?.externalProvider !== undefined &&
          t.external?.provider !== filter.externalProvider
        ) {
          return false;
        }
        if (searchQuery !== undefined && !taskMatchesSearch(store, t, searchQuery)) {
          return false;
        }
        return true;
      });
      items.sort((a, b) => {
        if (a.data.rank < b.data.rank) return -1;
        if (a.data.rank > b.data.rank) return 1;
        return a.data.id.localeCompare(b.data.id);
      });
      return items;
    },

    "tasks:get": async (id: string): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      const item = store.getTask(id);
      if (!item) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }
      return item;
    },

    "tasks:create": async (input: CreateTaskInput): Promise<WithEtag<Task>> => {
      const store = requireStore();
      const rawInput = input as unknown as Record<string, unknown>;
      if ("completedAt" in rawInput && rawInput.completedAt !== undefined) {
        throw new InTheLoopError("invalid", "completedAt is read-only and cannot be set directly");
      }
      if ("id" in rawInput || "createdAt" in rawInput || "recurringId" in rawInput) {
        throw new InTheLoopError("invalid", "id, createdAt, and recurringId cannot be set on create");
      }

      const status: TaskStatus = input.status ?? "todo";
      if (!(TASK_STATUSES as readonly string[]).includes(status)) {
        throw new InTheLoopError("invalid", `status must be one of: ${TASK_STATUSES.join(", ")}`);
      }

      assertEntityReferences(store, {
        project: input.project,
        initiative: input.initiative,
        waitingOn: input.waitingOn,
        people: input.people,
        dependsOn: input.dependsOn,
      });

      const d = now();
      const rank = input.rank ?? rankAfter(maxRankInStatus(store, status));
      const newTask: Omit<Task, "id"> = {
        title: input.title,
        status,
        priority: input.priority ?? "normal",
        risk: input.risk ?? false,
        ...(input.blocked === true ? { blocked: true } : {}),
        rank,
        people: input.people ? [...input.people] : [],
        subtasks: input.subtasks ? structuredClone(input.subtasks) : [],
        createdAt: nowTimestamp(d),
        ...(input.due !== undefined ? { due: input.due } : {}),
        ...(input.dependsOn !== undefined && input.dependsOn.length > 0
          ? { dependsOn: [...input.dependsOn] }
          : {}),
        ...(input.external !== undefined
          ? {
              external: {
                provider: input.external.provider.trim().toLowerCase(),
                key: input.external.key.trim(),
                url: input.external.url.trim(),
              },
            }
          : {}),
        ...(input.links !== undefined && input.links.length > 0
          ? {
              links: input.links.map((l) => {
                const trimmedLabel = l.label?.trim();
                return {
                  url: l.url.trim(),
                  ...(trimmedLabel ? { label: trimmedLabel } : {}),
                };
              }),
            }
          : {}),
        ...(input.project !== undefined ? { project: input.project } : {}),
        ...(input.initiative !== undefined ? { initiative: input.initiative } : {}),
        ...(input.waitingOn !== undefined ? { waitingOn: input.waitingOn } : {}),
        ...(input.source !== undefined ? { source: structuredClone(input.source) } : {}),
        ...(status === "done" ? { completedAt: nowTimestamp(d) } : {}),
      };

      return store.createTask(newTask);
    },

    "tasks:update": async (
      id: string,
      patch: UpdateTaskPatch,
      etag: string,
    ): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      rejectReadOnlyKeys(patch as Record<string, unknown>, TASK_READONLY_KEYS);

      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }

      const next = applyPatch(existing.data, patch as Record<string, unknown>, TASK_EDITABLE_KEYS);
      if (next.blocked === false) {
        delete next.blocked;
      }
      if (next.archived === false) {
        delete next.archived;
      }
      if (next.dependsOn !== undefined && next.dependsOn.length === 0) {
        delete next.dependsOn;
      }
      if ((next as Record<string, unknown>).external === null) {
        delete next.external;
      } else if (next.external !== undefined) {
        next.external = {
          ...next.external,
          provider: next.external.provider.trim().toLowerCase(),
          key: next.external.key.trim(),
          url: next.external.url.trim(),
        };
      }
      if (next.links !== undefined) {
        if (next.links.length === 0) {
          delete next.links;
        } else {
          next.links = next.links.map((l) => {
            const trimmedLabel = l.label?.trim();
            return {
              url: l.url.trim(),
              ...(trimmedLabel ? { label: trimmedLabel } : {}),
            };
          });
        }
      }
      if (next.dependsOn !== undefined) {
        if (next.dependsOn.includes(id)) {
          throw new InTheLoopError("invalid", "dependsOn cannot include the task itself");
        }
        const taskMap = new Map<string, Task>();
        for (const { data: t } of store.listTasks()) {
          taskMap.set(t.id, t);
        }
        const cycle = wouldCreateDependencyCycle(id, next.dependsOn, taskMap);
        if (cycle) {
          throw new InTheLoopError(
            "invalid",
            `dependsOn forms a circular dependency: ${cycle.join(" -> ")}`,
          );
        }
      }
      assertEntityReferences(store, {
        project: next.project,
        initiative: next.initiative,
        waitingOn: next.waitingOn,
        people: next.people,
        dependsOn: next.dependsOn,
      });

      if (next.status === "done") {
        if (existing.data.status !== "done" || !next.completedAt) {
          next.completedAt = nowTimestamp(now());
        }
      } else {
        if ("archived" in patch && patch.archived === true) {
          throw new InTheLoopError("invalid", "archived is only allowed when status is done");
        }
        delete next.completedAt;
        delete next.archived;
      }

      return store.updateTask(id, next, etag);
    },

    "tasks:remove": async (id: string, etag: string): Promise<void> => {
      const store = requireStore();
      assertValidTaskId(id);
      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }

      const steps: IntentStep[] = [];
      for (const other of store.listTasks()) {
        if (other.data.id === id) continue;
        if (!other.data.dependsOn?.includes(id)) continue;
        const updatedOther = structuredClone(other.data);
        const remaining = updatedOther.dependsOn!.filter((depId) => depId !== id);
        if (remaining.length > 0) {
          updatedOther.dependsOn = remaining;
        } else {
          delete updatedOther.dependsOn;
        }
        steps.push({
          path: `tasks/${other.data.id}.json`,
          beforeEtag: other.etag,
          afterContent: canonicalJson(updatedOther),
        });
      }

      const noteDoc = store.getTaskNote(id);
      if (noteDoc.exists && noteDoc.etag) {
        steps.push({
          path: `tasks/${id}.md`,
          beforeEtag: noteDoc.etag,
          afterContent: "delete",
        });
      }

      steps.push({
        path: `tasks/${id}.json`,
        beforeEtag: etag,
        afterContent: "delete",
      });

      await store.runIntent("delete-task", steps);
    },

    "tasks:complete": async (id: string): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }
      if (existing.data.status === "done" && existing.data.completedAt) {
        return existing;
      }
      const next: Task = {
        ...structuredClone(existing.data),
        status: "done",
        completedAt: nowTimestamp(now()),
      };
      return store.updateTask(id, next, existing.etag);
    },

    "tasks:reopen": async (id: string, status: TaskStatus = "todo"): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      if (!(TASK_STATUSES as readonly string[]).includes(status) || status === "done") {
        throw new InTheLoopError("invalid", "reopen status must be todo or in_progress");
      }
      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }

      const next: Task = {
        ...structuredClone(existing.data),
        status,
        rank: rankAfter(maxRankInStatus(store, status, id)),
      };
      delete next.completedAt;
      delete next.archived;
      return store.updateTask(id, next, existing.etag);
    },

    "tasks:move": async (id: string, input: MoveTaskInput): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      if (!(TASK_STATUSES as readonly string[]).includes(input.status)) {
        throw new InTheLoopError(
          "invalid",
          `status must be one of: ${TASK_STATUSES.join(", ")}`,
        );
      }

      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }

      if (input.beforeId !== undefined && input.beforeId === id) {
        throw new InTheLoopError("invalid", "beforeId cannot equal task id");
      }
      if (input.afterId !== undefined && input.afterId === id) {
        throw new InTheLoopError("invalid", "afterId cannot equal task id");
      }
      if (
        input.beforeId !== undefined &&
        input.afterId !== undefined &&
        input.beforeId === input.afterId
      ) {
        throw new InTheLoopError("invalid", "beforeId and afterId must differ");
      }

      let beforeTask: Task | undefined;
      if (input.beforeId !== undefined) {
        assertValidTaskId(input.beforeId);
        const found = store.getTask(input.beforeId);
        if (!found) {
          throw new InTheLoopError("invalid", `beforeId: no task ${input.beforeId}`);
        }
        if (found.data.status !== input.status) {
          throw new InTheLoopError(
            "invalid",
            `beforeId: task ${input.beforeId} has status ${found.data.status}, expected ${input.status}`,
          );
        }
        beforeTask = found.data;
      }

      let afterTask: Task | undefined;
      if (input.afterId !== undefined) {
        assertValidTaskId(input.afterId);
        const found = store.getTask(input.afterId);
        if (!found) {
          throw new InTheLoopError("invalid", `afterId: no task ${input.afterId}`);
        }
        if (found.data.status !== input.status) {
          throw new InTheLoopError(
            "invalid",
            `afterId: task ${input.afterId} has status ${found.data.status}, expected ${input.status}`,
          );
        }
        afterTask = found.data;
      }

      let newRank: string;
      try {
        if (beforeTask && afterTask) {
          newRank = rankBetween(beforeTask.rank, afterTask.rank);
        } else if (beforeTask) {
          newRank = rankAfter(beforeTask.rank);
        } else if (afterTask) {
          newRank = rankBetween(undefined, afterTask.rank);
        } else {
          newRank = rankAfter(maxRankInStatus(store, input.status, id));
        }
      } catch (err) {
        throw new InTheLoopError("invalid", (err as Error).message);
      }

      const next: Task = {
        ...structuredClone(existing.data),
        status: input.status,
        rank: newRank,
      };
      if (input.status === "done") {
        if (existing.data.status !== "done" || !next.completedAt) {
          next.completedAt = nowTimestamp(now());
        }
      } else {
        delete next.completedAt;
        delete next.archived;
      }

      return store.updateTask(id, next, existing.etag);
    },

    "tasks:quickMove": async (
      id: string,
      action: QuickMoveAction,
      person?: string,
    ): Promise<WithEtag<Task>> => {
      const store = requireStore();
      assertValidTaskId(id);
      const existing = store.getTask(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }

      const d = now();
      const next = structuredClone(existing.data);

      switch (action) {
        case "start":
          next.status = "in_progress";
          delete next.waitingOn;
          delete next.completedAt;
          break;
        case "wait":
          if (!person || !store.getPerson(person)) {
            throw new InTheLoopError("invalid", `person: no person ${String(person)}`);
          }
          next.waitingOn = person;
          break;
        case "next_day": {
          const schedule = store.getSchedule()?.data ?? defaultSchedule();
          next.due = nextWorkday(todayForStore(store, d), schedule.workdays);
          break;
        }
        case "later":
          delete next.due;
          break;
        default:
          throw new InTheLoopError("invalid", `Unknown quickMove action: ${String(action)}`);
      }

      return store.updateTask(id, next, existing.etag);
    },

    "tasks:note:get": async (id: string) => {
      const store = requireStore();
      assertValidTaskId(id);
      if (!store.getTask(id)) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }
      return store.getTaskNote(id);
    },

    "tasks:note:save": async (id: string, text: string, etag?: string) => {
      const store = requireStore();
      assertValidTaskId(id);
      if (!store.getTask(id)) {
        throw new InTheLoopError("not_found", `Task not found: ${id}`, { path: `tasks/${id}.json` });
      }
      return store.saveTaskNote(id, text, etag);
    },

    "people:list": async () => {
      const store = requireStore();
      return store.listPeople();
    },

    "people:create": async (input: CreatePersonInput): Promise<WithEtag<Person>> => {
      const store = requireStore();
      const raw = input as unknown as Record<string, unknown>;
      if ("createdAt" in raw) {
        throw new InTheLoopError("invalid", "createdAt cannot be set on create");
      }
      const person: Person = {
        slug: input.slug,
        name: input.name,
        createdAt: nowTimestamp(now()),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(typeof input.notes === "string" && input.notes.trim().length === 0
          ? {}
          : input.notes !== undefined
            ? { notes: input.notes }
            : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
      };
      return store.createPerson(person);
    },

    "people:update": async (
      slug: string,
      patch: UpdatePersonPatch,
      etag: string,
    ): Promise<WithEtag<Person>> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "person");
      rejectReadOnlyKeys(patch as Record<string, unknown>, SLUG_READONLY_KEYS);
      const existing = store.getPerson(slug);
      if (!existing) {
        throw new InTheLoopError("not_found", `Person not found: ${slug}`, {
          path: `people/${slug}.json`,
        });
      }
      const next = applyPatch(
        existing.data,
        patch as Record<string, unknown>,
        ["name", "role", "notes", "color", "archived"],
      );
      if (typeof next.notes === "string" && next.notes.trim().length === 0) delete next.notes;
      return store.updatePerson(slug, next, etag);
    },

    "people:deleteImpact": async (slug: string): Promise<DeleteImpact> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "person");
      if (!store.getPerson(slug)) {
        throw new InTheLoopError("not_found", `Person not found: ${slug}`, {
          path: `people/${slug}.json`,
        });
      }
      const tasks = store
        .listTasks()
        .filter((t) => t.data.people.includes(slug) || t.data.waitingOn === slug).length;
      const rules = store.listRules().filter((r) => r.data.task.people.includes(slug)).length;
      return { tasks, rules };
    },

    "people:delete": async (slug: string): Promise<void> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "person");
      const existing = store.getPerson(slug);
      if (!existing) {
        throw new InTheLoopError("not_found", `Person not found: ${slug}`, {
          path: `people/${slug}.json`,
        });
      }

      const steps: IntentStep[] = [];
      for (const task of store.listTasks()) {
        const hasPerson = task.data.people.includes(slug);
        const isWaiting = task.data.waitingOn === slug;
        if (!hasPerson && !isWaiting) continue;
        const next = structuredClone(task.data);
        next.people = next.people.filter((p) => p !== slug);
        if (isWaiting) delete next.waitingOn;
        steps.push({
          path: `tasks/${task.data.id}.json`,
          beforeEtag: task.etag,
          afterContent: canonicalJson(next),
        });
      }

      for (const rule of store.listRules()) {
        if (!rule.data.task.people.includes(slug)) continue;
        const next = structuredClone(rule.data);
        next.task.people = next.task.people.filter((p) => p !== slug);
        steps.push({
          path: `rules/${rule.data.id}.json`,
          beforeEtag: rule.etag,
          afterContent: canonicalJson(next),
        });
      }

      steps.push({
        path: `people/${slug}.json`,
        beforeEtag: existing.etag,
        afterContent: "delete",
      });

      await store.runIntent("delete-person", steps);
    },

    "initiatives:list": async () => {
      const store = requireStore();
      return store.listInitiatives();
    },

    "initiatives:create": async (input: CreateInitiativeInput): Promise<WithEtag<Initiative>> => {
      const store = requireStore();
      const raw = input as unknown as Record<string, unknown>;
      if ("createdAt" in raw) {
        throw new InTheLoopError("invalid", "createdAt cannot be set on create");
      }
      const initiative: Initiative = {
        slug: input.slug,
        name: input.name,
        active: input.active ?? true,
        createdAt: nowTimestamp(now()),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.due !== undefined ? { due: input.due } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
      };
      return store.createInitiative(initiative);
    },

    "initiatives:update": async (
      slug: string,
      patch: UpdateInitiativePatch,
      etag: string,
    ): Promise<WithEtag<Initiative>> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "initiative");
      rejectReadOnlyKeys(patch as Record<string, unknown>, SLUG_READONLY_KEYS);
      const existing = store.getInitiative(slug);
      if (!existing) {
        throw new InTheLoopError("not_found", `Initiative not found: ${slug}`, {
          path: `initiatives/${slug}.json`,
        });
      }
      const next = applyPatch(
        existing.data,
        patch as Record<string, unknown>,
        ["name", "active", "description", "color", "due", "archived"],
      );
      return store.updateInitiative(slug, next, etag);
    },

    "projects:list": async () => {
      const store = requireStore();
      return store.listProjects();
    },

    "projects:create": async (input: CreateProjectInput): Promise<WithEtag<Project>> => {
      const store = requireStore();
      const raw = input as unknown as Record<string, unknown>;
      if ("createdAt" in raw) {
        throw new InTheLoopError("invalid", "createdAt cannot be set on create");
      }
      if ("initiative" in raw) {
        throw new InTheLoopError("invalid", "initiative cannot be set on a project; set it on tasks");
      }
      const project: Project = {
        slug: input.slug,
        name: input.name,
        createdAt: nowTimestamp(now()),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
      };
      return store.createProject(project);
    },

    "projects:update": async (
      slug: string,
      patch: UpdateProjectPatch,
      etag: string,
    ): Promise<WithEtag<Project>> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "project");
      rejectReadOnlyKeys(patch as Record<string, unknown>, SLUG_READONLY_KEYS);
      const existing = store.getProject(slug);
      if (!existing) {
        throw new InTheLoopError("not_found", `Project not found: ${slug}`, {
          path: `projects/${slug}.json`,
        });
      }
      if (patch.archived === true && !existing.data.archived) {
        const openTasks = store
          .listTasks()
          .filter((t) => t.data.project === slug && t.data.status !== "done").length;
        if (openTasks > 0) {
          throw new InTheLoopError(
            "invalid",
            `Project ${slug} still has ${openTasks} open task(s); finish or move them before archiving`,
          );
        }
      }
      const next = applyPatch(
        existing.data,
        patch as Record<string, unknown>,
        ["name", "color", "archived"],
      );
      return store.updateProject(slug, next, etag);
    },

    "projects:deleteImpact": async (slug: string): Promise<DeleteImpact> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "project");
      if (!store.getProject(slug)) {
        throw new InTheLoopError("not_found", `Project not found: ${slug}`, {
          path: `projects/${slug}.json`,
        });
      }
      const tasks = store.listTasks().filter((t) => t.data.project === slug).length;
      const rules = store.listRules().filter((r) => r.data.task.project === slug).length;
      return { tasks, rules };
    },

    "projects:delete": async (slug: string): Promise<void> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "project");
      const existing = store.getProject(slug);
      if (!existing) {
        throw new InTheLoopError("not_found", `Project not found: ${slug}`, {
          path: `projects/${slug}.json`,
        });
      }

      // Every open task and repeat rule needs a project; a project with only done tasks can be deleted along with them.
      const projectTasks = store.listTasks().filter((t) => t.data.project === slug);
      const openTasks = projectTasks.filter((t) => t.data.status !== "done");
      const rulesUsing = store.listRules().filter((r) => r.data.task.project === slug).length;
      if (openTasks.length > 0 || rulesUsing > 0) {
        throw new InTheLoopError(
          "invalid",
          `Project ${slug} still has ${openTasks.length} open task(s) and ${rulesUsing} repeat rule(s); finish or move them first`,
        );
      }

      const steps: IntentStep[] = [];
      if (projectTasks.length > 0) {
        const deletedTaskIds = new Set(projectTasks.map((t) => t.data.id));
        for (const other of store.listTasks()) {
          if (deletedTaskIds.has(other.data.id)) continue;
          if (!other.data.dependsOn?.some((depId) => deletedTaskIds.has(depId))) continue;
          const updatedOther = structuredClone(other.data);
          const remaining = updatedOther.dependsOn!.filter((depId) => !deletedTaskIds.has(depId));
          if (remaining.length > 0) {
            updatedOther.dependsOn = remaining;
          } else {
            delete updatedOther.dependsOn;
          }
          steps.push({
            path: `tasks/${other.data.id}.json`,
            beforeEtag: other.etag,
            afterContent: canonicalJson(updatedOther),
          });
        }
        for (const doneTask of projectTasks) {
          const noteDoc = store.getTaskNote(doneTask.data.id);
          if (noteDoc.exists && noteDoc.etag) {
            steps.push({
              path: `tasks/${doneTask.data.id}.md`,
              beforeEtag: noteDoc.etag,
              afterContent: "delete",
            });
          }
          steps.push({
            path: `tasks/${doneTask.data.id}.json`,
            beforeEtag: doneTask.etag,
            afterContent: "delete",
          });
        }
      }

      steps.push({
        path: `projects/${slug}.json`,
        beforeEtag: existing.etag,
        afterContent: "delete",
      });

      await store.runIntent("delete-project", steps);
    },

    "quickAdd:parse": async (
      text: string,
      choices?: QuickAddChoicesInput,
    ): Promise<QuickAddParseResult> => {
      const store = requireStore();
      return parseQuickAdd(text, quickAddContextForStore(store, now()), choices);
    },

    "quickAdd:commit": async (
      text: string,
      choices?: QuickAddChoicesInput,
    ): Promise<WithEtag<Task>> => {
      const store = requireStore();
      const d = now();
      const ctx = quickAddContextForStore(store, d);
      const { result, peopleToCreate } = parseQuickAddWithCreations(text, ctx, choices);

      if (!result.valid || result.choicesNeeded.some((c) => c.required)) {
        const reason =
          result.choicesNeeded.find((c) => c.required)?.message ??
          result.warnings[0]?.message ??
          "Quick add text could not be parsed";
        throw new InTheLoopError("unparseable", reason);
      }

      const ts = nowTimestamp(d);
      for (const person of peopleToCreate) {
        await store.createPerson({
          slug: person.slug,
          name: person.name,
          createdAt: ts,
          ...(person.role !== undefined ? { role: person.role } : {}),
        });
      }

      const rank = rankAfter(maxRankInStatus(store, "todo"));
      const newTask: Omit<Task, "id"> = {
        title: result.title,
        status: "todo",
        priority: result.priority,
        risk: result.risk,
        ...(result.blocked ? { blocked: true } : {}),
        rank,
        people: [...result.people],
        subtasks: [],
        createdAt: ts,
        ...(result.due !== undefined ? { due: result.due } : {}),
        ...(result.project !== undefined ? { project: result.project } : {}),
        ...(result.initiative !== undefined ? { initiative: result.initiative } : {}),
        ...(result.waitingOn !== undefined ? { waitingOn: result.waitingOn } : {}),
      };

      return store.createTask(newTask);
    },

    "views:myDay": async (filter?: MyDayFilter): Promise<MyDayView> => {
      const store = requireStore();
      const actualToday = todayForStore(store, now());
      const targetDate =
        filter?.date !== undefined && filter.date >= actualToday ? filter.date : actualToday;
      return queryMyDay(store, targetDate, filter);
    },

    "views:wall": async (filter?: WallFilter): Promise<WallItem[]> => {
      const store = requireStore();
      return queryWall(store, todayForStore(store, now()), filter);
    },

    "views:initiativeSummary": async (slug: string): Promise<InitiativeSummary> => {
      const store = requireStore();
      assertValidSlugFormat(slug, "initiative");
      return queryInitiativeSummary(store, slug, todayForStore(store, now()));
    },

    "views:breadcrumbs": async (date?: string): Promise<BreadcrumbsResult | null> => {
      const store = requireStore();
      const targetDate = date ?? todayForStore(store, now());
      if (!isValidDate(targetDate)) {
        throw new InTheLoopError("invalid", `Invalid date: ${targetDate}`);
      }
      return queryBreadcrumbs(store, targetDate);
    },

    "day:clock": async (): Promise<ClockSnapshot> => {
      const store = requireStore();
      const schedule = store.getSchedule()?.data ?? defaultSchedule();
      return computeClock(schedule, timezoneForStore(store), now());
    },

    "day:get": async (date: string): Promise<WithEtag<DayState> | null> => {
      const store = requireStore();
      if (!isValidDate(date)) {
        throw new InTheLoopError("invalid", `Invalid date: ${date}`);
      }
      return store.getDayState(date) ?? null;
    },

    "settings:get": async (): Promise<SettingsGetResult> => {
      const store = requireStore();
      const existing = store.getSchedule();
      if (existing) {
        return { schedule: existing, isDefault: false };
      }
      return {
        schedule: { data: defaultSchedule(), etag: "" },
        isDefault: true,
      };
    },

    "settings:save": async (schedule: Schedule, etag?: string): Promise<WithEtag<Schedule>> => {
      const store = requireStore();
      return store.saveSchedule(schedule, etag);
    },

    "settings:testNotification": async (): Promise<TestNotificationResult> => {
      if (ctx.host?.testNotification) {
        return ctx.host.testNotification();
      }
      return { sent: false, fallback: "Desktop notifications are unavailable" };
    },

    "focus:state": async (): Promise<FocusSnapshot> => {
      const store = requireStore();
      const res = await reconcileFocusTimer(store, now());
      if (res.event) {
        ctx.host?.onFocusChanged?.(res.snapshot);
      }
      return res.snapshot;
    },

    "focus:start": async (): Promise<FocusSnapshot> => {
      const store = requireStore();
      const d = now();
      await reconcileFocusTimer(store, d);
      const today = todayForStore(store, d);
      const config = (store.getSchedule()?.data ?? defaultSchedule()).focusTimer;
      const activeEntry = findActiveFocusEntry(store, today);
      if (activeEntry) {
        throw new InTheLoopError("invalid", "A focus or break session is already active");
      }
      const todayEntry = store.getDayState(today);
      const next = startFocus(todayEntry?.data ?? emptyDayState(today, d), config, d);
      const saved = await store.saveDayState(today, next, todayEntry?.etag);
      const snapshot = computeFocusSnapshot(saved.data, config, today, d);
      ctx.host?.onFocusChanged?.(snapshot);
      return snapshot;
    },

    "focus:pause": () =>
      applyFocusMutation((state, d) => pauseFocus(state, d), { reconcileFirst: true }),

    "focus:resume": () =>
      applyFocusMutation((state, d) => resumeFocus(state, d), { reconcileFirst: true }),

    "focus:reset": async (): Promise<FocusSnapshot> => {
      const store = requireStore();
      const d = now();
      const today = todayForStore(store, d);
      const config = (store.getSchedule()?.data ?? defaultSchedule()).focusTimer;
      const activeEntry = findActiveFocusEntry(store, today);
      if (!activeEntry) {
        return computeFocusSnapshot(store.getDayState(today)?.data, config, today, d);
      }
      const next = resetFocus(activeEntry.data, d);
      await store.saveDayState(next.date, next, activeEntry.etag);
      const snapshot = computeFocusSnapshot(store.getDayState(today)?.data, config, today, d);
      ctx.host?.onFocusChanged?.(snapshot);
      return snapshot;
    },

    "focus:skip": () =>
      applyFocusMutation((state, d) => skipBreak(state, d), {
        reconcileFirst: true,
        returnTodayAfterSave: true,
      }),

    "rules:list": async (): Promise<WithEtag<RepeatRule>[]> => {
      const store = requireStore();
      return store.listRules();
    },

    "rules:create": async (input: CreateRuleInput): Promise<WithEtag<RepeatRule>> => {
      const store = requireStore();
      const rawInput = input as unknown as Record<string, unknown>;
      rejectReadOnlyKeys(rawInput, RULE_READONLY_KEYS);
      if (!input.task || typeof input.task !== "object" || Array.isArray(input.task)) {
        throw new InTheLoopError("invalid", "task must be an object");
      }
      if (input.task.people !== undefined && !Array.isArray(input.task.people)) {
        throw new InTheLoopError("invalid", "task.people must be an array");
      }

      assertEntityReferences(store, {
        project: input.task.project,
        initiative: input.task.initiative,
        people: input.task.people,
      });

      const task: RepeatRule["task"] = {
        title: input.task.title,
        priority: input.task.priority ?? "normal",
        risk: input.task.risk ?? false,
        people: input.task.people ? [...input.task.people] : [],
        project: requireProject(input.task.project, "repeat rule"),
        ...(input.task.initiative !== undefined ? { initiative: input.task.initiative } : {}),
      };

      const newRule: Omit<RepeatRule, "id"> = {
        task,
        frequency: input.frequency,
        interval: input.interval,
        ...(input.frequency === "weekly" && input.weekdays !== undefined
          ? { weekdays: [...input.weekdays] }
          : {}),
        ...(input.frequency === "monthly" && input.dayOfMonth !== undefined
          ? { dayOfMonth: input.dayOfMonth }
          : {}),
        startDate: input.startDate,
        ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        paused: input.paused ?? false,
        createdAt: nowTimestamp(now()),
      };

      return store.createRule(newRule);
    },

    "rules:update": async (
      id: string,
      patch: UpdateRulePatch,
      etag: string,
    ): Promise<WithEtag<RepeatRule>> => {
      const store = requireStore();
      assertValidRuleId(id);
      rejectReadOnlyKeys(patch as Record<string, unknown>, RULE_READONLY_KEYS);

      const existing = store.getRule(id);
      if (!existing) {
        throw new InTheLoopError("not_found", `Rule not found: ${id}`, {
          path: `rules/${id}.json`,
        });
      }

      const next = applyPatch(
        existing.data,
        patch as Record<string, unknown>,
        RULE_EDITABLE_KEYS,
      );
      if ("task" in patch) {
        if (!patch.task || typeof patch.task !== "object" || Array.isArray(patch.task)) {
          throw new InTheLoopError("invalid", "task must be an object");
        }
        next.task = applyPatch(
          existing.data.task,
          patch.task as Record<string, unknown>,
          RULE_TASK_EDITABLE_KEYS,
        );
      }

      if (next.frequency !== "weekly") {
        delete next.weekdays;
      }
      if (next.frequency !== "monthly") {
        delete next.dayOfMonth;
      }

      if (!Array.isArray(next.task.people)) {
        throw new InTheLoopError("invalid", "task.people must be an array");
      }

      if (next.task.project === undefined) {
        throw new InTheLoopError("invalid", "task.project cannot be cleared: every repeat rule creates tasks in a project");
      }
      assertEntityReferences(store, {
        project: next.task.project,
        initiative: next.task.initiative,
        people: next.task.people,
      });

      return store.updateRule(id, next, etag);
    },

    "rules:next": async (): Promise<RuleNextInfo[]> => {
      const store = requireStore();
      const today = todayForStore(store, now());
      return store.listRules().map(({ data: rule }) => ({
        id: rule.id,
        description: describeRule(rule as unknown as Rule),
        nextDate: nextOccurrence(rule as unknown as Rule, today),
      }));
    },

    "schedule:run": async (): Promise<ScheduleRunResult> => {
      const store = requireStore();
      return runRepeatScheduler(store, now());
    },

    "dayLog:list": async (from?: string, to?: string): Promise<string[]> => {
      const store = requireStore();
      return listDayLogDates(store, from, to);
    },

    "dayLog:get": async (date: string): Promise<DayLogGetResult> => {
      const store = requireStore();
      if (!isValidDate(date)) {
        throw new InTheLoopError("invalid", `Invalid date: ${date}`);
      }
      const doc = store.getDayLog(date);
      const text = doc.exists ? doc.text : dayLogTemplate(date);
      return {
        exists: doc.exists,
        date,
        text,
        ...(doc.etag !== undefined ? { etag: doc.etag } : {}),
      };
    },

    "dayLog:save": async (
      date: string,
      text: string,
      etag?: string,
    ): Promise<MarkdownDoc> => {
      const store = requireStore();
      if (!isValidDate(date)) {
        throw new InTheLoopError("invalid", `Invalid date: ${date}`);
      }
      return store.saveDayLog(date, text, etag);
    },

    "shutdown:state": async (date?: string): Promise<ShutdownStateResult> => {
      const store = requireStore();
      const d = now();
      const targetDate = date ?? todayForStore(store, d);
      if (!isValidDate(targetDate)) {
        throw new InTheLoopError("invalid", `Invalid date: ${targetDate}`);
      }
      return buildShutdownStateResult(store, targetDate, d);
    },

    "shutdown:saveStep": async (
      step: 1 | 2 | 3,
      patch?: ShutdownStepPatch,
    ): Promise<ShutdownStateResult> => {
      const store = requireStore();
      if (typeof step !== "number" || !Number.isInteger(step) || step < 1 || step > 3) {
        throw new InTheLoopError(
          "invalid",
          `shutdown step must be an integer 1-3, got: ${String(step)}`,
        );
      }
      const d = now();
      const today = todayForStore(store, d);
      const existing = store.getDayState(today);
      const next: DayState = existing ? structuredClone(existing.data) : emptyDayState(today, d);
      next.shutdown.step = step;

      if (patch?.checklist) {
        for (const key of ["reviewRisks", "dayLog", "breadcrumbs"] as const) {
          if (key in patch.checklist && patch.checklist[key] !== undefined) {
            if (typeof patch.checklist[key] !== "boolean") {
              throw new InTheLoopError("invalid", `shutdown.checklist.${key} must be a boolean`);
            }
            next.shutdown.checklist[key] = patch.checklist[key];
          }
        }
      }

      if (patch?.reviewed !== undefined) {
        for (const id of patch.reviewed) {
          assertValidTaskId(id);
        }
        next.shutdown.reviewed = Array.from(new Set(patch.reviewed));
      }

      if (patch?.promptedAt !== undefined) {
        if (!isValidTimestamp(patch.promptedAt)) {
          throw new InTheLoopError("invalid", "shutdown.promptedAt must be a UTC timestamp");
        }
        next.shutdown.promptedAt = patch.promptedAt;
      }

      next.updatedAt = nowTimestamp(d);
      await store.saveDayState(today, next, existing?.etag);
      return buildShutdownStateResult(store, today, d);
    },

    "shutdown:complete": async (): Promise<ShutdownStateResult> => {
      const store = requireStore();
      const d = now();
      const today = todayForStore(store, d);
      const existing = store.getDayState(today);
      const next: DayState = existing ? structuredClone(existing.data) : emptyDayState(today, d);
      const ts = nowTimestamp(d);
      next.shutdown.completedAt = ts;
      next.shutdown.step = 3;
      next.updatedAt = ts;
      await store.saveDayState(today, next, existing?.etag);
      return buildShutdownStateResult(store, today, d);
    },

    "shutdown:reopen": async (): Promise<ShutdownStateResult> => {
      const store = requireStore();
      const d = now();
      const today = todayForStore(store, d);
      const existing = store.getDayState(today);
      const next: DayState = existing ? structuredClone(existing.data) : emptyDayState(today, d);
      delete next.shutdown.completedAt;
      next.updatedAt = nowTimestamp(d);
      await store.saveDayState(today, next, existing?.etag);
      return buildShutdownStateResult(store, today, d);
    },

    "theme:get": async (): Promise<ThemeState> => {
      if (ctx.host?.getTheme) {
        return ctx.host.getTheme();
      }
      return {
        mode: fallbackTheme,
        resolved: fallbackTheme === "night" ? "night" : "day",
      };
    },

    "theme:set": async (mode: ThemeMode): Promise<ThemeState> => {
      if (ctx.host?.setTheme) {
        return ctx.host.setTheme(mode);
      }
      fallbackTheme = mode;
      return {
        mode,
        resolved: mode === "night" ? "night" : "day",
      };
    },

    "workspaces:list": async (): Promise<WorkspacesState> => {
      if (ctx.host?.listWorkspaces) {
        return ctx.host.listWorkspaces();
      }
      return {
        workspaces: [],
        activeId: null,
        currentPath: ctx.getStore()?.getRoot() ?? null,
      };
    },

    "workspaces:switch": async (id: string): Promise<WorkspacesState> => {
      if (ctx.host?.switchWorkspace) {
        return ctx.host.switchWorkspace(id);
      }
      throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
    },

    "workspaces:addExisting": async (): Promise<WorkspaceMutationResult> => {
      if (ctx.host?.addExistingWorkspace) {
        return ctx.host.addExistingWorkspace();
      }
      return {
        changed: false,
        state: {
          workspaces: [],
          activeId: null,
          currentPath: ctx.getStore()?.getRoot() ?? null,
        },
      };
    },

    "workspaces:create": async (): Promise<WorkspaceMutationResult> => {
      if (ctx.host?.createWorkspace) {
        return ctx.host.createWorkspace();
      }
      return {
        changed: false,
        state: {
          workspaces: [],
          activeId: null,
          currentPath: ctx.getStore()?.getRoot() ?? null,
        },
      };
    },

    "workspaces:rename": async (id: string, name: string): Promise<WorkspacesState> => {
      if (ctx.host?.renameWorkspace) {
        return ctx.host.renameWorkspace(id, name);
      }
      throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
    },

    "workspaces:remove": async (id: string): Promise<WorkspacesState> => {
      if (ctx.host?.removeWorkspace) {
        return ctx.host.removeWorkspace(id);
      }
      throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
    },

    "workspaces:reveal": async (id: string): Promise<void> => {
      if (ctx.host?.revealWorkspace) {
        return ctx.host.revealWorkspace(id);
      }
      throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
    },

    "apiServer:get": async (): Promise<ApiServerInfo> => {
      if (ctx.host?.getApiServer) {
        return ctx.host.getApiServer();
      }
      return {
        enabled: false,
        mode: "read_only",
        port: 47831,
        running: false,
        bindAddress: "127.0.0.1",
        token: "",
      };
    },

    "apiServer:update": async (patch: ApiServerUpdatePatch): Promise<ApiServerInfo> => {
      if (ctx.host?.updateApiServer) {
        return ctx.host.updateApiServer(patch);
      }
      return {
        enabled: patch.enabled ?? false,
        mode: patch.mode ?? "read_only",
        port: patch.port ?? 47831,
        running: false,
        bindAddress: "127.0.0.1",
        token: "",
      };
    },

    "apiServer:regenerateToken": async (): Promise<ApiServerInfo> => {
      if (ctx.host?.regenerateApiServerToken) {
        return ctx.host.regenerateApiServerToken();
      }
      return {
        enabled: false,
        mode: "read_only",
        port: 47831,
        running: false,
        bindAddress: "127.0.0.1",
        token: "",
      };
    },

    "apiServer:skillMarkdown": async (options?: ApiServerSkillOptions): Promise<string> => {
      if (ctx.host?.getApiServerSkillMarkdown) {
        return ctx.host.getApiServerSkillMarkdown(options);
      }
      return generateApiSkillMarkdown({
        port: 47831,
        mode: "off",
        inlineToken: options?.inlineToken,
      });
    },
  };
}
