import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeClock, defaultSchedule } from "../src/dayplan.ts";
import { emptyDayState } from "../src/focus.ts";
import { createCoreService } from "../src/service/index.ts";
import {
  computeShutdownSummary,
  findShutdownBlock,
  isShutdownLateBannerDue,
  markShutdownPrompted,
  shouldAutoOpenShutdown,
} from "../src/shutdown.ts";
import { DataStore } from "../src/store.ts";
import type { DayState, Schedule } from "../src/types.ts";
import { checkTree, summarize } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withTempCopy(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-shutdown-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("shutdown pure helpers", () => {
  test("findShutdownBlock returns the shutdown block or null when absent", () => {
    const sched = defaultSchedule();
    expect(findShutdownBlock(sched)).toEqual({
      start: "16:45",
      end: "17:00",
      name: "Shutdown ritual",
    });

    const withoutShutdown: Schedule = {
      ...sched,
      blocks: sched.blocks.filter((b) => b.type !== "shutdown"),
    };
    expect(findShutdownBlock(withoutShutdown)).toBeNull();
  });

  test("isShutdownLateBannerDue checks workday, shutdown block start, and completion", () => {
    const sched = defaultSchedule();
    // Tuesday 2026-11-24 in Europe/London (GMT = UTC)
    const before = computeClock(sched, "Europe/London", new Date("2026-11-24T16:44:00Z"));
    const atStart = computeClock(sched, "Europe/London", new Date("2026-11-24T16:45:00Z"));
    const afterEnd = computeClock(sched, "Europe/London", new Date("2026-11-24T18:30:00Z"));
    const weekend = computeClock(sched, "Europe/London", new Date("2026-11-28T17:00:00Z"));

    expect(isShutdownLateBannerDue(sched, undefined, before)).toBe(false);
    expect(isShutdownLateBannerDue(sched, undefined, atStart)).toBe(true);
    expect(isShutdownLateBannerDue(sched, undefined, afterEnd)).toBe(true);
    expect(isShutdownLateBannerDue(sched, undefined, weekend)).toBe(false);

    const incomplete = emptyDayState("2026-11-24", new Date("2026-11-24T16:45:00Z"));
    expect(isShutdownLateBannerDue(sched, incomplete, atStart)).toBe(true);

    const completed: DayState = {
      ...structuredClone(incomplete),
      shutdown: {
        ...structuredClone(incomplete.shutdown),
        completedAt: "2026-11-24T16:55:00Z",
      },
    };
    expect(isShutdownLateBannerDue(sched, completed, atStart)).toBe(false);
    expect(isShutdownLateBannerDue(sched, completed, afterEnd)).toBe(false);

    const noShutdown: Schedule = {
      ...sched,
      blocks: sched.blocks.filter((b) => b.type !== "shutdown"),
    };
    expect(isShutdownLateBannerDue(noShutdown, undefined, atStart)).toBe(false);
  });

  test("shouldAutoOpenShutdown fires only on first entry into shutdown block when enabled and unprompted/incomplete", () => {
    const sched = defaultSchedule();
    const inShutdown = computeClock(sched, "Europe/London", new Date("2026-11-24T16:45:00Z"));
    const inDeepWork = computeClock(sched, "Europe/London", new Date("2026-11-24T10:00:00Z"));
    const weekend = computeClock(sched, "Europe/London", new Date("2026-11-28T16:45:00Z"));

    // Transition from null or another block into shutdown
    expect(shouldAutoOpenShutdown(sched, undefined, inShutdown, null)).toBe(true);
    expect(shouldAutoOpenShutdown(sched, undefined, inShutdown, inDeepWork.currentBlock)).toBe(true);

    // Already in shutdown block
    expect(shouldAutoOpenShutdown(sched, undefined, inShutdown, inShutdown.currentBlock)).toBe(false);

    // Not in shutdown block
    expect(shouldAutoOpenShutdown(sched, undefined, inDeepWork, null)).toBe(false);

    // Non-workday
    expect(shouldAutoOpenShutdown(sched, undefined, weekend, null)).toBe(false);

    // Disabled in notifications config
    const disabled: Schedule = {
      ...sched,
      notifications: { ...sched.notifications, openShutdownRitual: false },
    };
    expect(shouldAutoOpenShutdown(disabled, undefined, inShutdown, null)).toBe(false);

    // Already prompted
    const prompted = emptyDayState("2026-11-24", new Date("2026-11-24T16:45:00Z"));
    prompted.shutdown.promptedAt = "2026-11-24T16:45:00Z";
    expect(shouldAutoOpenShutdown(sched, prompted, inShutdown, null)).toBe(false);

    // Already completed
    const completed = emptyDayState("2026-11-24", new Date("2026-11-24T16:45:00Z"));
    completed.shutdown.completedAt = "2026-11-24T16:50:00Z";
    expect(shouldAutoOpenShutdown(sched, completed, inShutdown, null)).toBe(false);
  });
});

describe("shutdown store helpers", () => {
  test("computeShutdownSummary calculates counts, timezone-local done date, next workday, and breadcrumbs", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const tz = "America/New_York"; // UTC-5 in December
      // Friday 2026-12-04 -> next workday is Monday 2026-12-07
      const date = "2026-12-04";

      // Task completed at 2026-12-05T02:00:00Z is 2026-12-04 21:00 in America/New_York -> counts for 2026-12-04
      await store.createTask({
        title: "Late evening done task",
        project: "website",
        status: "done",
        priority: "normal",
        risk: false,
        rank: "z",
        people: [],
        subtasks: [],
        createdAt: "2026-12-04T14:00:00Z",
        completedAt: "2026-12-05T02:00:00Z",
      });

      // Task completed on another day -> does not count
      await store.createTask({
        title: "Earlier done task",
        project: "website",
        status: "done",
        priority: "normal",
        risk: false,
        rank: "zz",
        people: [],
        subtasks: [],
        createdAt: "2026-12-03T14:00:00Z",
        completedAt: "2026-12-03T16:00:00Z",
      });

      // Open task due on next workday (2026-12-07)
      await store.createTask({
        title: "Due next workday",
        project: "website",
        status: "todo",
        priority: "high",
        risk: false,
        rank: "zb",
        people: [],
        subtasks: [],
        createdAt: "2026-12-04T21:00:00Z",
        due: "2026-12-07",
      });

      // Done task due on next workday -> should NOT count in tasksForNextWorkday
      await store.createTask({
        title: "Already done for Monday",
        project: "website",
        status: "done",
        priority: "later",
        risk: false,
        rank: "zc",
        people: [],
        subtasks: [],
        createdAt: "2026-12-04T12:00:00Z",
        due: "2026-12-07",
        completedAt: "2026-12-04T15:00:00Z",
      });

      // Day log with 2 breadcrumbs
      await store.saveDayLog(
        date,
        `# Day log – ${date}\n\n## Breadcrumbs for tomorrow\n- Check migration logs\n- Ping Maya on PR\n\n## Loose thoughts\n- \n`,
      );

      // Without day-state.json
      const summaryNoDayState = computeShutdownSummary(store, date, tz);
      expect(summaryNoDayState).toEqual({
        tasksDone: 2,
        tasksForNextWorkday: 1,
        risksReviewed: 0,
        focusSessions: 0,
        breadcrumbCount: 2,
        nextWorkdayDate: "2026-12-07",
      });

      // With day-state.json containing focus sessions and reviewed tasks
      const ds = emptyDayState(date, new Date("2026-12-04T21:50:00Z"));
      ds.focus.completed = 3;
      ds.shutdown.reviewed = ["t-k3j9x2"];
      await store.saveDayState(date, ds);

      const summaryWithDayState = computeShutdownSummary(store, date, tz);
      expect(summaryWithDayState).toEqual({
        tasksDone: 2,
        tasksForNextWorkday: 1,
        risksReviewed: 1,
        focusSessions: 3,
        breadcrumbCount: 2,
        nextWorkdayDate: "2026-12-07",
      });

      // Date with no day log has breadcrumbCount === 0
      const emptyDateSummary = computeShutdownSummary(store, "2026-12-01", tz);
      expect(emptyDateSummary.breadcrumbCount).toBe(0);
    });
  });

  test("markShutdownPrompted creates/updates day-state once and suppresses subsequent auto-open", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const cfg = store.getConfig()!;
      await store.saveConfig({ ...cfg.data, timezone: "Europe/London" }, cfg.etag);

      const sched = store.getSchedule()!.data;
      const firstNow = new Date("2026-11-26T16:45:00Z");
      const clock = computeClock(sched, "Europe/London", firstNow);

      expect(shouldAutoOpenShutdown(sched, store.getDayState("2026-11-26")?.data, clock, null)).toBe(true);

      const prompted = await markShutdownPrompted(store, firstNow);
      expect(prompted.date).toBe("2026-11-26");
      expect(prompted.shutdown.promptedAt).toBe("2026-11-26T16:45:00Z");

      // Calling again later is idempotent and keeps original promptedAt
      const secondNow = new Date("2026-11-26T16:48:00Z");
      const promptedAgain = await markShutdownPrompted(store, secondNow);
      expect(promptedAgain.shutdown.promptedAt).toBe("2026-11-26T16:45:00Z");

      // Auto-open is now suppressed
      expect(shouldAutoOpenShutdown(sched, promptedAgain, clock, null)).toBe(false);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("day-state.json written across all 4 shutdown steps + complete + reopen passes checkTree with 0 errors and 0 warnings", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      let currentNow = new Date("2026-11-26T16:45:00Z");
      const svc = createCoreService({
        getStore: () => store,
        clock: () => currentNow,
      });

      const s1 = await svc["shutdown:saveStep"](1, {
        checklist: { reviewRisks: true },
        reviewed: ["t-k3j9x2", "t-k3j9x2"],
        promptedAt: "2026-11-26T16:45:00Z",
      });
      expect(s1.dayState.shutdown.step).toBe(1);
      expect(s1.dayState.shutdown.checklist.reviewRisks).toBe(true);
      expect(s1.dayState.shutdown.reviewed).toEqual(["t-k3j9x2"]);
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });

      currentNow = new Date("2026-11-26T16:48:00Z");
      const s2 = await svc["shutdown:saveStep"](2, {
        checklist: { dayLog: true },
      });
      expect(s2.dayState.shutdown.step).toBe(2);
      expect(s2.dayState.shutdown.checklist).toEqual({
        reviewRisks: true,
        dayLog: true,
        breadcrumbs: false,
      });
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });

      currentNow = new Date("2026-11-26T16:51:00Z");
      const s3 = await svc["shutdown:saveStep"](3, {
        checklist: { breadcrumbs: true },
      });
      expect(s3.dayState.shutdown.step).toBe(3);
      expect(s3.dayState.shutdown.checklist.breadcrumbs).toBe(true);
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });

      currentNow = new Date("2026-11-26T16:54:00Z");
      currentNow = new Date("2026-11-26T16:56:00Z");
      const completed = await svc["shutdown:complete"]();
      expect(completed.dayState.shutdown.completedAt).toBe("2026-11-26T16:56:00Z");
      expect(completed.dayState.shutdown.step).toBe(3);
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });

      currentNow = new Date("2026-11-26T17:02:00Z");
      const reopened = await svc["shutdown:reopen"]();
      expect(reopened.dayState.shutdown.completedAt).toBeUndefined();
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });
    });
  });
});
