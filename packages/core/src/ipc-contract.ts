import { InTheLoopError, type InTheLoopErrorCode } from "./types.ts";
import type {
  DayLogGetResult,
} from "./daylog.ts";
import type { ClockSnapshot, CurrentBlockInfo } from "./dayplan.ts";
import type { FocusSnapshot } from "./focus.ts";
import type {
  BreadcrumbsResult,
  InitiativeSummary,
  MyDayFilter,
  MyDayView,
  WallFilter,
  WallItem,
} from "./query.ts";
import type { QuickAddChoicesInput, QuickAddParseResult } from "./quickadd.ts";
import type { ShutdownStateResult, ShutdownStepPatch } from "./shutdown.ts";
import type {
  BlockedIntent,
  Config,
  DayState,
  FocusPhase,
  Frequency,
  Initiative,
  MarkdownDoc,
  Person,
  Priority,
  Project,
  ProjectColor,
  RepeatRule,
  Schedule,
  Subtask,
  Task,
  TaskExternalRef,
  TaskLink,
  TaskSource,
  TaskStatus,
  TimeBlock,
  Weekday,
  WithEtag,
} from "./types.ts";
import type { Problem } from "./validate.ts";
export interface TaskListFilter {
  status?: TaskStatus;
  triage?: boolean;
  project?: string;
  initiative?: string;
  person?: string;
  waitingOn?: string;
  priority?: Priority;
  risk?: boolean;
  blocked?: boolean;
  overdue?: boolean;
  dueAfter?: string;
  dueBefore?: string;
  externalKey?: string;
  externalProvider?: string;
  includeDone?: boolean;
  includeArchived?: boolean;
  search?: string;
}

export interface CreateTaskInput {
  title: string;
  status?: TaskStatus;
  priority?: Priority;
  risk?: boolean;
  blocked?: boolean;
  rank?: string;
  people?: string[];
  subtasks?: Subtask[];
  due?: string;
  dependsOn?: string[];
  external?: TaskExternalRef;
  links?: TaskLink[];
  project?: string;
  initiative?: string;
  waitingOn?: string;
  source?: TaskSource;
}

export interface UpdateTaskPatch {
  title?: string;
  status?: TaskStatus;
  priority?: Priority;
  risk?: boolean;
  blocked?: boolean;
  archived?: boolean;
  rank?: string;
  people?: string[];
  subtasks?: Subtask[];
  due?: string;
  dependsOn?: string[];
  external?: TaskExternalRef;
  links?: TaskLink[];
  project?: string;
  initiative?: string;
  waitingOn?: string;
}

export interface MoveTaskInput {
  status: TaskStatus;
  beforeId?: string;
  afterId?: string;
}

export type QuickMoveAction = "start" | "wait" | "next_day" | "later";

export interface CreatePersonInput {
  slug: string;
  name: string;
  role?: string;
  notes?: string;
  color?: ProjectColor;
  archived?: boolean;
}

export interface UpdatePersonPatch {
  name?: string;
  role?: string;
  notes?: string;
  color?: ProjectColor;
  archived?: boolean;
}

export interface CreateInitiativeInput {
  slug: string;
  name: string;
  active?: boolean;
  description?: string;
  color?: ProjectColor;
  due?: string;
  archived?: boolean;
}

export interface UpdateInitiativePatch {
  name?: string;
  active?: boolean;
  description?: string;
  color?: ProjectColor;
  due?: string;
  archived?: boolean;
}

export interface CreateProjectInput {
  slug: string;
  name: string;
  color?: ProjectColor;
  archived?: boolean;
}

export interface UpdateProjectPatch {
  name?: string;
  color?: ProjectColor;
  archived?: boolean;
}

export interface UpdateConfigPatch {
  timezone?: string;
  displayName?: string;
}

export interface CreateRuleTaskInput {
  title: string;
  priority?: Priority;
  risk?: boolean;
  people?: string[];
  project?: string;
  initiative?: string;
}

export interface CreateRuleInput {
  task: CreateRuleTaskInput;
  frequency: Frequency;
  interval: number;
  weekdays?: Weekday[];
  dayOfMonth?: number;
  startDate: string;
  endDate?: string;
  paused?: boolean;
}

export interface UpdateRuleTaskPatch {
  title?: string;
  priority?: Priority;
  risk?: boolean;
  people?: string[];
  project?: string;
  initiative?: string;
}

export interface UpdateRulePatch {
  task?: UpdateRuleTaskPatch;
  frequency?: Frequency;
  interval?: number;
  weekdays?: Weekday[];
  dayOfMonth?: number;
  startDate?: string;
  endDate?: string;
  paused?: boolean;
}

export interface RuleNextInfo {
  id: string;
  description: string;
  nextDate: string | null;
}

export interface ScheduleRunResult {
  today: string;
  created: string[];
  marked: string[];
}

export interface DeleteImpact {
  tasks: number;
  rules: number;
}

export type FolderFileStatus = "ok" | "missing" | "invalid";

export interface FolderInspectionFile {
  path: string;
  status: FolderFileStatus;
  message?: string;
}

/** Result of looking inside a folder the user picked, before it is opened. */
export interface FolderInspection {
  path: string;
  /** empty: nothing in it; incomplete: config.json or schedule.json missing; invalid: one of them is damaged; ready: both are fine. */
  state: "empty" | "incomplete" | "invalid" | "ready";
  files: FolderInspectionFile[];
  /** Number of valid items found per kind (people, initiatives, projects, tasks, rules). */
  counts: Record<string, number>;
  filesChecked: number;
  errors: number;
  warnings: number;
  problems: Problem[];
}

export type ChooseFolderResult = {
  changed: boolean;
  path?: string;
  /** Set when the picked folder was not opened because it needs setup or repair first. */
  inspection?: FolderInspection;
};

export interface MetaInfo {
  config?: Config;
  configEtag?: string;
  dataPath: string;
  today: string;
  problemCount: number;
  blockedCount: number;
  readOnly: boolean;
}

export interface SerializedError {
  name: string;
  code: InTheLoopErrorCode;
  message: string;
  path?: string;
  current?: unknown;
}

export interface CoreChangedEvent {
  kind: string;
  idOrDate?: string;
  path: string;
  removed: boolean;
}

export interface CoreProblemsEvent {
  problems: Problem[];
  blockedIntents: BlockedIntent[];
}

export interface CoreScheduledEvent {
  today: string;
  created: string[];
  marked: string[];
}

export type CoreClockEvent = ClockSnapshot;

export interface CoreBlockChangedEvent {
  block: CurrentBlockInfo | null;
  previousBlock?: CurrentBlockInfo | null;
  today: string;
  time: string;
}

export interface CoreNoticeEvent {
  message: string;
  level?: "info" | "warning" | "error";
}

export interface CoreAboutEvent {
  appVersion: string;
  schemaVersion: number;
  electronVersion?: string;
  platform?: string;
}

export interface SettingsGetResult {
  schedule: WithEtag<Schedule>;
  isDefault: boolean;
}

export interface TestNotificationResult {
  sent: boolean;
  fallback?: string;
}

export type ThemeMode = "day" | "night" | "auto";
export type ResolvedTheme = "day" | "night";

export interface ThemeState {
  mode: ThemeMode;
  resolved: ResolvedTheme;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  path: string;
  exists: boolean;
  isActive: boolean;
}

export interface WorkspacesState {
  workspaces: WorkspaceSummary[];
  activeId: string | null;
  currentPath: string | null;
}

export interface WorkspaceMutationResult {
  changed: boolean;
  state: WorkspacesState;
  inspection?: FolderInspection;
}

export type ApiServerAccessMode = "read_only" | "read_write";

export interface ApiServerInfo {
  enabled: boolean;
  mode: ApiServerAccessMode;
  port: number;
  running: boolean;
  bindAddress: string;
  token: string;
  error?: string;
}

export interface ApiServerUpdatePatch {
  enabled?: boolean;
  mode?: ApiServerAccessMode;
  port?: number;
}

export interface ApiServerSkillOptions {
  inlineToken?: boolean;
}

export interface ChannelMap {
  "meta:get": {
    args: [];
    result: MetaInfo;
  };
  "meta:updateConfig": {
    args: [patch: UpdateConfigPatch, etag: string];
    result: WithEtag<Config>;
  };
  "meta:problems": {
    args: [];
    result: { problems: Problem[]; blockedIntents: BlockedIntent[] };
  };
  "meta:fixFormat": {
    args: [path: string];
    result: void;
  };
  "meta:assignProject": {
    args: [path: string, project: string];
    result: void;
  };
  "meta:chooseDataFolder": {
    args: [];
    result: ChooseFolderResult;
  };
  "meta:createDataFolder": {
    args: [];
    result: { changed: boolean; path?: string };
  };
  "meta:repairDataFolder": {
    args: [];
    result: { changed: boolean; path?: string; created: string[] };
  };
  "meta:reveal": {
    args: [];
    result: void;
  };
  "meta:validate": {
    args: [];
    result: { filesChecked: number; errors: number; warnings: number; problems: Problem[] };
  };
  "meta:retryIntent": {
    args: [id: string];
    result: void;
  };
  "meta:discardIntent": {
    args: [id: string];
    result: void;
  };
  "meta:copyText": {
    args: [text: string];
    result: void;
  };
  "meta:quit": {
    args: [];
    result: void;
  };
  "meta:answerClose": {
    args: [close: boolean];
    result: void;
  };
  "tasks:list": {
    args: [filter?: TaskListFilter];
    result: WithEtag<Task>[];
  };
  "tasks:get": {
    args: [id: string];
    result: WithEtag<Task>;
  };
  "tasks:create": {
    args: [input: CreateTaskInput];
    result: WithEtag<Task>;
  };
  "tasks:update": {
    args: [id: string, patch: UpdateTaskPatch, etag: string];
    result: WithEtag<Task>;
  };
  "tasks:remove": {
    args: [id: string, etag: string];
    result: void;
  };
  "tasks:complete": {
    args: [id: string];
    result: WithEtag<Task>;
  };
  "tasks:reopen": {
    args: [id: string, status?: TaskStatus];
    result: WithEtag<Task>;
  };
  "tasks:move": {
    args: [id: string, input: MoveTaskInput];
    result: WithEtag<Task>;
  };
  "tasks:quickMove": {
    args: [id: string, action: QuickMoveAction, person?: string];
    result: WithEtag<Task>;
  };
  "tasks:note:get": {
    args: [id: string];
    result: MarkdownDoc;
  };
  "tasks:note:save": {
    args: [id: string, text: string, etag?: string];
    result: MarkdownDoc;
  };
  "people:list": {
    args: [];
    result: WithEtag<Person>[];
  };
  "people:create": {
    args: [input: CreatePersonInput];
    result: WithEtag<Person>;
  };
  "people:update": {
    args: [slug: string, patch: UpdatePersonPatch, etag: string];
    result: WithEtag<Person>;
  };
  "people:deleteImpact": {
    args: [slug: string];
    result: DeleteImpact;
  };
  "people:delete": {
    args: [slug: string];
    result: void;
  };
  "initiatives:list": {
    args: [];
    result: WithEtag<Initiative>[];
  };
  "initiatives:create": {
    args: [input: CreateInitiativeInput];
    result: WithEtag<Initiative>;
  };
  "initiatives:update": {
    args: [slug: string, patch: UpdateInitiativePatch, etag: string];
    result: WithEtag<Initiative>;
  };
  "projects:list": {
    args: [];
    result: WithEtag<Project>[];
  };
  "projects:create": {
    args: [input: CreateProjectInput];
    result: WithEtag<Project>;
  };
  "projects:update": {
    args: [slug: string, patch: UpdateProjectPatch, etag: string];
    result: WithEtag<Project>;
  };
  "projects:deleteImpact": {
    args: [slug: string];
    result: DeleteImpact;
  };
  "projects:delete": {
    args: [slug: string];
    result: void;
  };
  "quickAdd:parse": {
    args: [text: string, choices?: QuickAddChoicesInput];
    result: QuickAddParseResult;
  };
  "quickAdd:commit": {
    args: [text: string, choices?: QuickAddChoicesInput];
    result: WithEtag<Task>;
  };
  "views:myDay": {
    args: [filter?: MyDayFilter];
    result: MyDayView;
  };
  "views:wall": {
    args: [filter?: WallFilter];
    result: WallItem[];
  };
  "views:initiativeSummary": {
    args: [slug: string];
    result: InitiativeSummary;
  };
  "views:breadcrumbs": {
    args: [date?: string];
    result: BreadcrumbsResult | null;
  };
  "day:clock": {
    args: [];
    result: ClockSnapshot;
  };
  "day:get": {
    args: [date: string];
    result: WithEtag<DayState> | null;
  };
  "settings:get": {
    args: [];
    result: SettingsGetResult;
  };
  "settings:save": {
    args: [schedule: Schedule, etag?: string];
    result: WithEtag<Schedule>;
  };
  "settings:testNotification": {
    args: [];
    result: TestNotificationResult;
  };
  "focus:state": {
    args: [];
    result: FocusSnapshot;
  };
  "focus:start": {
    args: [];
    result: FocusSnapshot;
  };
  "focus:pause": {
    args: [];
    result: FocusSnapshot;
  };
  "focus:resume": {
    args: [];
    result: FocusSnapshot;
  };
  "focus:reset": {
    args: [];
    result: FocusSnapshot;
  };
  "focus:skip": {
    args: [];
    result: FocusSnapshot;
  };
  "rules:list": {
    args: [];
    result: WithEtag<RepeatRule>[];
  };
  "rules:create": {
    args: [input: CreateRuleInput];
    result: WithEtag<RepeatRule>;
  };
  "rules:update": {
    args: [id: string, patch: UpdateRulePatch, etag: string];
    result: WithEtag<RepeatRule>;
  };
  "rules:next": {
    args: [];
    result: RuleNextInfo[];
  };
  "schedule:run": {
    args: [];
    result: ScheduleRunResult;
  };
  "dayLog:list": {
    args: [from?: string, to?: string];
    result: string[];
  };
  "dayLog:get": {
    args: [date: string];
    result: DayLogGetResult;
  };
  "dayLog:save": {
    args: [date: string, text: string, etag?: string];
    result: MarkdownDoc;
  };
  "shutdown:state": {
    args: [date?: string];
    result: ShutdownStateResult;
  };
  "shutdown:saveStep": {
    args: [step: 1 | 2 | 3, patch?: ShutdownStepPatch];
    result: ShutdownStateResult;
  };
  "shutdown:complete": {
    args: [];
    result: ShutdownStateResult;
  };
  "shutdown:reopen": {
    args: [];
    result: ShutdownStateResult;
  };
  "theme:get": {
    args: [];
    result: ThemeState;
  };
  "theme:set": {
    args: [mode: ThemeMode];
    result: ThemeState;
  };
  "workspaces:list": {
    args: [];
    result: WorkspacesState;
  };
  "workspaces:switch": {
    args: [id: string];
    result: WorkspacesState;
  };
  "workspaces:addExisting": {
    args: [];
    result: WorkspaceMutationResult;
  };
  "workspaces:create": {
    args: [];
    result: WorkspaceMutationResult;
  };
  "workspaces:rename": {
    args: [id: string, name: string];
    result: WorkspacesState;
  };
  "workspaces:remove": {
    args: [id: string];
    result: WorkspacesState;
  };
  "workspaces:reveal": {
    args: [id: string];
    result: void;
  };
  "apiServer:get": {
    args: [];
    result: ApiServerInfo;
  };
  "apiServer:update": {
    args: [patch: ApiServerUpdatePatch];
    result: ApiServerInfo;
  };
  "apiServer:regenerateToken": {
    args: [];
    result: ApiServerInfo;
  };
  "apiServer:skillMarkdown": {
    args: [options?: ApiServerSkillOptions];
    result: string;
  };
}

export interface EventMap {
  changed: CoreChangedEvent;
  problems: CoreProblemsEvent;
  scheduled: CoreScheduledEvent;
  dataFolderChanged: { path: string | null };
  clock: CoreClockEvent;
  dayChanged: { today: string; previousDay?: string };
  blockChanged: CoreBlockChangedEvent;
  focus: {
    phase: FocusPhase | "idle";
    completed: number;
    endsAt?: string;
    pausedRemainingSeconds?: number;
  };
  shutdownDue: { date: string; late?: boolean };
  notice: CoreNoticeEvent;
  about: CoreAboutEvent;
  theme: ThemeState;
  workspaces: WorkspacesState;
  /** The window's close button was pressed: show the close question in the app. */
  closeRequested: Record<string, never>;
}

export const CHANNEL_NAMES = [
  "meta:get",
  "meta:updateConfig",
  "meta:problems",
  "meta:fixFormat",
  "meta:assignProject",
  "meta:chooseDataFolder",
  "meta:createDataFolder",
  "meta:repairDataFolder",
  "meta:reveal",
  "meta:validate",
  "meta:retryIntent",
  "meta:discardIntent",
  "meta:copyText",
  "meta:quit",
  "meta:answerClose",
  "tasks:list",
  "tasks:get",
  "tasks:create",
  "tasks:update",
  "tasks:remove",
  "tasks:complete",
  "tasks:reopen",
  "tasks:move",
  "tasks:quickMove",
  "tasks:note:get",
  "tasks:note:save",
  "people:list",
  "people:create",
  "people:update",
  "people:deleteImpact",
  "people:delete",
  "initiatives:list",
  "initiatives:create",
  "initiatives:update",
  "projects:list",
  "projects:create",
  "projects:update",
  "projects:deleteImpact",
  "projects:delete",
  "quickAdd:parse",
  "quickAdd:commit",
  "views:myDay",
  "views:wall",
  "views:initiativeSummary",
  "views:breadcrumbs",
  "day:clock",
  "day:get",
  "settings:get",
  "settings:save",
  "settings:testNotification",
  "focus:state",
  "focus:start",
  "focus:pause",
  "focus:resume",
  "focus:reset",
  "focus:skip",
  "rules:list",
  "rules:create",
  "rules:update",
  "rules:next",
  "schedule:run",
  "dayLog:list",
  "dayLog:get",
  "dayLog:save",
  "shutdown:state",
  "shutdown:saveStep",
  "shutdown:complete",
  "shutdown:reopen",
  "theme:get",
  "theme:set",
  "workspaces:list",
  "workspaces:switch",
  "workspaces:addExisting",
  "workspaces:create",
  "workspaces:rename",
  "workspaces:remove",
  "workspaces:reveal",
  "apiServer:get",
  "apiServer:update",
  "apiServer:regenerateToken",
  "apiServer:skillMarkdown",
] as const satisfies readonly (keyof ChannelMap)[];

export const EVENT_NAMES = [
  "changed",
  "problems",
  "scheduled",
  "dataFolderChanged",
  "clock",
  "dayChanged",
  "blockChanged",
  "focus",
  "shutdownDue",
  "notice",
  "about",
  "theme",
  "workspaces",
  "closeRequested",
] as const satisfies readonly (keyof EventMap)[];

export interface InTheLoopApi {
  meta: {
    get: () => Promise<MetaInfo>;
    updateConfig: (patch: UpdateConfigPatch, etag: string) => Promise<WithEtag<Config>>;
    problems: () => Promise<{ problems: Problem[]; blockedIntents: BlockedIntent[] }>;
    fixFormat: (path: string) => Promise<void>;
    assignProject: (path: string, project: string) => Promise<void>;
    chooseDataFolder: () => Promise<ChooseFolderResult>;
    createDataFolder: () => Promise<{ changed: boolean; path?: string }>;
    repairDataFolder: () => Promise<{ changed: boolean; path?: string; created: string[] }>;
    reveal: () => Promise<void>;
    validate: () => Promise<{ filesChecked: number; errors: number; warnings: number; problems: Problem[] }>;
    retryIntent: (id: string) => Promise<void>;
    discardIntent: (id: string) => Promise<void>;
    copyText: (text: string) => Promise<void>;
    quit: () => Promise<void>;
    answerClose: (close: boolean) => Promise<void>;
  };
  tasks: {
    list: (filter?: TaskListFilter) => Promise<WithEtag<Task>[]>;
    get: (id: string) => Promise<WithEtag<Task>>;
    create: (input: CreateTaskInput) => Promise<WithEtag<Task>>;
    update: (id: string, patch: UpdateTaskPatch, etag: string) => Promise<WithEtag<Task>>;
    remove: (id: string, etag: string) => Promise<void>;
    complete: (id: string) => Promise<WithEtag<Task>>;
    reopen: (id: string, status?: TaskStatus) => Promise<WithEtag<Task>>;
    move: (id: string, input: MoveTaskInput) => Promise<WithEtag<Task>>;
    quickMove: (id: string, action: QuickMoveAction, person?: string) => Promise<WithEtag<Task>>;
    note: {
      get: (id: string) => Promise<MarkdownDoc>;
      save: (id: string, text: string, etag?: string) => Promise<MarkdownDoc>;
    };
  };
  people: {
    list: () => Promise<WithEtag<Person>[]>;
    create: (input: CreatePersonInput) => Promise<WithEtag<Person>>;
    update: (slug: string, patch: UpdatePersonPatch, etag: string) => Promise<WithEtag<Person>>;
    deleteImpact: (slug: string) => Promise<DeleteImpact>;
    delete: (slug: string) => Promise<void>;
  };
  initiatives: {
    list: () => Promise<WithEtag<Initiative>[]>;
    create: (input: CreateInitiativeInput) => Promise<WithEtag<Initiative>>;
    update: (slug: string, patch: UpdateInitiativePatch, etag: string) => Promise<WithEtag<Initiative>>;
  };
  projects: {
    list: () => Promise<WithEtag<Project>[]>;
    create: (input: CreateProjectInput) => Promise<WithEtag<Project>>;
    update: (slug: string, patch: UpdateProjectPatch, etag: string) => Promise<WithEtag<Project>>;
    deleteImpact: (slug: string) => Promise<DeleteImpact>;
    delete: (slug: string) => Promise<void>;
  };
  quickAdd: {
    parse: (text: string, choices?: QuickAddChoicesInput) => Promise<QuickAddParseResult>;
    commit: (text: string, choices?: QuickAddChoicesInput) => Promise<WithEtag<Task>>;
  };
  views: {
    myDay: (filter?: MyDayFilter) => Promise<MyDayView>;
    wall: (filter?: WallFilter) => Promise<WallItem[]>;
    initiativeSummary: (slug: string) => Promise<InitiativeSummary>;
    breadcrumbs: (date?: string) => Promise<BreadcrumbsResult | null>;
  };
  day: {
    get: (date: string) => Promise<WithEtag<DayState> | null>;
    clock: () => Promise<ClockSnapshot>;
  };
  settings: {
    get: () => Promise<SettingsGetResult>;
    save: (schedule: Schedule, etag?: string) => Promise<WithEtag<Schedule>>;
    testNotification: () => Promise<TestNotificationResult>;
  };
  focus: {
    state: () => Promise<FocusSnapshot>;
    start: () => Promise<FocusSnapshot>;
    pause: () => Promise<FocusSnapshot>;
    resume: () => Promise<FocusSnapshot>;
    reset: () => Promise<FocusSnapshot>;
    skip: () => Promise<FocusSnapshot>;
  };
  rules: {
    list: () => Promise<WithEtag<RepeatRule>[]>;
    create: (input: CreateRuleInput) => Promise<WithEtag<RepeatRule>>;
    update: (id: string, patch: UpdateRulePatch, etag: string) => Promise<WithEtag<RepeatRule>>;
    next: () => Promise<RuleNextInfo[]>;
  };
  schedule: {
    run: () => Promise<ScheduleRunResult>;
  };
  dayLog: {
    list: (from?: string, to?: string) => Promise<string[]>;
    get: (date: string) => Promise<DayLogGetResult>;
    save: (date: string, text: string, etag?: string) => Promise<MarkdownDoc>;
  };
  shutdown: {
    state: (date?: string) => Promise<ShutdownStateResult>;
    saveStep: (step: 1 | 2 | 3, patch?: ShutdownStepPatch) => Promise<ShutdownStateResult>;
    complete: () => Promise<ShutdownStateResult>;
    reopen: () => Promise<ShutdownStateResult>;
  };
  theme: {
    get: () => Promise<ThemeState>;
    set: (mode: ThemeMode) => Promise<ThemeState>;
  };
  workspaces: {
    list: () => Promise<WorkspacesState>;
    switch: (id: string) => Promise<WorkspacesState>;
    addExisting: () => Promise<WorkspaceMutationResult>;
    create: () => Promise<WorkspaceMutationResult>;
    rename: (id: string, name: string) => Promise<WorkspacesState>;
    remove: (id: string) => Promise<WorkspacesState>;
    reveal: (id: string) => Promise<void>;
  };
  apiServer?: {
    get: () => Promise<ApiServerInfo>;
    update: (patch: ApiServerUpdatePatch) => Promise<ApiServerInfo>;
    regenerateToken: () => Promise<ApiServerInfo>;
    skillMarkdown: (options?: ApiServerSkillOptions) => Promise<string>;
  };
  events: {
    on<K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void): () => void;
  };
  test?: {
    setClock: (iso: string | null) => Promise<string>;
  };
}

const VALID_ERROR_CODES = new Set<InTheLoopErrorCode>([
  "invalid",
  "not_found",
  "conflict",
  "unparseable",
  "blocked",
  "readonly",
  "io",
]);

const TASK_STATUS_SET = new Set<string>(["todo", "in_progress", "done"]);
const QUICK_MOVE_SET = new Set<string>(["start", "wait", "next_day", "later"]);
const THEME_MODE_SET = new Set<string>(["day", "night", "auto"]);
const TASK_FILTER_KEYS = new Set<string>([
  "status",
  "triage",
  "project",
  "initiative",
  "person",
  "waitingOn",
  "priority",
  "risk",
  "blocked",
  "overdue",
  "dueAfter",
  "dueBefore",
  "externalKey",
  "externalProvider",
  "includeDone",
  "includeArchived",
  "search",
]);
const MY_DAY_FILTER_KEYS = new Set<string>(["risksOnly", "person", "date", "search"]);
const WALL_ITEM_TYPE_SET = new Set<string>(["task", "blocker", "archived"]);
const WALL_FILTER_KEYS = new Set<string>(["initiative", "person", "types", "search"]);
const QUICK_ADD_ACTIONS = new Set<string>(["person", "project", "initiative", "create_person", "keep"]);
const WEEKDAY_ORDER: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const FREQUENCY_SET = new Set<string>(["daily", "weekly", "monthly"]);
const WEEKDAY_SET = new Set<string>(WEEKDAY_ORDER);
const BLOCK_TYPE_SET = new Set<string>(["deep_work", "communication", "break", "shutdown", "custom"]);
const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const TASK_ID_RE = /^t-[a-z0-9]{6}$/;
const SHUTDOWN_PATCH_KEYS = new Set<string>(["checklist", "reviewed", "promptedAt"]);
const SHUTDOWN_CHECKLIST_KEYS = new Set<string>([
  "reviewRisks",
  "dayLog",
  "breadcrumbs",
]);

function parseTimeMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Validates schedule time blocks for live UI feedback without importing node-dependent modules.
 * Mirrors validate.ts rules: non-empty name <= 60 chars, valid HH:MM, end > start,
 * no overlaps, and at most one shutdown block.
 */
export function validateScheduleBlocks(blocks: TimeBlock[]): { index: number; message: string }[] {
  const errors: { index: number; message: string }[] = [];
  const seen: { s: number; e: number; name: string; start: string; end: string }[] = [];
  let shutdownCount = 0;

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!isPlainObject(b)) {
      errors.push({ index: i, message: "Block must be an object" });
      continue;
    }

    if (typeof b.name !== "string" || b.name.trim().length === 0) {
      errors.push({ index: i, message: "Name is required" });
    } else if (/[\r\n]/.test(b.name)) {
      errors.push({ index: i, message: "Name must be one line" });
    } else if ([...b.name].length > 60) {
      errors.push({ index: i, message: "Name must be at most 60 characters" });
    }

    if (typeof b.type !== "string" || !BLOCK_TYPE_SET.has(b.type)) {
      errors.push({ index: i, message: "Block type is invalid" });
    } else if (b.type === "shutdown") {
      shutdownCount++;
      if (shutdownCount > 1) {
        errors.push({ index: i, message: "Only one block may have type shutdown" });
      }
    }

    if (typeof b.notify !== "boolean") {
      errors.push({ index: i, message: "Notify must be true or false" });
    }

    const startOk = typeof b.start === "string" && HH_MM_RE.test(b.start);
    const endOk = typeof b.end === "string" && HH_MM_RE.test(b.end);
    if (!startOk) {
      errors.push({ index: i, message: "Start time must be HH:MM" });
    }
    if (!endOk) {
      errors.push({ index: i, message: "End time must be HH:MM" });
    }

    if (startOk && endOk) {
      const startStr = b.start as string;
      const endStr = b.end as string;
      const s = parseTimeMinutes(startStr);
      const e = parseTimeMinutes(endStr);
      if (e <= s) {
        errors.push({ index: i, message: "End time must be after start time" });
      } else {
        const displayName =
          typeof b.name === "string" && b.name.trim().length > 0
            ? b.name.trim()
            : `Block ${i + 1}`;
        for (const prev of seen) {
          if (s < prev.e && prev.s < e) {
            errors.push({
              index: i,
              message: `Overlaps "${prev.name}" (${prev.start}–${prev.end})`,
            });
          }
        }
        seen.push({ s, e, name: displayName, start: startStr, end: endStr });
      }
    }
  }

  return errors;
}
const DAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

function ordinal(n: number): string {
  const s =
    n % 100 >= 11 && n % 100 <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

function joinAnd(items: string[]): string {
  return items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Plain-language description of a repeat rule draft, matching `describeRule()` in schedule.ts. */
export function describeRuleDraft(draft: {
  frequency: Frequency;
  interval: number;
  weekdays?: readonly Weekday[];
  dayOfMonth?: number;
}): string {
  const n = draft.interval;
  if (draft.frequency === "daily") {
    return n === 1 ? "Every day" : `Every ${n} days`;
  }
  if (draft.frequency === "weekly") {
    const selected = draft.weekdays ?? [];
    const days = WEEKDAY_ORDER.filter((d) => selected.includes(d)).map((d) => DAY_NAMES[d]);
    return `${n === 1 ? "Every week" : `Every ${n} weeks`} on ${joinAnd(days)}`;
  }
  const day = draft.dayOfMonth ?? 1;
  const on =
    day >= 29 ? `the ${ordinal(day)} (or the month's last day)` : `the ${ordinal(day)}`;
  return `${n === 1 ? "Every month" : `Every ${n} months`} on ${on}`;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function assertArgRange(channel: string, args: unknown[], min: number, max = min): void {
  if (!Array.isArray(args) || args.length < min || args.length > max) {
    throw new InTheLoopError(
      "invalid",
      `${channel} expected ${min === max ? min : `${min}-${max}`} argument(s), got ${Array.isArray(args) ? args.length : "non-array"}`,
    );
  }
}

function assertNonEmptyString(val: unknown, label: string): asserts val is string {
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new InTheLoopError("invalid", `${label} must be a non-empty string`);
  }
}

function assertOptionalNotes(val: unknown): void {
  if (val !== undefined && typeof val !== "string") {
    throw new InTheLoopError("invalid", "notes must be a string");
  }
}

function assertPlainObj(val: unknown, label: string): asserts val is Record<string, unknown> {
  if (!isPlainObject(val)) {
    throw new InTheLoopError("invalid", `${label} must be an object`);
  }
}

function assertCleanRelPath(val: unknown): asserts val is string {
  assertNonEmptyString(val, "path");
  if (val.includes("\0")) {
    throw new InTheLoopError("invalid", "path must not contain null bytes", { path: val });
  }
  const normalized = val.replace(/\\/g, "/");
  if (
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized === ".intheloop" ||
    normalized.startsWith(".intheloop/") ||
    normalized === ".git" ||
    normalized.startsWith(".git/")
  ) {
    throw new InTheLoopError("invalid", `Disallowed path: ${val}`, { path: val });
  }
  const parts = normalized.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new InTheLoopError("invalid", `Invalid path segments: ${val}`, { path: val });
  }
}

function validateTaskFilter(filter: unknown): void {
  if (filter === undefined) return;
  assertPlainObj(filter, "filter");
  for (const key of Object.keys(filter)) {
    if (!TASK_FILTER_KEYS.has(key)) {
      throw new InTheLoopError("invalid", `Unknown filter key: ${key}`);
    }
  }
  if (filter.status !== undefined && (typeof filter.status !== "string" || !TASK_STATUS_SET.has(filter.status))) {
    throw new InTheLoopError("invalid", "filter.status must be a valid task status");
  }
  for (const k of [
    "project",
    "initiative",
    "person",
    "waitingOn",
    "priority",
    "dueAfter",
    "dueBefore",
    "externalKey",
    "externalProvider",
    "search",
  ] as const) {
    if (filter[k] !== undefined && typeof filter[k] !== "string") {
      throw new InTheLoopError("invalid", `filter.${k} must be a string`);
    }
  }
  for (const k of ["risk", "blocked", "overdue", "triage", "includeDone", "includeArchived"] as const) {
    if (filter[k] !== undefined && typeof filter[k] !== "boolean") {
      throw new InTheLoopError("invalid", `filter.${k} must be a boolean`);
    }
  }
}

function validateMyDayFilter(filter: unknown): void {
  if (filter === undefined) return;
  assertPlainObj(filter, "filter");
  for (const key of Object.keys(filter)) {
    if (!MY_DAY_FILTER_KEYS.has(key)) {
      throw new InTheLoopError("invalid", `Unknown MyDay filter key: ${key}`);
    }
  }
  if (filter.risksOnly !== undefined && typeof filter.risksOnly !== "boolean") {
    throw new InTheLoopError("invalid", "filter.risksOnly must be a boolean");
  }
  if (filter.person !== undefined && typeof filter.person !== "string") {
    throw new InTheLoopError("invalid", "filter.person must be a string");
  }
  if (filter.date !== undefined) {
    assertDateString(filter.date, "filter.date");
  }
  if (filter.search !== undefined && typeof filter.search !== "string") {
    throw new InTheLoopError("invalid", "filter.search must be a string");
  }
}

function validateWallFilter(filter: unknown): void {
  if (filter === undefined) return;
  assertPlainObj(filter, "filter");
  for (const key of Object.keys(filter)) {
    if (!WALL_FILTER_KEYS.has(key)) {
      throw new InTheLoopError("invalid", `Unknown wall filter key: ${key}`);
    }
  }
  for (const k of ["initiative", "person", "search"] as const) {
    if (filter[k] !== undefined && typeof filter[k] !== "string") {
      throw new InTheLoopError("invalid", `filter.${k} must be a string`);
    }
  }
  if (filter.types !== undefined) {
    if (
      !Array.isArray(filter.types) ||
      filter.types.some((t) => typeof t !== "string" || !WALL_ITEM_TYPE_SET.has(t))
    ) {
      throw new InTheLoopError("invalid", "filter.types must be an array of task, blocker, or archived");
    }
  }
}

function validateQuickAddChoices(choices: unknown): void {
  if (choices === undefined) return;
  assertPlainObj(choices, "choices");
  for (const [key, val] of Object.entries(choices)) {
    assertPlainObj(val, `choices[${key}]`);
    const action = val.action;
    if (typeof action !== "string" || !QUICK_ADD_ACTIONS.has(action)) {
      throw new InTheLoopError("invalid", `choices[${key}].action is invalid`);
    }
    if (action === "person" || action === "project" || action === "initiative") {
      assertNonEmptyString(val.slug, `choices[${key}].slug`);
    } else if (action === "create_person") {
      assertNonEmptyString(val.name, `choices[${key}].name`);
      if (val.role !== undefined && typeof val.role !== "string") {
        throw new InTheLoopError("invalid", `choices[${key}].role must be a string`);
      }
    }
  }
}

function assertDateString(val: unknown, label: string): asserts val is string {
  assertNonEmptyString(val, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    throw new InTheLoopError("invalid", `${label} must be YYYY-MM-DD`);
  }
}

function validateRuleFields(obj: Record<string, unknown>, label: string): void {
  if (
    obj.frequency !== undefined &&
    (typeof obj.frequency !== "string" || !FREQUENCY_SET.has(obj.frequency))
  ) {
    throw new InTheLoopError("invalid", `${label}.frequency must be daily, weekly, or monthly`);
  }
  if (
    obj.interval !== undefined &&
    (typeof obj.interval !== "number" || !Number.isInteger(obj.interval))
  ) {
    throw new InTheLoopError("invalid", `${label}.interval must be an integer`);
  }
  if (obj.weekdays !== undefined) {
    if (
      !Array.isArray(obj.weekdays) ||
      obj.weekdays.some((d) => typeof d !== "string" || !WEEKDAY_SET.has(d))
    ) {
      throw new InTheLoopError("invalid", `${label}.weekdays must be an array of weekday codes`);
    }
  }
  if (
    obj.dayOfMonth !== undefined &&
    (typeof obj.dayOfMonth !== "number" || !Number.isInteger(obj.dayOfMonth))
  ) {
    throw new InTheLoopError("invalid", `${label}.dayOfMonth must be an integer`);
  }
  if (obj.startDate !== undefined) {
    assertDateString(obj.startDate, `${label}.startDate`);
  }
  if (obj.endDate !== undefined) {
    assertDateString(obj.endDate, `${label}.endDate`);
  }
  if (obj.paused !== undefined && typeof obj.paused !== "boolean") {
    throw new InTheLoopError("invalid", `${label}.paused must be a boolean`);
  }
}

function validateScheduleArg(val: unknown): void {
  assertPlainObj(val, "schedule");
  if (!Array.isArray(val.blocks)) {
    throw new InTheLoopError("invalid", "schedule.blocks must be an array");
  }
  for (let i = 0; i < val.blocks.length; i++) {
    assertPlainObj(val.blocks[i], `schedule.blocks[${i}]`);
  }
  assertPlainObj(val.focusTimer, "schedule.focusTimer");
  assertPlainObj(val.notifications, "schedule.notifications");
  if (!Array.isArray(val.workdays)) {
    throw new InTheLoopError("invalid", "schedule.workdays must be an array");
  }
}

function validateShutdownStepPatch(patch: unknown): void {
  if (patch === undefined) return;
  assertPlainObj(patch, "patch");
  for (const key of Object.keys(patch)) {
    if (!SHUTDOWN_PATCH_KEYS.has(key)) {
      throw new InTheLoopError("invalid", `Unknown shutdown patch key: ${key}`);
    }
  }
  if (patch.checklist !== undefined) {
    assertPlainObj(patch.checklist, "patch.checklist");
    for (const [k, v] of Object.entries(patch.checklist)) {
      if (!SHUTDOWN_CHECKLIST_KEYS.has(k)) {
        throw new InTheLoopError("invalid", `Unknown shutdown checklist key: ${k}`);
      }
      if (v !== undefined && typeof v !== "boolean") {
        throw new InTheLoopError("invalid", `patch.checklist.${k} must be a boolean`);
      }
    }
  }
  const reviewed = patch.reviewed;
  if (reviewed !== undefined) {
    if (
      !Array.isArray(reviewed) ||
      reviewed.some((id) => typeof id !== "string" || !TASK_ID_RE.test(id))
    ) {
      throw new InTheLoopError("invalid", "patch.reviewed must be an array of task ids");
    }
  }
  if (patch.promptedAt !== undefined) {
    assertNonEmptyString(patch.promptedAt, "patch.promptedAt");
  }
}

function validateExternalArg(val: unknown, label: string, allowNull: boolean): void {
  if (val === undefined) return;
  if (allowNull && val === null) return;
  assertPlainObj(val, label);
  assertNonEmptyString(val.provider, `${label}.provider`);
  assertNonEmptyString(val.key, `${label}.key`);
  assertNonEmptyString(val.url, `${label}.url`);
}

function validateLinksArg(val: unknown, label: string): void {
  if (val === undefined) return;
  if (!Array.isArray(val)) {
    throw new InTheLoopError("invalid", `${label} must be an array of { url, label? }`);
  }
  for (let i = 0; i < val.length; i++) {
    const item = val[i];
    assertPlainObj(item, `${label}[${i}]`);
    assertNonEmptyString(item.url, `${label}[${i}].url`);
    if (item.label !== undefined && typeof item.label !== "string") {
      throw new InTheLoopError("invalid", `${label}[${i}].label must be a string`);
    }
  }
}

/**
 * Validates IPC channel arguments before invoking any service handler.
 * Throws InTheLoopError("invalid", ...) on invalid argument counts, types, or paths.
 */
export function validateChannelArgs(channel: keyof ChannelMap, args: unknown[]): void {
  if (!Array.isArray(args)) {
    throw new InTheLoopError("invalid", `IPC args for ${channel} must be an array`);
  }

  switch (channel) {
    case "meta:get":
    case "meta:problems":
    case "meta:chooseDataFolder":
    case "meta:createDataFolder":
    case "meta:repairDataFolder":
    case "meta:reveal":
    case "meta:validate":
    case "meta:quit":
    case "people:list":
    case "initiatives:list":
    case "projects:list":
    case "day:clock":
    case "settings:get":
    case "settings:testNotification":
    case "focus:state":
    case "focus:start":
    case "focus:pause":
    case "focus:resume":
    case "focus:reset":
    case "focus:skip":
    case "shutdown:complete":
    case "shutdown:reopen":
    case "theme:get":
    case "workspaces:list":
    case "workspaces:addExisting":
    case "workspaces:create":
    case "apiServer:get":
    case "apiServer:regenerateToken":
      assertArgRange(channel, args, 0);
      return;

    case "apiServer:update": {
      assertArgRange(channel, args, 1);
      assertPlainObj(args[0], "patch");
      const patch = args[0];
      for (const k of Object.keys(patch)) {
        if (k !== "enabled" && k !== "mode" && k !== "port") {
          throw new InTheLoopError("invalid", `Unknown patch key: ${k}`);
        }
      }
      if ("enabled" in patch && patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
        throw new InTheLoopError("invalid", "enabled must be a boolean");
      }
      if (
        "mode" in patch &&
        patch.mode !== undefined &&
        patch.mode !== "read_only" &&
        patch.mode !== "read_write"
      ) {
        throw new InTheLoopError("invalid", "mode must be read_only or read_write");
      }
      if (
        "port" in patch &&
        patch.port !== undefined &&
        (typeof patch.port !== "number" ||
          !Number.isInteger(patch.port) ||
          patch.port < 1024 ||
          patch.port > 65535)
      ) {
        throw new InTheLoopError("invalid", "port must be an integer between 1024 and 65535");
      }
      return;
    }

    case "apiServer:skillMarkdown": {
      assertArgRange(channel, args, 0, 1);
      if (args[0] !== undefined) {
        assertPlainObj(args[0], "options");
        const opts = args[0];
        for (const k of Object.keys(opts)) {
          if (k !== "inlineToken") {
            throw new InTheLoopError("invalid", `Unknown options key: ${k}`);
          }
        }
        if (
          "inlineToken" in opts &&
          opts.inlineToken !== undefined &&
          typeof opts.inlineToken !== "boolean"
        ) {
          throw new InTheLoopError("invalid", "inlineToken must be a boolean");
        }
      }
      return;
    }

    case "workspaces:switch":
    case "workspaces:remove":
    case "workspaces:reveal":
      assertArgRange(channel, args, 1);
      assertNonEmptyString(args[0], "id");
      return;

    case "workspaces:rename":
      assertArgRange(channel, args, 2);
      assertNonEmptyString(args[0], "id");
      assertNonEmptyString(args[1], "name");
      if (/[\r\n]/.test(args[1]) || [...args[1].trim()].length > 80) {
        throw new InTheLoopError(
          "invalid",
          "workspace name must be a single line of at most 80 characters",
        );
      }
      return;

    case "theme:set":
      assertArgRange(channel, args, 1);
      if (typeof args[0] !== "string" || !THEME_MODE_SET.has(args[0])) {
        throw new InTheLoopError("invalid", "theme must be day, night, or auto");
      }
      return;

    case "day:get":
      assertArgRange(channel, args, 1);
      assertDateString(args[0], "date");
      return;

    case "settings:save":
      assertArgRange(channel, args, 1, 2);
      validateScheduleArg(args[0]);
      if (args[1] !== undefined) {
        assertNonEmptyString(args[1], "etag");
      }
      return;

    case "meta:updateConfig":
      assertArgRange(channel, args, 2);
      assertPlainObj(args[0], "patch");
      assertNonEmptyString(args[1], "etag");
      return;

    case "meta:fixFormat":
      assertArgRange(channel, args, 1);
      assertCleanRelPath(args[0]);
      return;

    case "meta:assignProject":
      assertArgRange(channel, args, 2);
      assertCleanRelPath(args[0]);
      assertNonEmptyString(args[1], "project");
      return;

    case "meta:retryIntent":
    case "meta:discardIntent":
    case "tasks:get":
    case "tasks:complete":
    case "tasks:note:get":
      assertArgRange(channel, args, 1);
      assertNonEmptyString(args[0], "id");
      return;

    case "tasks:list":
      assertArgRange(channel, args, 0, 1);
      validateTaskFilter(args[0]);
      return;

    case "tasks:create":
      assertArgRange(channel, args, 1);
      assertPlainObj(args[0], "input");
      assertNonEmptyString(args[0].title, "title");
      if (args[0].dependsOn !== undefined) {
        if (
          !Array.isArray(args[0].dependsOn) ||
          args[0].dependsOn.some((dep) => typeof dep !== "string" || !TASK_ID_RE.test(dep))
        ) {
          throw new InTheLoopError("invalid", "input.dependsOn must be an array of task ids");
        }
      }
      validateExternalArg(args[0].external, "input.external", false);
      validateLinksArg(args[0].links, "input.links");
      return;

    case "tasks:update":
      assertArgRange(channel, args, 3);
      assertNonEmptyString(args[0], "id");
      assertPlainObj(args[1], "patch");
      if (args[1].dependsOn !== undefined) {
        if (
          !Array.isArray(args[1].dependsOn) ||
          args[1].dependsOn.some((dep) => typeof dep !== "string" || !TASK_ID_RE.test(dep))
        ) {
          throw new InTheLoopError("invalid", "patch.dependsOn must be an array of task ids");
        }
      }
      validateExternalArg(args[1].external, "patch.external", true);
      validateLinksArg(args[1].links, "patch.links");
      assertNonEmptyString(args[2], "etag");
      return;

    case "tasks:remove":
      assertArgRange(channel, args, 2);
      assertNonEmptyString(args[0], "id");
      assertNonEmptyString(args[1], "etag");
      return;

    case "tasks:reopen":
      assertArgRange(channel, args, 1, 2);
      assertNonEmptyString(args[0], "id");
      if (args[1] !== undefined) {
        if (typeof args[1] !== "string" || !TASK_STATUS_SET.has(args[1]) || args[1] === "done") {
          throw new InTheLoopError("invalid", "reopen status must be todo or in_progress");
        }
      }
      return;

    case "tasks:move":
      assertArgRange(channel, args, 2);
      assertNonEmptyString(args[0], "id");
      assertPlainObj(args[1], "input");
      if (typeof args[1].status !== "string" || !TASK_STATUS_SET.has(args[1].status)) {
        throw new InTheLoopError("invalid", "move input.status must be a valid task status");
      }
      if (args[1].beforeId !== undefined) assertNonEmptyString(args[1].beforeId, "beforeId");
      if (args[1].afterId !== undefined) assertNonEmptyString(args[1].afterId, "afterId");
      return;

    case "tasks:quickMove":
      assertArgRange(channel, args, 2, 3);
      assertNonEmptyString(args[0], "id");
      if (typeof args[1] !== "string" || !QUICK_MOVE_SET.has(args[1])) {
        throw new InTheLoopError("invalid", "action must be start, wait, next_day, or later");
      }
      if (args[1] === "wait") {
        assertNonEmptyString(args[2], "person");
      } else if (args[2] !== undefined) {
        assertNonEmptyString(args[2], "person");
      }
      return;

    case "tasks:note:save":
      assertArgRange(channel, args, 2, 3);
      assertNonEmptyString(args[0], "id");
      if (typeof args[1] !== "string") {
        throw new InTheLoopError("invalid", "text must be a string");
      }
      if (args[2] !== undefined) {
        assertNonEmptyString(args[2], "etag");
      }
      return;

    case "people:create":
    case "initiatives:create":
    case "projects:create":
      assertArgRange(channel, args, 1);
      assertPlainObj(args[0], "input");
      assertNonEmptyString(args[0].slug, "slug");
      assertNonEmptyString(args[0].name, "name");
      if (channel === "people:create") assertOptionalNotes(args[0].notes);
      return;

    case "people:update":
    case "initiatives:update":
    case "projects:update":
      assertArgRange(channel, args, 3);
      assertNonEmptyString(args[0], "slug");
      assertPlainObj(args[1], "patch");
      assertNonEmptyString(args[2], "etag");
      if (channel === "people:update") assertOptionalNotes(args[1].notes);
      return;

    case "people:deleteImpact":
    case "people:delete":
    case "projects:deleteImpact":
    case "projects:delete":
      assertArgRange(channel, args, 1);
      assertNonEmptyString(args[0], "slug");
      return;

    case "quickAdd:parse":
    case "quickAdd:commit":
      assertArgRange(channel, args, 1, 2);
      if (typeof args[0] !== "string") {
        throw new InTheLoopError("invalid", "text must be a string");
      }
      validateQuickAddChoices(args[1]);
      return;

    case "views:myDay":
      assertArgRange(channel, args, 0, 1);
      validateMyDayFilter(args[0]);
      return;

    case "views:wall":
      assertArgRange(channel, args, 0, 1);
      validateWallFilter(args[0]);
      return;

    case "views:initiativeSummary":
      assertArgRange(channel, args, 1);
      assertNonEmptyString(args[0], "slug");
      return;

    case "views:breadcrumbs":
      assertArgRange(channel, args, 0, 1);
      if (args[0] !== undefined) {
        assertDateString(args[0], "date");
      }
      return;

    case "meta:answerClose":
      assertArgRange(channel, args, 1);
      if (typeof args[0] !== "boolean") {
        throw new InTheLoopError("invalid", "close must be a boolean");
      }
      return;

    case "meta:copyText":
      assertArgRange(channel, args, 1);
      if (typeof args[0] !== "string") {
        throw new InTheLoopError("invalid", "text must be a string");
      }
      return;

    case "rules:list":
    case "rules:next":
    case "schedule:run":
      assertArgRange(channel, args, 0);
      return;

    case "rules:create":
      assertArgRange(channel, args, 1);
      assertPlainObj(args[0], "input");
      assertPlainObj(args[0].task, "input.task");
      assertNonEmptyString(args[0].task.title, "input.task.title");
      if (args[0].frequency === undefined) {
        throw new InTheLoopError("invalid", "input.frequency is required");
      }
      if (args[0].interval === undefined) {
        throw new InTheLoopError("invalid", "input.interval is required");
      }
      if (args[0].startDate === undefined) {
        throw new InTheLoopError("invalid", "input.startDate is required");
      }
      validateRuleFields(args[0], "input");
      return;

    case "rules:update":
      assertArgRange(channel, args, 3);
      assertNonEmptyString(args[0], "id");
      assertPlainObj(args[1], "patch");
      if (args[1].task !== undefined) {
        assertPlainObj(args[1].task, "patch.task");
      }
      validateRuleFields(args[1], "patch");
      assertNonEmptyString(args[2], "etag");
      return;

    case "dayLog:list":
      assertArgRange(channel, args, 0, 2);
      if (args[0] !== undefined) assertDateString(args[0], "from");
      if (args[1] !== undefined) assertDateString(args[1], "to");
      return;

    case "dayLog:get":
      assertArgRange(channel, args, 1);
      assertDateString(args[0], "date");
      return;

    case "dayLog:save":
      assertArgRange(channel, args, 2, 3);
      assertDateString(args[0], "date");
      if (typeof args[1] !== "string") {
        throw new InTheLoopError("invalid", "text must be a string");
      }
      if (args[2] !== undefined) {
        assertNonEmptyString(args[2], "etag");
      }
      return;

    case "shutdown:state":
      assertArgRange(channel, args, 0, 1);
      if (args[0] !== undefined) {
        assertDateString(args[0], "date");
      }
      return;

    case "shutdown:saveStep":
      assertArgRange(channel, args, 1, 2);
      if (
        typeof args[0] !== "number" ||
        !Number.isInteger(args[0]) ||
        args[0] < 1 ||
        args[0] > 3
      ) {
        throw new InTheLoopError("invalid", "step must be an integer 1-3");
      }
      validateShutdownStepPatch(args[1]);
      return;

    default:
      throw new InTheLoopError("invalid", `Unknown IPC channel: ${String(channel)}`);
  }
}

/** Converts an unknown thrown value into a plain IPC-serializable error object. */
export function serializeError(err: unknown): SerializedError {
  if (err instanceof InTheLoopError) {
    return {
      name: err.name,
      code: err.code,
      message: err.message,
      ...(err.path !== undefined ? { path: err.path } : {}),
      ...(err.current !== undefined ? { current: err.current } : {}),
    };
  }
  if (err instanceof Error) {
    return {
      name: err.name || "Error",
      code: "io",
      message: err.message,
    };
  }
  return {
    name: "Error",
    code: "io",
    message: String(err),
  };
}

/** Reconstructs an InTheLoopError (or Error) from a serialized IPC payload. */
export function deserializeError(payload: unknown): Error {
  if (payload instanceof InTheLoopError) return payload;
  if (isPlainObject(payload) && typeof payload.message === "string") {
    const rawCode = payload.code;
    const code: InTheLoopErrorCode =
      typeof rawCode === "string" && VALID_ERROR_CODES.has(rawCode as InTheLoopErrorCode)
        ? (rawCode as InTheLoopErrorCode)
        : "io";
    return new InTheLoopError(code, payload.message, {
      path: typeof payload.path === "string" ? payload.path : undefined,
      current: payload.current,
    });
  }
  if (payload instanceof Error) return payload;
  return new Error(String(payload));
}
