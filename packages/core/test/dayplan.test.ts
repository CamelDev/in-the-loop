import { describe, expect, test } from "bun:test";
import {
  computeClock,
  defaultSchedule,
  nextWorkday,
  shouldNotifyBlockStart,
  type CurrentBlockInfo,
} from "../src/dayplan.ts";
import type { Schedule } from "../src/types.ts";

function makeBlock(overrides: Partial<CurrentBlockInfo> = {}): CurrentBlockInfo {
  return {
    name: "Deep work",
    type: "deep_work",
    start: "09:00",
    end: "11:30",
    notify: true,
    progress: 0,
    minutesLeft: 150,
    ...overrides,
  };
}

describe("dayplan block transitions", () => {
  test("transitions across Deep work -> Communication -> Break -> gap -> Shutdown -> after hours", () => {
    const schedule = defaultSchedule();
    const tz = "Europe/London"; // 2026-11-24 is GMT (UTC+0)

    // Before first block (08:45)
    const before = computeClock(schedule, tz, new Date("2026-11-24T08:45:00Z"));
    expect(before.isWorkday).toBe(true);
    expect(before.currentBlock).toBeNull();
    expect(before.nextBlock?.name).toBe("Deep work");
    expect(before.nextBlock?.start).toBe("09:00");

    // 09:00 Deep work
    const deep = computeClock(schedule, tz, new Date("2026-11-24T09:00:00Z"));
    expect(deep.currentBlock?.name).toBe("Deep work");
    expect(deep.currentBlock?.type).toBe("deep_work");
    expect(deep.currentBlock?.progress).toBe(0);
    expect(deep.currentBlock?.minutesLeft).toBe(150);
    expect(deep.nextBlock?.name).toBe("Inbox and messages");

    // 11:30 Communication
    const comm = computeClock(schedule, tz, new Date("2026-11-24T11:30:00Z"));
    expect(comm.currentBlock?.name).toBe("Inbox and messages");
    expect(comm.currentBlock?.type).toBe("communication");
    expect(comm.currentBlock?.progress).toBe(0);
    expect(comm.currentBlock?.minutesLeft).toBe(30);
    expect(comm.nextBlock?.name).toBe("Lunch");

    // 12:00 Break
    const lunch = computeClock(schedule, tz, new Date("2026-11-24T12:00:00Z"));
    expect(lunch.currentBlock?.name).toBe("Lunch");
    expect(lunch.currentBlock?.type).toBe("break");
    expect(lunch.currentBlock?.minutesLeft).toBe(45);
    expect(lunch.nextBlock?.name).toBe("Deep work");

    // 16:35 Gap before Shutdown
    const gap = computeClock(schedule, tz, new Date("2026-11-24T16:35:00Z"));
    expect(gap.currentBlock).toBeNull();
    expect(gap.nextBlock?.name).toBe("Shutdown ritual");
    expect(gap.nextBlock?.start).toBe("16:45");

    // 16:45 Shutdown
    const shutdown = computeClock(schedule, tz, new Date("2026-11-24T16:45:00Z"));
    expect(shutdown.currentBlock?.name).toBe("Shutdown ritual");
    expect(shutdown.currentBlock?.type).toBe("shutdown");
    expect(shutdown.nextBlock).toBeNull();

    // 17:00 After hours
    const after = computeClock(schedule, tz, new Date("2026-11-24T17:00:00Z"));
    expect(after.currentBlock).toBeNull();
    expect(after.nextBlock).toBeNull();
  });

  test("returns null currentBlock and nextBlock for empty blocks and non-workdays", () => {
    const emptySchedule: Schedule = {
      ...defaultSchedule(),
      blocks: [],
    };
    const emptySnap = computeClock(emptySchedule, "Europe/London", new Date("2026-11-24T10:00:00Z"));
    expect(emptySnap.isWorkday).toBe(true);
    expect(emptySnap.currentBlock).toBeNull();
    expect(emptySnap.nextBlock).toBeNull();

    const defaultSched = defaultSchedule();
    // Saturday 2026-11-28
    const fri = computeClock(defaultSched, "Europe/London", new Date("2026-11-27T10:00:00Z"));
    expect(fri.nextWorkday).toBe("2026-11-30");
    const wed = computeClock(defaultSched, "Europe/London", new Date("2026-11-25T10:00:00Z"));
    expect(wed.nextWorkday).toBe("2026-11-26");
    expect(computeClock(defaultSched, "Europe/London", new Date("2026-11-28T10:00:00Z")).nextWorkday).toBe("2026-11-30");
    const sat = computeClock(defaultSched, "Europe/London", new Date("2026-11-28T10:00:00Z"));
    expect(sat.isWorkday).toBe(false);
    expect(sat.currentBlock).toBeNull();
    expect(sat.nextBlock).toBeNull();

    // Sunday 2026-11-29
    const sun = computeClock(defaultSched, "Europe/London", new Date("2026-11-29T10:00:00Z"));
    expect(sun.isWorkday).toBe(false);
    expect(sun.currentBlock).toBeNull();
    expect(sun.nextBlock).toBeNull();
  });
});

describe("shouldNotifyBlockStart", () => {
  test("fires when transitioning to a notify-enabled block within 0-5 minutes of start", () => {
    const deep = makeBlock({ name: "Deep work", start: "09:00", end: "11:30", notify: true });
    const comm = makeBlock({
      name: "Inbox and messages",
      type: "communication",
      start: "11:30",
      end: "12:00",
      notify: true,
    });

    expect(shouldNotifyBlockStart(null, deep, "09:00")).toBe(true);
    expect(shouldNotifyBlockStart(null, deep, "09:03")).toBe(true);
    expect(shouldNotifyBlockStart(null, deep, "09:05")).toBe(true);
    expect(shouldNotifyBlockStart(deep, comm, "11:30")).toBe(true);
    expect(shouldNotifyBlockStart(deep, comm, "11:35")).toBe(true);
  });

  test("drops notification when block started > 5 minutes ago (sleep/wake across blocks)", () => {
    const deep = makeBlock({ name: "Deep work", start: "09:00", end: "11:30" });
    const comm = makeBlock({
      name: "Inbox and messages",
      type: "communication",
      start: "11:30",
      end: "12:00",
    });
    const lunch = makeBlock({
      name: "Lunch",
      type: "break",
      start: "12:00",
      end: "12:45",
    });

    // 6 minutes after start -> dropped
    expect(shouldNotifyBlockStart(null, deep, "09:06")).toBe(false);

    // Woke up at 11:45 after sleeping since 09:15 (missed comm start by 15 min) -> dropped
    expect(shouldNotifyBlockStart(deep, comm, "11:45")).toBe(false);

    // Woke up at 12:02 after sleeping through comm -> Lunch started 2 min ago -> fires!
    expect(shouldNotifyBlockStart(deep, lunch, "12:02")).toBe(true);
  });

  test("drops notification when currentBlock is null, notify is false, or block is unchanged", () => {
    const deep = makeBlock({ name: "Deep work", start: "09:00", end: "11:30", notify: true });
    const deepUpdatedProgress = makeBlock({
      name: "Deep work",
      start: "09:00",
      end: "11:30",
      notify: true,
      progress: 0.02,
      minutesLeft: 147,
    });
    const silentBlock = makeBlock({
      name: "Quiet block",
      start: "09:00",
      end: "11:30",
      notify: false,
    });

    expect(shouldNotifyBlockStart(deep, null, "11:30")).toBe(false);
    expect(shouldNotifyBlockStart(null, silentBlock, "09:00")).toBe(false);
    expect(shouldNotifyBlockStart(deep, deepUpdatedProgress, "09:03")).toBe(false);

    // Different name/start/end triggers notification
    const renamed = makeBlock({ name: "Focus sprint", start: "09:00", end: "11:30", notify: true });
    expect(shouldNotifyBlockStart(deep, renamed, "09:01")).toBe(true);
  });
});

describe("DST transitions and nextWorkday", () => {
  test("handles Europe/Warsaw spring forward (2026-03-29) and fall back (2026-10-25)", () => {
    const allDaysSchedule: Schedule = {
      ...defaultSchedule(),
      workdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    };

    // 2026-03-29: 01:00 UTC jumps from 02:00 CET (UTC+1) to 03:00 CEST (UTC+2).
    // At 07:05 UTC, Warsaw local time is 09:05 CEST -> inside Deep work (09:00-11:30).
    const springForward = computeClock(
      allDaysSchedule,
      "Europe/Warsaw",
      new Date("2026-03-29T07:05:00Z"),
    );
    expect(springForward.today).toBe("2026-03-29");
    expect(springForward.time).toBe("09:05");
    expect(springForward.currentBlock?.name).toBe("Deep work");
    expect(springForward.currentBlock?.minutesLeft).toBe(145);

    // 2026-10-25: 01:00 UTC falls back from 03:00 CEST (UTC+2) to 02:00 CET (UTC+1).
    // At 08:05 UTC, Warsaw local time is 09:05 CET -> inside Deep work (09:00-11:30).
    const fallBack = computeClock(
      allDaysSchedule,
      "Europe/Warsaw",
      new Date("2026-10-25T08:05:00Z"),
    );
    expect(fallBack.today).toBe("2026-10-25");
    expect(fallBack.time).toBe("09:05");
    expect(fallBack.currentBlock?.name).toBe("Deep work");
    expect(fallBack.currentBlock?.minutesLeft).toBe(145);
  });

  test("handles America/New_York spring forward (2026-03-08) and fall back (2026-11-01)", () => {
    const allDaysSchedule: Schedule = {
      ...defaultSchedule(),
      workdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
    };

    // Before spring forward: 2026-03-06 (EST = UTC-5): 14:15 UTC is 09:15 EST
    const beforeSpring = computeClock(
      allDaysSchedule,
      "America/New_York",
      new Date("2026-03-06T14:15:00Z"),
    );
    expect(beforeSpring.time).toBe("09:15");
    expect(beforeSpring.currentBlock?.name).toBe("Deep work");

    // Spring forward day: 2026-03-08 (EDT = UTC-4): 13:15 UTC is 09:15 EDT
    const springDay = computeClock(
      allDaysSchedule,
      "America/New_York",
      new Date("2026-03-08T13:15:00Z"),
    );
    expect(springDay.today).toBe("2026-03-08");
    expect(springDay.time).toBe("09:15");
    expect(springDay.currentBlock?.name).toBe("Deep work");

    // Fall back day: 2026-11-01 (EST = UTC-5): 14:15 UTC is 09:15 EST
    const fallDay = computeClock(
      allDaysSchedule,
      "America/New_York",
      new Date("2026-11-01T14:15:00Z"),
    );
    expect(fallDay.today).toBe("2026-11-01");
    expect(fallDay.time).toBe("09:15");
    expect(fallDay.currentBlock?.name).toBe("Deep work");
  });

  test("nextWorkday respects workdays and falls back to next day when empty", () => {
    expect(nextWorkday("2026-11-27", ["mon", "tue", "wed", "thu", "fri"])).toBe("2026-11-30");
    expect(nextWorkday("2026-11-27", [])).toBe("2026-11-28");
  });
});
