import { isValidTimeZone, minutesOf, nowTimestamp, todayIn } from "./common.ts";
import {
  defaultSchedule,
  nextWorkday,
  type ClockSnapshot,
  type CurrentBlockInfo,
} from "./dayplan.ts";
import { emptyDayState } from "./focus.ts";
import { extractBreadcrumbs } from "./query.ts";
import type { DataStore } from "./store.ts";
import type { DayState, Schedule, ShutdownChecklist, Task, WithEtag } from "./types.ts";

export interface ShutdownSummary {
  tasksDone: number;
  tasksForNextWorkday: number;
  risksReviewed: number;
  focusSessions: number;
  breadcrumbCount: number;
  nextWorkdayDate: string;
}

export interface ShutdownStepPatch {
  checklist?: Partial<ShutdownChecklist>;
  reviewed?: string[];
  promptedAt?: string;
}

export interface ShutdownStateResult {
  date: string;
  dayState: DayState;
  etag?: string;
  summary: ShutdownSummary;
  riskTasks: WithEtag<Task>[];
  dueTasks?: WithEtag<Task>[];
  shutdownBlock: { start: string; end: string; name: string } | null;
  isLateBannerDue: boolean;
}

/** Finds the configured shutdown time block in a schedule, if present. */
export function findShutdownBlock(
  schedule: Schedule,
): { start: string; end: string; name: string } | null {
  const block = schedule.blocks.find((b) => b.type === "shutdown");
  if (!block) return null;
  return { start: block.start, end: block.end, name: block.name };
}

/**
 * Returns true when it is a workday, a shutdown block exists, the local clock
 * has reached or passed the shutdown block start, and shutdown is not completed.
 */
export function isShutdownLateBannerDue(
  schedule: Schedule,
  dayState: DayState | undefined,
  clock: ClockSnapshot,
): boolean {
  if (!clock.isWorkday) return false;
  if (dayState?.shutdown.completedAt) return false;
  const shutdownBlock = findShutdownBlock(schedule);
  if (!shutdownBlock) return false;
  return minutesOf(clock.time) >= minutesOf(shutdownBlock.start);
}

/**
 * Returns true only when transitioning into the shutdown block on a workday with
 * auto-open enabled and today's shutdown neither prompted nor completed yet.
 */
export function shouldAutoOpenShutdown(
  schedule: Schedule,
  dayState: DayState | undefined,
  clock: ClockSnapshot,
  prevBlock: CurrentBlockInfo | null,
): boolean {
  if (!schedule.notifications.openShutdownRitual) return false;
  if (!clock.isWorkday) return false;
  if (clock.currentBlock?.type !== "shutdown") return false;
  if (prevBlock?.type === "shutdown") return false;
  if (dayState?.shutdown.promptedAt) return false;
  if (dayState?.shutdown.completedAt) return false;
  return true;
}

/** Computes derived daily shutdown summary counts for `date` in `timezone`. */
export function computeShutdownSummary(
  store: DataStore,
  date: string,
  timezone: string,
): ShutdownSummary {
  const schedule = store.getSchedule()?.data ?? defaultSchedule();
  const nextWorkdayDate = nextWorkday(date, schedule.workdays);
  const dayState = store.getDayState(date)?.data;
  const tasks = store.listTasks();

  let tasksDone = 0;
  let tasksForNextWorkday = 0;

  for (const { data: task } of tasks) {
    if (task.status === "done") {
      if (task.completedAt !== undefined && todayIn(timezone, new Date(task.completedAt)) === date) {
        tasksDone++;
      }
    } else if (task.due === nextWorkdayDate) {
      tasksForNextWorkday++;
    }
  }

  const risksReviewed = dayState?.shutdown.reviewed?.length ?? 0;
  const focusSessions = dayState?.focus.completed ?? 0;

  const dayLog = store.getDayLog(date);
  const breadcrumbCount = dayLog.exists ? extractBreadcrumbs(dayLog.text).length : 0;

  return {
    tasksDone,
    tasksForNextWorkday,
    risksReviewed,
    focusSessions,
    breadcrumbCount,
    nextWorkdayDate,
  };
}

/**
 * Loads or creates today's DayState, sets `shutdown.promptedAt` if not already set,
 * persists through `store.saveDayState`, and returns the updated DayState.
 */
export async function markShutdownPrompted(
  store: DataStore,
  now: Date = new Date(),
): Promise<DayState> {
  const cfgTz = store.getConfig()?.data.timezone;
  const tz =
    cfgTz && isValidTimeZone(cfgTz) ? cfgTz : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = todayIn(tz, now);
  const existing = store.getDayState(today);
  if (existing?.data.shutdown.promptedAt !== undefined) {
    return existing.data;
  }
  const ts = nowTimestamp(now);
  const next: DayState = existing ? structuredClone(existing.data) : emptyDayState(today, now);
  next.shutdown.promptedAt = ts;
  next.updatedAt = ts;
  const saved = await store.saveDayState(today, next, existing?.etag);
  return saved.data;
}
