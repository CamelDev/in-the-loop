import { describe, expect, test } from "bun:test";
import {
  advanceFocusIfDue,
  computeFocusSnapshot,
  emptyDayState,
  pauseFocus,
  resetFocus,
  resumeFocus,
  skipBreak,
  startFocus,
} from "../src/focus.ts";
import { InTheLoopError, type FocusTimerConfig } from "../src/types.ts";
import { validateObject } from "../src/validate.ts";

const CONFIG: FocusTimerConfig = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakAfter: 4,
};

function expectInvalid(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof InTheLoopError).toBe(true);
  expect((caught as InTheLoopError).code).toBe("invalid");
}

describe("focus pure state machine", () => {
  test("emptyDayState creates a valid DayState passing checkDayState", () => {
    const now = new Date("2026-11-25T09:00:00Z");
    const state = emptyDayState("2026-11-25", now);
    expect(state).toEqual({
      date: "2026-11-25",
      focus: { completed: 0 },
      shutdown: {
        checklist: {
          reviewRisks: false,
          dayLog: false,
          breadcrumbs: false,
        },
      },
      updatedAt: "2026-11-25T09:00:00Z",
    });
    expect(
      validateObject(
        "day-state",
        state as Record<string, unknown>,
        "journal/2026/11/25/day-state.json",
        "2026-11-25",
      ),
    ).toEqual([]);

    expectInvalid(() => emptyDayState("2026-02-30", now));
  });

  test("computeFocusSnapshot reports idle defaults and sessionNumber modulo longBreakAfter", () => {
    const now = new Date("2026-11-25T09:00:00Z");
    const missingSnap = computeFocusSnapshot(undefined, CONFIG, "2026-11-25", now);
    expect(missingSnap).toEqual({
      status: "idle",
      phase: null,
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      remainingSeconds: 1500,
      date: "2026-11-25",
    });

    const threeDone = emptyDayState("2026-11-25", now);
    threeDone.focus.completed = 3;
    expect(computeFocusSnapshot(threeDone, CONFIG, "2026-11-25", now).sessionNumber).toBe(4);

    const fourDone = emptyDayState("2026-11-25", now);
    fourDone.focus.completed = 4;
    expect(computeFocusSnapshot(fourDone, CONFIG, "2026-11-25", now).sessionNumber).toBe(1);
  });

  test("start, pause, resume, reset lifecycle preserves remaining time and validates", () => {
    const t0 = new Date("2026-11-25T09:00:00Z");
    const idle = emptyDayState("2026-11-25", t0);

    const running = startFocus(idle, CONFIG, t0);
    expect(idle.focus.session).toBeUndefined(); // input not mutated
    expect(running.focus.session).toEqual({
      phase: "focus",
      startedAt: "2026-11-25T09:00:00Z",
      endsAt: "2026-11-25T09:25:00Z",
    });
    expect(
      validateObject(
        "day-state",
        running as Record<string, unknown>,
        "journal/2026/11/25/day-state.json",
        "2026-11-25",
      ),
    ).toEqual([]);

    // Cannot start again while running
    expectInvalid(() => startFocus(running, CONFIG, t0));

    // Pause after 10m 15.2s -> 14m 44.8s left -> ceil = 885 seconds
    const tPause = new Date("2026-11-25T09:10:15.200Z");
    const paused = pauseFocus(running, tPause);
    expect(paused.focus.session?.endsAt).toBeUndefined();
    expect(paused.focus.session?.pausedRemainingSeconds).toBe(885);
    expect(
      validateObject(
        "day-state",
        paused as Record<string, unknown>,
        "journal/2026/11/25/day-state.json",
        "2026-11-25",
      ),
    ).toEqual([]);

    const pausedSnap = computeFocusSnapshot(paused, CONFIG, "2026-11-25", new Date("2026-11-25T09:20:00Z"));
    expect(pausedSnap).toEqual({
      status: "paused",
      phase: "focus",
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      startedAt: "2026-11-25T09:00:00Z",
      remainingSeconds: 885,
      date: "2026-11-25",
    });

    // Cannot start or pause again while paused
    expectInvalid(() => startFocus(paused, CONFIG, tPause));
    expectInvalid(() => pauseFocus(paused, tPause));

    // Resume 5 minutes later -> endsAt = 09:15:15 + 885s = 09:30:00Z
    const tResume = new Date("2026-11-25T09:15:15Z");
    const resumed = resumeFocus(paused, tResume);
    expect(resumed.focus.session?.pausedRemainingSeconds).toBeUndefined();
    expect(resumed.focus.session?.endsAt).toBe("2026-11-25T09:30:00Z");

    // Cannot resume when already running or idle
    expectInvalid(() => resumeFocus(resumed, tResume));
    expectInvalid(() => resumeFocus(idle, tResume));

    // Reset clears session without incrementing completed
    const afterReset = resetFocus(resumed, new Date("2026-11-25T09:20:00Z"));
    expect(afterReset.focus.completed).toBe(0);
    expect(afterReset.focus.session).toBeUndefined();
    expect(resetFocus(idle, t0).focus.session).toBeUndefined();
  });

  test("advanceFocusIfDue transitions focus -> short_break (1..3) and long_break (after N), then -> idle", () => {
    let state = emptyDayState("2026-11-25", new Date("2026-11-25T09:00:00Z"));

    for (let session = 1; session <= 4; session++) {
      const hour = String(session + 8).padStart(2, "0");
      const startT = new Date(`2026-11-25T${hour}:00:00Z`);
      state = startFocus(state, CONFIG, startT);

      // Not due 1 second before endsAt
      const beforeEnd = new Date(startT.getTime() + 25 * 60_000 - 1000);
      const notDue = advanceFocusIfDue(state, CONFIG, beforeEnd);
      expect(notDue.changed).toBe(false);
      expect(notDue.state).toBe(state);

      // At endsAt -> focus ends and break starts
      const atEnd = new Date(startT.getTime() + 25 * 60_000);
      const ended = advanceFocusIfDue(state, CONFIG, atEnd);
      expect(ended.changed).toBe(true);
      expect(ended.event).toBe("focus_ended");
      expect(ended.state.focus.completed).toBe(session);

      const expectedBreak = session === 4 ? "long_break" : "short_break";
      const expectedBreakMins = session === 4 ? CONFIG.longBreakMinutes : CONFIG.shortBreakMinutes;
      expect(ended.state.focus.session?.phase).toBe(expectedBreak);
      expect(ended.state.focus.session?.endsAt).toBe(
        new Date(atEnd.getTime() + expectedBreakMins * 60_000).toISOString().slice(0, 19) + "Z",
      );

      // Break ends -> idle
      const atBreakEnd = new Date(atEnd.getTime() + expectedBreakMins * 60_000);
      const breakEnded = advanceFocusIfDue(ended.state, CONFIG, atBreakEnd);
      expect(breakEnded.changed).toBe(true);
      expect(breakEnded.event).toBe("break_ended");
      expect(breakEnded.state.focus.session).toBeUndefined();
      expect(breakEnded.state.focus.completed).toBe(session);
      state = breakEnded.state;
    }
  });

  test("skipBreak ends short_break/long_break and rejects focus or idle", () => {
    const t0 = new Date("2026-11-25T09:00:00Z");
    const idle = emptyDayState("2026-11-25", t0);
    expectInvalid(() => skipBreak(idle, t0));

    const focusRunning = startFocus(idle, CONFIG, t0);
    expectInvalid(() => skipBreak(focusRunning, t0));

    const tEnd = new Date("2026-11-25T09:25:00Z");
    const inBreak = advanceFocusIfDue(focusRunning, CONFIG, tEnd).state;
    expect(inBreak.focus.session?.phase).toBe("short_break");

    const skipped = skipBreak(inBreak, new Date("2026-11-25T09:26:00Z"));
    expect(skipped.focus.session).toBeUndefined();
    expect(skipped.focus.completed).toBe(1);
  });

  test("restart mid-session continues when not expired, and expired focus with fromRestart skips break", () => {
    const t0 = new Date("2026-11-25T09:00:00Z");
    const running = startFocus(emptyDayState("2026-11-25", t0), CONFIG, t0);

    // Restart 10 min into session -> continues running
    const midRestart = advanceFocusIfDue(running, CONFIG, new Date("2026-11-25T09:10:00Z"), {
      fromRestart: true,
    });
    expect(midRestart.changed).toBe(false);
    expect(
      computeFocusSnapshot(midRestart.state, CONFIG, "2026-11-25", new Date("2026-11-25T09:10:00Z"))
        .remainingSeconds,
    ).toBe(900);

    // Restart after endsAt passed -> increments completed and clears session (NO break starts)
    const expiredRestart = advanceFocusIfDue(running, CONFIG, new Date("2026-11-25T10:00:00Z"), {
      fromRestart: true,
    });
    expect(expiredRestart.changed).toBe(true);
    expect(expiredRestart.event).toBe("focus_ended");
    expect(expiredRestart.state.focus.completed).toBe(1);
    expect(expiredRestart.state.focus.session).toBeUndefined();

    // Paused session never auto-advances even far in the future
    const paused = pauseFocus(running, new Date("2026-11-25T09:05:00Z"));
    const pausedCheck = advanceFocusIfDue(paused, CONFIG, new Date("2026-11-25T20:00:00Z"), {
      fromRestart: true,
    });
    expect(pausedCheck.changed).toBe(false);
  });

  test("session started before midnight increments completed on its start date", () => {
    const tStart = new Date("2026-11-24T23:50:00Z");
    const started = startFocus(emptyDayState("2026-11-24", tStart), CONFIG, tStart);
    const tAfterMidnight = new Date("2026-11-25T00:15:00Z");

    const ended = advanceFocusIfDue(started, CONFIG, tAfterMidnight);
    expect(ended.changed).toBe(true);
    expect(ended.event).toBe("focus_ended");
    expect(ended.state.date).toBe("2026-11-24");
    expect(ended.state.focus.completed).toBe(1);
    expect(ended.state.focus.session?.phase).toBe("short_break");
  });
});
