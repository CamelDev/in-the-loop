import { isValidDate, nowTimestamp } from "./common.ts";
import {
  InTheLoopError,
  type DayState,
  type FocusPhase,
  type FocusTimerConfig,
} from "./types.ts";

export interface FocusSnapshot {
  status: "idle" | "running" | "paused";
  phase: FocusPhase | null;
  completed: number;
  sessionNumber: number;
  longBreakAfter: number;
  startedAt?: string;
  endsAt?: string;
  remainingSeconds: number;
  date: string;
}

/** Creates an empty DayState for a calendar date with zero completed focus sessions. */
export function emptyDayState(date: string, now: Date = new Date()): DayState {
  if (!isValidDate(date)) {
    throw new InTheLoopError("invalid", `Invalid date: ${date}`);
  }
  return {
    date,
    focus: {
      completed: 0,
    },
    shutdown: {
      checklist: {
        reviewRisks: false,
        dayLog: false,
        breadcrumbs: false,
      },
    },
    updatedAt: nowTimestamp(now),
  };
}

/** Starts a focus session when idle; rejects if any focus or break session is active. */
export function startFocus(
  state: DayState,
  config: FocusTimerConfig,
  now: Date = new Date(),
): DayState {
  if (state.focus.session) {
    throw new InTheLoopError("invalid", "A focus or break session is already active");
  }
  const next = structuredClone(state);
  const ts = nowTimestamp(now);
  next.focus.session = {
    phase: "focus",
    startedAt: ts,
    endsAt: nowTimestamp(new Date(now.getTime() + config.focusMinutes * 60_000)),
  };
  next.updatedAt = ts;
  return next;
}

/** Pauses the currently running focus or break session, preserving remaining whole seconds. */
export function pauseFocus(state: DayState, now: Date = new Date()): DayState {
  const session = state.focus.session;
  if (!session) {
    throw new InTheLoopError("invalid", "No active focus session to pause");
  }
  if (session.endsAt === undefined) {
    throw new InTheLoopError("invalid", "Focus session is already paused");
  }
  const remainingSeconds = Math.max(0, Math.ceil((Date.parse(session.endsAt) - now.getTime()) / 1000));
  const next = structuredClone(state);
  delete next.focus.session!.endsAt;
  next.focus.session!.pausedRemainingSeconds = remainingSeconds;
  next.updatedAt = nowTimestamp(now);
  return next;
}

/** Resumes a paused focus or break session from its saved remaining seconds. */
export function resumeFocus(state: DayState, now: Date = new Date()): DayState {
  const session = state.focus.session;
  if (!session) {
    throw new InTheLoopError("invalid", "No focus session to resume");
  }
  if (session.pausedRemainingSeconds === undefined || session.endsAt !== undefined) {
    throw new InTheLoopError("invalid", "Focus session is not paused");
  }
  const next = structuredClone(state);
  next.focus.session!.endsAt = nowTimestamp(
    new Date(now.getTime() + session.pausedRemainingSeconds * 1000),
  );
  delete next.focus.session!.pausedRemainingSeconds;
  next.updatedAt = nowTimestamp(now);
  return next;
}

/** Clears the active session without incrementing the completed focus count. */
export function resetFocus(state: DayState, now: Date = new Date()): DayState {
  const next = structuredClone(state);
  delete next.focus.session;
  next.updatedAt = nowTimestamp(now);
  return next;
}

/** Ends an active short or long break early; rejects when idle or in a focus phase. */
export function skipBreak(state: DayState, now: Date = new Date()): DayState {
  const session = state.focus.session;
  if (!session || (session.phase !== "short_break" && session.phase !== "long_break")) {
    throw new InTheLoopError("invalid", "No active break to skip");
  }
  const next = structuredClone(state);
  delete next.focus.session;
  next.updatedAt = nowTimestamp(now);
  return next;
}

/**
 * Advances a running session if its `endsAt` deadline has been reached.
 * Focus completion increments `completed` and starts a short or long break unless `fromRestart` is true.
 */
export function advanceFocusIfDue(
  state: DayState,
  config: FocusTimerConfig,
  now: Date = new Date(),
  opts?: { fromRestart?: boolean },
): { state: DayState; changed: boolean; event?: "focus_ended" | "break_ended" } {
  const session = state.focus.session;
  if (!session || session.endsAt === undefined) {
    return { state, changed: false };
  }
  if (now.getTime() < Date.parse(session.endsAt)) {
    return { state, changed: false };
  }

  const next = structuredClone(state);
  const ts = nowTimestamp(now);
  next.updatedAt = ts;

  if (session.phase === "focus") {
    const completed = next.focus.completed + 1;
    next.focus.completed = completed;

    if (opts?.fromRestart) {
      delete next.focus.session;
    } else {
      const isLongBreak = completed % config.longBreakAfter === 0;
      const breakPhase: FocusPhase = isLongBreak ? "long_break" : "short_break";
      const breakMinutes = isLongBreak ? config.longBreakMinutes : config.shortBreakMinutes;
      next.focus.session = {
        phase: breakPhase,
        startedAt: ts,
        endsAt: nowTimestamp(new Date(now.getTime() + breakMinutes * 60_000)),
      };
    }

    return { state: next, changed: true, event: "focus_ended" };
  }

  delete next.focus.session;
  return { state: next, changed: true, event: "break_ended" };
}

/** Computes the UI-ready FocusSnapshot for a DayState and FocusTimerConfig. */
export function computeFocusSnapshot(
  state: DayState | undefined,
  config: FocusTimerConfig,
  date: string,
  now: Date = new Date(),
): FocusSnapshot {
  const completed = state?.focus.completed ?? 0;
  const longBreakAfter = config.longBreakAfter;
  const sessionNumber = (completed % longBreakAfter) + 1;
  const session = state?.focus.session;

  if (!session) {
    return {
      status: "idle",
      phase: null,
      completed,
      sessionNumber,
      longBreakAfter,
      remainingSeconds: config.focusMinutes * 60,
      date,
    };
  }

  if (session.endsAt !== undefined) {
    const remainingSeconds = Math.max(
      0,
      Math.ceil((Date.parse(session.endsAt) - now.getTime()) / 1000),
    );
    return {
      status: "running",
      phase: session.phase,
      completed,
      sessionNumber,
      longBreakAfter,
      startedAt: session.startedAt,
      endsAt: session.endsAt,
      remainingSeconds,
      date,
    };
  }

  return {
    status: "paused",
    phase: session.phase,
    completed,
    sessionNumber,
    longBreakAfter,
    startedAt: session.startedAt,
    remainingSeconds: session.pausedRemainingSeconds ?? 0,
    date,
  };
}
