import type {
  BLOCK_TYPES,
  FOCUS_PHASES,
  FREQUENCIES,
  PRIORITIES,
  PROJECT_COLORS,
  TASK_STATUSES,
  WEEKDAYS,
} from "./common.ts";

export type InTheLoopErrorCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "unparseable"
  | "blocked"
  | "readonly"
  | "io";

/** Structured error thrown by InTheLoop store and core operations. */
export class InTheLoopError extends Error {
  readonly code: InTheLoopErrorCode;
  readonly path?: string;
  readonly current?: unknown;

  constructor(
    code: InTheLoopErrorCode,
    message: string,
    opts?: { path?: string; current?: unknown },
  ) {
    super(message);
    this.name = "InTheLoopError";
    this.code = code;
    this.path = opts?.path;
    this.current = opts?.current;
  }
}

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type NamedColor = (typeof PROJECT_COLORS)[number];
export type HexColor = `#${string}`;
export type ProjectColor = NamedColor | HexColor;
export type Frequency = (typeof FREQUENCIES)[number];
export type Weekday = (typeof WEEKDAYS)[number];
export type BlockType = (typeof BLOCK_TYPES)[number];
export type FocusPhase = (typeof FOCUS_PHASES)[number];

export interface Config {
  schemaVersion: number;
  timezone: string;
  displayName?: string;
  [extra: string]: unknown;
}

export interface TimeBlock {
  name: string;
  type: BlockType;
  start: string;
  end: string;
  notify: boolean;
  [extra: string]: unknown;
}

export interface FocusTimerConfig {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  longBreakAfter: number;
  [extra: string]: unknown;
}

export interface NotificationsConfig {
  enabled: boolean;
  sound: boolean;
  openShutdownRitual: boolean;
  [extra: string]: unknown;
}

export interface Schedule {
  blocks: TimeBlock[];
  focusTimer: FocusTimerConfig;
  notifications: NotificationsConfig;
  workdays: Weekday[];
  [extra: string]: unknown;
}

export interface Person {
  slug: string;
  name: string;
  role?: string;
  /** Free-form Markdown notes about the person (stored in the person's JSON file). */
  notes?: string;
  color?: ProjectColor;
  archived?: boolean;
  createdAt: string;
  [extra: string]: unknown;
}

export interface Initiative {
  slug: string;
  name: string;
  active: boolean;
  description?: string;
  color?: ProjectColor;
  due?: string;
  archived?: boolean;
  createdAt: string;
  [extra: string]: unknown;
}

export interface Project {
  slug: string;
  name: string;
  color?: ProjectColor;
  archived?: boolean;
  createdAt: string;
  [extra: string]: unknown;
}

export interface Subtask {
  title: string;
  done: boolean;
  [extra: string]: unknown;
}

export interface TaskSource {
  kind: "day_log";
  date: string;
  [extra: string]: unknown;
}

export interface TaskExternalRef {
  provider: string;
  key: string;
  url: string;
  [extra: string]: unknown;
}

export interface TaskLink {
  url: string;
  label?: string;
  [extra: string]: unknown;
}

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  risk: boolean;
  blocked?: boolean;
  archived?: boolean;
  rank: string;
  people: string[];
  subtasks: Subtask[];
  createdAt: string;
  due?: string;
  dependsOn?: string[];
  external?: TaskExternalRef;
  links?: TaskLink[];
  project?: string;
  initiative?: string;
  waitingOn?: string;
  completedAt?: string;
  recurringId?: string;
  source?: TaskSource;
  [extra: string]: unknown;
}

export interface RepeatRuleTaskTemplate {
  title: string;
  priority: Priority;
  risk: boolean;
  people: string[];
  project: string;
  initiative?: string;
  [extra: string]: unknown;
}

export interface RepeatRule {
  id: string;
  task: RepeatRuleTaskTemplate;
  frequency: Frequency;
  interval: number;
  weekdays?: Weekday[];
  dayOfMonth?: number;
  startDate: string;
  endDate?: string;
  paused: boolean;
  lastGeneratedFor?: string;
  createdAt: string;
  [extra: string]: unknown;
}

export interface FocusSession {
  phase: FocusPhase;
  startedAt: string;
  endsAt?: string;
  pausedRemainingSeconds?: number;
  [extra: string]: unknown;
}

export interface ShutdownChecklist {
  reviewRisks: boolean;
  dayLog: boolean;
  breadcrumbs: boolean;
  [extra: string]: unknown;
}

export interface ShutdownState {
  checklist: ShutdownChecklist;
  step?: number;
  promptedAt?: string;
  completedAt?: string;
  reviewed?: string[];
  [extra: string]: unknown;
}

export interface DayState {
  date: string;
  focus: {
    completed: number;
    session?: FocusSession;
    [extra: string]: unknown;
  };
  shutdown: ShutdownState;
  updatedAt: string;
  [extra: string]: unknown;
}

export interface WithEtag<T> {
  data: T;
  etag: string;
}

export interface MarkdownDoc {
  text: string;
  exists: boolean;
  etag?: string;
}

export interface IntentStep {
  path: string;
  beforeEtag: string | "absent";
  afterContent: string | "delete";
}

export interface IntentRecord {
  id: string;
  operation: string;
  timestamp: string;
  steps: IntentStep[];
}

export interface BlockedIntent {
  record: IntentRecord;
  reason: string;
  conflictingPath: string;
  currentContent?: string;
}
