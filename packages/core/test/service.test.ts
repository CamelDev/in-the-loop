import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "../src/common.ts";
import { computeClock, defaultSchedule, nextWorkday } from "../src/dayplan.ts";
import type { FocusSnapshot } from "../src/focus.ts";
import {
  CHANNEL_NAMES,
  EVENT_NAMES,
  describeRuleDraft,
  deserializeError,
  serializeError,
  validateChannelArgs,
  validateScheduleBlocks,
} from "../src/ipc-contract.ts";
import { compareMyDayTasks } from "../src/query.ts";
import { describeRule, type Rule } from "../src/schedule.ts";
import {
  createCoreService,
  createDataFolder,
  reconcileFocusTimer,
  runRepeatScheduler,
} from "../src/service/index.ts";
import { markShutdownPrompted } from "../src/shutdown.ts";
import { DataStore } from "../src/store.ts";
import { InTheLoopError, type Task, type InTheLoopErrorCode } from "../src/types.ts";
import { checkTree, summarize, validateObject } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");
const SCHEDULE_CASES = join(import.meta.dir, "..", "..", "..", "fixtures", "schedule-cases.json");

async function withTempCopy(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-service-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function withEmptyTempDir(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-new-"));
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function expectInTheLoopError(
  promise: Promise<unknown>,
  code: InTheLoopErrorCode,
): Promise<InTheLoopError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof InTheLoopError).toBe(true);
  const err = caught as InTheLoopError;
  expect(err.code).toBe(code);
  return err;
}

async function expectRejectsMessage(promise: Promise<unknown>, substr: string): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof Error).toBe(true);
  expect((caught as Error).message).toContain(substr);
}

describe("dayplan", () => {
  test("defaultSchedule matches SKILL.md and passes validator", () => {
    const schedule = defaultSchedule();
    const probs = validateObject("schedule", schedule as Record<string, unknown>, "schedule.json", "schedule.json");
    expect(probs).toEqual([]);
    const exampleSchedule = JSON.parse(readFileSync(join(EXAMPLE, "schedule.json"), "utf8"));
    expect(schedule).toEqual(exampleSchedule);
  });

  test("computeClock computes active block, progress, minutesLeft, and next block", () => {
    const schedule = defaultSchedule();
    // Shuffle blocks to verify computeClock sorts by start
    schedule.blocks = [...schedule.blocks].reverse();

    // Tuesday 2026-11-24 10:15 UTC in Europe/London (GMT = UTC)
    const snap = computeClock(schedule, "Europe/London", new Date("2026-11-24T10:15:00Z"));
    expect(snap.today).toBe("2026-11-24");
    expect(snap.time).toBe("10:15");
    expect(snap.isWorkday).toBe(true);
    expect(snap.currentBlock).toEqual({
      name: "Deep work",
      type: "deep_work",
      start: "09:00",
      end: "11:30",
      notify: true,
      progress: 0.5,
      minutesLeft: 75,
    });
    expect(snap.nextBlock).toEqual({
      name: "Inbox and messages",
      type: "communication",
      start: "11:30",
      end: "12:00",
      notify: true,
    });
  });

  test("computeClock handles exact block start, exact block end, gaps, and after-hours", () => {
    const schedule = defaultSchedule();

    const atStart = computeClock(schedule, "Europe/London", new Date("2026-11-24T09:00:00Z"));
    expect(atStart.currentBlock?.progress).toBe(0);
    expect(atStart.currentBlock?.minutesLeft).toBe(150);

    // 16:35 is between "1:1s and unblocking" (ends 16:30) and "Shutdown ritual" (starts 16:45)
    const inGap = computeClock(schedule, "Europe/London", new Date("2026-11-24T16:35:00Z"));
    expect(inGap.currentBlock).toBeNull();
    expect(inGap.nextBlock?.name).toBe("Shutdown ritual");

    // 17:00 is exact end of last block
    const atEnd = computeClock(schedule, "Europe/London", new Date("2026-11-24T17:00:00Z"));
    expect(atEnd.currentBlock).toBeNull();
    expect(atEnd.nextBlock).toBeNull();
  });

  test("computeClock returns null blocks on non-workdays and handles DST", () => {
    const schedule = defaultSchedule();
    // Saturday 2026-11-28
    const weekend = computeClock(schedule, "Europe/London", new Date("2026-11-28T10:00:00Z"));
    expect(weekend.isWorkday).toBe(false);
    expect(weekend.currentBlock).toBeNull();
    expect(weekend.nextBlock).toBeNull();

    // Summer BST (UTC+1): 2026-07-07T09:30:00Z is 10:30 in Europe/London
    const dst = computeClock(schedule, "Europe/London", new Date("2026-07-07T09:30:00Z"));
    expect(dst.time).toBe("10:30");
    expect(dst.currentBlock?.name).toBe("Deep work");
    expect(dst.currentBlock?.minutesLeft).toBe(60);
  });

  test("nextWorkday skips non-workdays and falls back to +1 day when empty", () => {
    const monFri = ["mon", "tue", "wed", "thu", "fri"] as const;
    expect(nextWorkday("2026-11-24", monFri)).toBe("2026-11-25"); // Tue -> Wed
    expect(nextWorkday("2026-11-27", monFri)).toBe("2026-11-30"); // Fri -> Mon
    expect(nextWorkday("2026-11-28", monFri)).toBe("2026-11-30"); // Sat -> Mon
    expect(nextWorkday("2026-11-27", [])).toBe("2026-11-28");
  });
});

describe("ipc-contract", () => {
  test("ipc-contract.ts has zero node: imports and no runtime store/common/validate/schedule imports", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "ipc-contract.ts"), "utf8");
    expect(/["']node:/.test(src)).toBe(false);
    // Must not have non-type imports from store, common, validate, or schedule
    const runtimeImportLines = src
      .split("\n")
      .filter((line) => /^\s*import\s+(?!type\b)/.test(line));
    for (const line of runtimeImportLines) {
      expect(/\.\/(store|common|validate|schedule)(\.ts)?["']/.test(line)).toBe(false);
    }
  });

  test("CHANNEL_NAMES and EVENT_NAMES contain all expected channels and 14 events", () => {
    expect(EVENT_NAMES.length).toBe(14);
    expect(EVENT_NAMES).toContain("closeRequested");
    expect(EVENT_NAMES).toContain("changed");
    expect(EVENT_NAMES).toContain("clock");
    expect(EVENT_NAMES).toContain("shutdownDue");
    expect(EVENT_NAMES).toContain("about");
    expect(EVENT_NAMES).toContain("theme");
    expect(EVENT_NAMES).toContain("workspaces");
    expect(CHANNEL_NAMES).toContain("workspaces:list");
    expect(CHANNEL_NAMES).toContain("workspaces:switch");
    expect(CHANNEL_NAMES).toContain("workspaces:addExisting");
    expect(CHANNEL_NAMES).toContain("workspaces:create");
    expect(CHANNEL_NAMES).toContain("workspaces:rename");
    expect(CHANNEL_NAMES).toContain("workspaces:remove");
    expect(CHANNEL_NAMES).toContain("workspaces:reveal");
    expect(CHANNEL_NAMES).toContain("meta:get");
    expect(CHANNEL_NAMES).toContain("tasks:quickMove");
    expect(CHANNEL_NAMES).toContain("projects:delete");
    expect(CHANNEL_NAMES).toContain("quickAdd:parse");
    expect(CHANNEL_NAMES).toContain("quickAdd:commit");
    expect(CHANNEL_NAMES).toContain("views:myDay");
    expect(CHANNEL_NAMES).toContain("views:wall");
    expect(CHANNEL_NAMES).toContain("views:initiativeSummary");
    expect(CHANNEL_NAMES).toContain("views:breadcrumbs");
    expect(CHANNEL_NAMES).toContain("day:clock");
    expect(CHANNEL_NAMES).toContain("day:get");
    expect(CHANNEL_NAMES).toContain("settings:get");
    expect(CHANNEL_NAMES).toContain("settings:save");
    expect(CHANNEL_NAMES).toContain("settings:testNotification");
    expect(CHANNEL_NAMES).toContain("focus:state");
    expect(CHANNEL_NAMES).toContain("focus:start");
    expect(CHANNEL_NAMES).toContain("focus:pause");
    expect(CHANNEL_NAMES).toContain("focus:resume");
    expect(CHANNEL_NAMES).toContain("focus:reset");
    expect(CHANNEL_NAMES).toContain("focus:skip");
    expect(CHANNEL_NAMES).toContain("meta:copyText");
    expect(CHANNEL_NAMES).toContain("dayLog:list");
    expect(CHANNEL_NAMES.some((name) => name.startsWith("journal:"))).toBe(false);
    expect(CHANNEL_NAMES).toContain("rules:list");
    expect(CHANNEL_NAMES).toContain("rules:create");
    expect(CHANNEL_NAMES).toContain("rules:update");
    expect(CHANNEL_NAMES).toContain("rules:next");
    expect(CHANNEL_NAMES).toContain("schedule:run");
    expect(CHANNEL_NAMES).toContain("dayLog:get");
    expect(CHANNEL_NAMES).toContain("dayLog:save");
    expect(CHANNEL_NAMES).not.toContain("dayLog:parse");
    expect(CHANNEL_NAMES).not.toContain("dayLog:promote");
    expect(CHANNEL_NAMES).toContain("meta:quit");
    expect(CHANNEL_NAMES).toContain("meta:answerClose");
    expect(CHANNEL_NAMES).toContain("shutdown:state");
    expect(CHANNEL_NAMES).toContain("shutdown:saveStep");
    expect(CHANNEL_NAMES).toContain("shutdown:complete");
    expect(CHANNEL_NAMES).toContain("shutdown:reopen");
  });

  test("describeRuleDraft matches every describe case in fixtures/schedule-cases.json", () => {
    const raw = JSON.parse(readFileSync(SCHEDULE_CASES, "utf8")) as {
      describe: { rule: Rule; text: string }[];
    };
    expect(raw.describe.length > 0).toBe(true);
    for (const item of raw.describe) {
      const draftText = describeRuleDraft({
        frequency: item.rule.frequency,
        interval: item.rule.interval,
        weekdays: item.rule.weekdays as ("mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun")[] | undefined,
        dayOfMonth: item.rule.dayOfMonth,
      });
      expect(draftText).toBe(item.text);
      expect(draftText).toBe(describeRule(item.rule));
    }
  });

  test("validateChannelArgs accepts valid args and rejects bad counts, types, filters, and path traversal", () => {
    expect(() => validateChannelArgs("meta:get", [])).not.toThrow();
    expect(() => validateChannelArgs("tasks:list", [])).not.toThrow();
    expect(() =>
      validateChannelArgs("tasks:list", [{ status: "todo", risk: true, includeDone: false }]),
    ).not.toThrow();
    expect(() => validateChannelArgs("tasks:note:save", ["t-k3j9x2", ""])).not.toThrow();
    expect(() => validateChannelArgs("meta:fixFormat", ["tasks/t-k3j9x2.json"])).not.toThrow();

    // Bad arg counts
    expect(() => validateChannelArgs("meta:get", ["extra"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("tasks:get", [])).toThrow(InTheLoopError);

    // Empty id / slug / etag
    expect(() => validateChannelArgs("tasks:get", [""])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("people:delete", [""])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("tasks:remove", ["t-k3j9x2", ""])).toThrow(InTheLoopError);

    // Disallowed filter key / wrong filter value type
    expect(() => validateChannelArgs("tasks:list", [{ bogus: true }])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("tasks:list", [{ risk: "yes" }])).toThrow(InTheLoopError);

    // Invalid reopen / quickMove
    expect(() => validateChannelArgs("tasks:reopen", ["t-k3j9x2", "done"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("tasks:quickMove", ["t-k3j9x2", "wait"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("tasks:quickMove", ["t-k3j9x2", "wait", ""])).toThrow(InTheLoopError);

    // M3 channels arg validation
    expect(() => validateChannelArgs("quickAdd:parse", [""])).not.toThrow();
    expect(() =>
      validateChannelArgs("quickAdd:commit", [
        "Ask @bob",
        { "@bob": { action: "create_person", name: "Bob", role: "Vendor" } },
      ]),
    ).not.toThrow();
    expect(() => validateChannelArgs("quickAdd:parse", [123 as any])).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("quickAdd:commit", ["Ask @bob", { "@bob": { action: "bogus" } } as any]),
    ).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("views:myDay", [])).not.toThrow();
    expect(() =>
      validateChannelArgs("views:myDay", [{ risksOnly: true, person: "sam" }]),
    ).not.toThrow();
    expect(() => validateChannelArgs("views:myDay", [{ bogus: true } as any])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("views:breadcrumbs", [])).not.toThrow();
    expect(() => validateChannelArgs("views:breadcrumbs", ["2026-11-25"])).not.toThrow();
    expect(() => validateChannelArgs("views:breadcrumbs", ["not-a-date"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("day:clock", [])).not.toThrow();
    expect(() => validateChannelArgs("day:clock", ["extra"])).toThrow(InTheLoopError);

    // Task triage filter & retired triage status rejection
    expect(() => validateChannelArgs("tasks:list", [{ triage: true }])).not.toThrow();
    expect(() => validateChannelArgs("tasks:list", [{ triage: "yes" } as any])).toThrow(
      InTheLoopError,
    );
    expect(() => validateChannelArgs("tasks:list", [{ status: "triage" } as any])).toThrow(
      InTheLoopError,
    );

    expect(() => validateChannelArgs("views:wall", [])).not.toThrow();
    expect(() =>
      validateChannelArgs("views:wall", [{ initiative: "website-relaunch", person: "maya", types: ["task", "blocker"] }]),
    ).not.toThrow();
    expect(() => validateChannelArgs("views:wall", [{ bogus: true } as any])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("views:wall", [{ types: ["note"] } as any])).toThrow(
      InTheLoopError,
    );
    expect(() => validateChannelArgs("views:wall", [{ types: ["bogus"] } as any])).toThrow(
      InTheLoopError,
    );

    expect(() => validateChannelArgs("views:initiativeSummary", ["website-relaunch"])).not.toThrow();
    expect(() => validateChannelArgs("views:initiativeSummary", [""])).toThrow(InTheLoopError);

    // meta:copyText and day log list channels
    expect(() => validateChannelArgs("meta:copyText", ["Yesterday:\n- Done"])).not.toThrow();
    expect(() => validateChannelArgs("meta:copyText", [""])).not.toThrow();
    expect(() => validateChannelArgs("meta:copyText", [])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("meta:copyText", [123 as any])).toThrow(InTheLoopError);

    expect(() => validateChannelArgs("dayLog:list", [])).not.toThrow();
    expect(() => validateChannelArgs("dayLog:list", ["2026-11-01", "2026-11-30"])).not.toThrow();
    expect(() => validateChannelArgs("dayLog:list", ["bad-date"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("dayLog:list", ["2026-11-01", "bad-date"])).toThrow(
      InTheLoopError,
    );
    expect(() => validateChannelArgs("dayLog:list", ["2026-11-01", "2026-11-30", "x"])).toThrow(
      InTheLoopError,
    );

    // M7 rules and schedule channels arg validation
    expect(() => validateChannelArgs("rules:list", [])).not.toThrow();
    expect(() => validateChannelArgs("rules:list", ["extra"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("rules:next", [])).not.toThrow();
    expect(() => validateChannelArgs("rules:next", ["extra"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("schedule:run", [])).not.toThrow();
    expect(() => validateChannelArgs("schedule:run", ["extra"])).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("rules:create", [
        {
          task: { title: "Weekly sync" },
          frequency: "weekly",
          interval: 1,
          weekdays: ["mon", "thu"],
          startDate: "2026-11-25",
        },
      ]),
    ).not.toThrow();
    expect(() =>
      validateChannelArgs("rules:create", [
        {
          task: { title: "" },
          frequency: "daily",
          interval: 1,
          startDate: "2026-11-25",
        },
      ]),
    ).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("rules:create", [
        {
          task: { title: "Bad freq" },
          frequency: "yearly" as any,
          interval: 1,
          startDate: "2026-11-25",
        },
      ]),
    ).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("rules:update", ["r-k2b8ys", { paused: false }, "etag-1"]),
    ).not.toThrow();
    expect(() =>
      validateChannelArgs("rules:update", ["", { paused: false }, "etag-1"]),
    ).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("rules:update", ["r-k2b8ys", { paused: false }, ""]),
    ).toThrow(InTheLoopError);

    // M8 dayLog channels arg validation
    expect(() => validateChannelArgs("dayLog:get", ["2026-11-24"])).not.toThrow();
    expect(() => validateChannelArgs("dayLog:get", ["bad-date"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("dayLog:save", ["2026-11-24", ""])).not.toThrow();
    expect(() => validateChannelArgs("dayLog:save", ["2026-11-24", "text", "etag-1"])).not.toThrow();
    expect(() => validateChannelArgs("dayLog:save", ["2026-11-24", 123 as any])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("dayLog:save", ["2026-11-24", "text", ""])).toThrow(InTheLoopError);

    // M9 day:get, settings:*, focus:* channels arg validation
    expect(() => validateChannelArgs("day:get", ["2026-11-24"])).not.toThrow();
    expect(() => validateChannelArgs("day:get", ["bad-date"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("settings:get", [])).not.toThrow();
    expect(() => validateChannelArgs("settings:get", ["extra"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("settings:save", [defaultSchedule()])).not.toThrow();
    expect(() => validateChannelArgs("settings:save", [defaultSchedule(), "etag-1"])).not.toThrow();
    expect(() => validateChannelArgs("settings:save", [defaultSchedule(), ""])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("settings:save", [{ blocks: "bad" } as any])).toThrow(
      InTheLoopError,
    );
    expect(() => validateChannelArgs("settings:testNotification", [])).not.toThrow();
    expect(() => validateChannelArgs("settings:testNotification", ["extra"])).toThrow(
      InTheLoopError,
    );
    for (const ch of [
      "focus:state",
      "focus:start",
      "focus:pause",
      "focus:resume",
      "focus:reset",
      "focus:skip",
    ] as const) {
      expect(() => validateChannelArgs(ch, [])).not.toThrow();
      expect(() => validateChannelArgs(ch, ["extra"])).toThrow(InTheLoopError);
    }

    // Path traversal on meta:fixFormat
    for (const bad of [
      "",
      "../secret.json",
      "tasks/../../secret.json",
      "/etc/passwd",
      "C:\\foo\\bar.json",
      "D:bar.json",
      ".intheloop/tx/1.json",
      ".git/config",
      "tasks//t-k3j9x2.json",
      "./config.json",
    ]) {
      expect(() => validateChannelArgs("meta:fixFormat", [bad])).toThrow(InTheLoopError);
    }
  });

  test("serializeError and deserializeError preserve InTheLoopError details", () => {
    const orig = new InTheLoopError("conflict", "stale etag", {
      path: "tasks/t-k3j9x2.json",
      current: { etag: "abc", data: { id: "t-k3j9x2" } },
    });
    const serialized = serializeError(orig);
    expect(serialized.code).toBe("conflict");
    expect(serialized.path).toBe("tasks/t-k3j9x2.json");

    const restored = deserializeError(serialized);
    expect(restored instanceof InTheLoopError).toBe(true);
    const u = restored as InTheLoopError;
    expect(u.code).toBe("conflict");
    expect(u.message).toBe("stale etag");
    expect(u.path).toBe("tasks/t-k3j9x2.json");
    expect(u.current).toEqual({ etag: "abc", data: { id: "t-k3j9x2" } });

    const generic = deserializeError(serializeError(new Error("boom")));
    expect(generic instanceof InTheLoopError).toBe(true);
    expect((generic as InTheLoopError).message).toBe("boom");
  });

  test("validateScheduleBlocks validates name, HH:MM, range, overlaps, and shutdown uniqueness", () => {
    expect(validateScheduleBlocks(defaultSchedule().blocks)).toEqual([]);
    expect(validateScheduleBlocks([])).toEqual([]);

    const bad = validateScheduleBlocks([
      { name: "   ", type: "deep_work", start: "09:00", end: "11:00", notify: true },
      { name: "x".repeat(61), type: "communication", start: "11:00", end: "10:30", notify: true },
      { name: "Overlap block", type: "break", start: "10:00", end: "12:00", notify: true },
      { name: "Shutdown A", type: "shutdown", start: "16:00", end: "16:30", notify: true },
      { name: "Shutdown B", type: "shutdown", start: "16:30", end: "17:00", notify: true },
      { name: "Bad time", type: "custom", start: "25:00", end: "18:00", notify: false },
    ]);

    expect(bad.some((e) => e.index === 0 && e.message.toLowerCase().includes("name"))).toBe(true);
    expect(bad.some((e) => e.index === 1 && e.message.includes("60"))).toBe(true);
    expect(bad.some((e) => e.index === 1 && e.message.toLowerCase().includes("after"))).toBe(true);
    expect(bad.some((e) => e.index === 2 && e.message.includes("Block 1"))).toBe(true);
    expect(bad.some((e) => e.index === 4 && e.message.toLowerCase().includes("shutdown"))).toBe(true);
    expect(bad.some((e) => e.index === 5 && e.message.includes("HH:MM"))).toBe(true);

    const overlapNamed = validateScheduleBlocks([
      { name: "Morning Focus", type: "deep_work", start: "09:00", end: "11:30", notify: true },
      { name: "Standup", type: "communication", start: "11:00", end: "11:45", notify: true },
    ]);
    expect(overlapNamed).toEqual([
      { index: 1, message: 'Overlaps "Morning Focus" (09:00–11:30)' },
    ]);
  });
});

describe("createDataFolder", () => {
  test("creates valid canonical LF folder files that pass checkTree with 0 problems", async () => {
    await withEmptyTempDir(async (dir) => {
      await createDataFolder(dir, "Europe/Warsaw", "InTheLoop.pro");
      expect(readFileSync(join(dir, ".gitattributes"), "utf8")).toBe(
        "*.json text eol=lf\n*.md text eol=lf\n",
      );
      expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(".intheloop/\n");
      expect(readFileSync(join(dir, "config.json"), "utf8")).not.toContain("\r\n");
      expect(readFileSync(join(dir, "schedule.json"), "utf8")).not.toContain("\r\n");

      const tree = checkTree(dir);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });

      const store = await DataStore.open(dir);
      expect(store.getConfig()?.data).toEqual({
        schemaVersion: 1,
        timezone: "Europe/Warsaw",
        displayName: "InTheLoop.pro",
      });
    });
  });
});

describe("core service", () => {
  const fixedNow = new Date("2026-11-25T10:30:00Z");

  test("throws not_found when no data folder is open", async () => {
    const svc = createCoreService({ getStore: () => undefined, clock: () => fixedNow });
    await expectInTheLoopError(svc["meta:get"](), "not_found");
    await expectInTheLoopError(svc["tasks:list"](), "not_found");
  });

  test("meta:get, meta:updateConfig (preserving unknown keys), meta:problems, meta:fixFormat, meta:validate", async () => {
    await withTempCopy(async (root) => {
      const cfgPath = join(root, "config.json");
      const rawCfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      rawCfg.customPluginFlag = { enabled: true };
      // Write with CRLF + unsorted keys to also test problems & fixFormat
      writeFileSync(cfgPath, JSON.stringify(rawCfg, null, 2).replace(/\n/g, "\r\n") + "\r\n", "utf8");

      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const initialMeta = await svc["meta:get"]();
      expect(initialMeta.dataPath).toBe(root);
      expect(initialMeta.today).toBe("2026-11-25");
      expect(initialMeta.readOnly).toBe(false);
      expect(initialMeta.problemCount > 0).toBe(true);

      const probs = await svc["meta:problems"]();
      expect(probs.problems.some((p) => p.path === "config.json" && p.rule === "format")).toBe(true);

      await svc["meta:fixFormat"]("config.json");
      const afterFix = await svc["meta:problems"]();
      expect(afterFix.problems.some((p) => p.path === "config.json" && p.rule === "format")).toBe(
        false,
      );

      const metaAfterFix = await svc["meta:get"]();
      const updatedCfg = await svc["meta:updateConfig"](
        { timezone: "America/New_York", displayName: "Alex Rivera" },
        metaAfterFix.configEtag!,
      );
      expect(updatedCfg.data.timezone).toBe("America/New_York");
      expect(updatedCfg.data.displayName).toBe("Alex Rivera");
      expect(updatedCfg.data.customPluginFlag).toEqual({ enabled: true });

      const validation = await svc["meta:validate"]();
      expect(validation.errors).toBe(0);
    });
  });

  test("tasks:list filters by status, project, initiative, person, risk, dueBefore, and includeDone", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const openDefault = await svc["tasks:list"]();
      expect(openDefault.every((t) => t.data.status !== "done")).toBe(true);

      const allWithDone = await svc["tasks:list"]({ includeDone: true });
      const archivedCount = store.listTasks().filter((t) => t.data.archived === true).length;
      expect(archivedCount > 0).toBe(true);
      expect(allWithDone.length).toBe(store.listTasks().length - archivedCount);
      expect(allWithDone.every((t) => t.data.archived !== true)).toBe(true);
      expect(allWithDone.some((t) => t.data.status === "done")).toBe(true);

      const allWithArchived = await svc["tasks:list"]({
        includeDone: true,
        includeArchived: true,
      });
      expect(allWithArchived.length).toBe(store.listTasks().length);
      expect(allWithArchived.some((t) => t.data.archived === true)).toBe(true);

      const onlyDone = await svc["tasks:list"]({ status: "done" });
      expect(onlyDone.length > 0).toBe(true);
      expect(onlyDone.every((t) => t.data.status === "done")).toBe(true);

      // Archiving an open task is rejected; archiving a done task succeeds and reopening clears archived
      const openTask = openDefault[0];
      let openArchiveErr: unknown;
      try {
        await svc["tasks:update"](openTask.data.id, { archived: true }, openTask.etag);
      } catch (err) {
        openArchiveErr = err;
      }
      expect(openArchiveErr).toBeInstanceOf(InTheLoopError);

      const doneTask = onlyDone[0];
      const archived = await svc["tasks:update"](doneTask.data.id, { archived: true }, doneTask.etag);
      expect(archived.data.archived).toBe(true);
      const reopened = await svc["tasks:reopen"](doneTask.data.id);
      expect(reopened.data.archived).toBeUndefined();
      expect(reopened.data.completedAt).toBeUndefined();

      const riskInWebsite = await svc["tasks:list"]({ risk: true, project: "website" });
      expect(riskInWebsite.length > 0).toBe(true);
      expect(riskInWebsite.every((t) => t.data.risk && t.data.project === "website")).toBe(true);

      const byMaya = await svc["tasks:list"]({ person: "maya", includeDone: true });
      expect(
        byMaya.every((t) => t.data.people.includes("maya") || t.data.waitingOn === "maya"),
      ).toBe(true);

      const dueEarly = await svc["tasks:list"]({ dueBefore: "2026-11-25" });
      expect(dueEarly.length > 0).toBe(true);
      expect(dueEarly.every((t) => t.data.due !== undefined && t.data.due <= "2026-11-25")).toBe(
        true,
      );

      const byInit = await svc["tasks:list"]({ initiative: "website-relaunch" });
      expect(byInit.length).toBeGreaterThan(0);

      // Initiative membership comes only from the task's own label; a task created with no project lands in !Random, which triage:true lists
      const projOnly = await svc["tasks:create"]({
        title: "Project without initiative label",
        project: "website",
      });
      const labelled = await svc["tasks:create"]({
        title: "Labelled task",
        project: "website",
        initiative: "website-relaunch",
      });
      const triageTask = await svc["tasks:create"]({
        title: "Other project check",
        project: "personal",
      });
      const byInitAfter = await svc["tasks:list"]({ initiative: "website-relaunch" });
      expect(byInitAfter.some((t) => t.data.id === labelled.data.id)).toBe(true);
      expect(byInitAfter.some((t) => t.data.id === projOnly.data.id)).toBe(false);
      expect(byInitAfter.some((t) => t.data.id === triageTask.data.id)).toBe(false);

      // Every task has a project, so nothing is unassigned
      const triageList = await svc["tasks:list"]({ triage: true });
      expect(triageList).toEqual([]);
    });
  });

  test("tasks:create, tasks:update, tasks:complete, tasks:reopen enforce schema, read-only fields, and completedAt", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      // Invalid reference fails with code invalid naming field
      const badRef = await expectInTheLoopError(
        svc["tasks:create"]({ title: "Bad ref", project: "no-such-project" }),
        "invalid",
      );
      expect(badRef.message.toLowerCase()).toContain("project");

      // Direct completedAt on create rejected
      await expectInTheLoopError(
        svc["tasks:create"]({ project: "website",
          title: "Nope",
          completedAt: "2026-11-25T10:30:00Z",
        } as any),
        "invalid",
      );

      // Create with defaults
      const created = await svc["tasks:create"]({
        title: "Write release notes",
        project: "website",
        people: ["maya"],
      });
      expect(created.data.status).toBe("todo");
      expect(created.data.priority).toBe("normal");
      expect(created.data.risk).toBe(false);
      expect(created.data.blocked).toBeUndefined();
      expect(created.data.subtasks).toEqual([]);
      expect(created.data.createdAt).toBe("2026-11-25T10:30:00Z");

      // Read-only fields rejected on update
      for (const ro of [
        { id: "t-aaaaaa" },
        { createdAt: "2026-01-01T00:00:00Z" },
        { recurringId: "r-k2b8ys" },
        { source: { kind: "day_log", date: "2026-11-25" } },
        { completedAt: "2026-11-25T10:30:00Z" },
      ]) {
        await expectInTheLoopError(
          svc["tasks:update"](created.data.id, ro as any, created.etag),
          "invalid",
        );
      }

      // Setting status to done via update sets completedAt; leaving done clears it
      const doneViaUpdate = await svc["tasks:update"](
        created.data.id,
        { status: "done" },
        created.etag,
      );
      expect(doneViaUpdate.data.completedAt).toBe("2026-11-25T10:30:00Z");

      const reopenedViaUpdate = await svc["tasks:update"](
        created.data.id,
        { status: "in_progress", due: "2026-11-26" },
        doneViaUpdate.etag,
      );
      expect(reopenedViaUpdate.data.completedAt).toBeUndefined();
      expect(reopenedViaUpdate.data.due).toBe("2026-11-26");

      // Clearing optional due via undefined
      const clearedDue = await svc["tasks:update"](
        created.data.id,
        { due: undefined },
        reopenedViaUpdate.etag,
      );
      expect(clearedDue.data.due).toBeUndefined();

      // tasks:complete preserves rank and sets completedAt
      const rankBeforeComplete = clearedDue.data.rank;
      const completed = await svc["tasks:complete"](created.data.id);
      expect(completed.data.status).toBe("done");
      expect(completed.data.rank).toBe(rankBeforeComplete);
      expect(completed.data.completedAt).toBe("2026-11-25T10:30:00Z");

      // tasks:reopen clears completedAt and places at end of target column
      const maxInProgress = store
        .listTasks()
        .filter((t) => t.data.status === "in_progress")
        .map((t) => t.data.rank)
        .sort()
        .pop()!;
      const reopened = await svc["tasks:reopen"](created.data.id, "in_progress");
      expect(reopened.data.status).toBe("in_progress");
      expect(reopened.data.completedAt).toBeUndefined();
      expect(reopened.data.rank > maxInProgress).toBe(true);

      const blockedTask = await svc["tasks:update"](
        reopened.data.id,
        { blocked: true },
        reopened.etag,
      );
      expect(blockedTask.data.blocked).toBe(true);
      const unblockedTask = await svc["tasks:update"](
        reopened.data.id,
        { blocked: false },
        blockedTask.etag,
      );
      expect(unblockedTask.data.blocked).toBeUndefined();
    });
  });

  test("tasks:move and tasks:quickMove update rank, status, waitingOn, and due", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const t1 = await svc["tasks:create"]({ project: "website", title: "First", status: "in_progress" });
      const t2 = await svc["tasks:create"]({ project: "website", title: "Second", status: "in_progress" });
      const t3 = await svc["tasks:create"]({ project: "website", title: "Mover", status: "todo" });

      // Move t3 between t1 and t2
      const movedBetween = await svc["tasks:move"](t3.data.id, {
        status: "in_progress",
        beforeId: t1.data.id,
        afterId: t2.data.id,
      });
      expect(movedBetween.data.status).toBe("in_progress");
      expect(movedBetween.data.rank > t1.data.rank).toBe(true);
      expect(movedBetween.data.rank < t2.data.rank).toBe(true);

      // Move t3 to done without beforeId/afterId sets completedAt
      const movedDone = await svc["tasks:move"](t3.data.id, { status: "done" });
      expect(movedDone.data.status).toBe("done");
      expect(movedDone.data.completedAt).toBe("2026-11-25T10:30:00Z");

      // Mismatched status on beforeId fails with invalid
      await expectInTheLoopError(
        svc["tasks:move"](t1.data.id, { status: "todo", beforeId: t2.data.id }),
        "invalid",
      );

      // quickMove: wait -> start -> next_day -> later
      await expectInTheLoopError(
        svc["tasks:quickMove"](t1.data.id, "wait", "unknown-person"),
        "invalid",
      );

      const waited = await svc["tasks:quickMove"](t1.data.id, "wait", "maya");
      expect(waited.data.waitingOn).toBe("maya");

      const started = await svc["tasks:quickMove"](t1.data.id, "start");
      expect(started.data.status).toBe("in_progress");
      expect(started.data.waitingOn).toBeUndefined();

      const nextDay = await svc["tasks:quickMove"](t1.data.id, "next_day");
      expect(nextDay.data.due).toBe("2026-11-26");

      // The old "tomorrow" action id is gone
      await expectInTheLoopError(
        svc["tasks:quickMove"](t1.data.id, "tomorrow" as never),
        "invalid",
      );

      const later = await svc["tasks:quickMove"](t1.data.id, "later");
      expect(later.data.due).toBeUndefined();
    });
  });

  test("tasks:quickMove next_day on a Friday moves the task to Monday", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const friday = new Date("2026-11-27T10:30:00Z");
      const svc = createCoreService({ getStore: () => store, clock: () => friday });
      const created = await svc["tasks:create"]({ title: "Friday task", project: store.listProjects()[0].data.slug });
      const moved = await svc["tasks:quickMove"](created.data.id, "next_day");
      expect(moved.data.due).toBe("2026-11-30");
    });
  });

  test("tasks:remove deletes task json and md and leaves valid folder", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      // t-k3j9x2 has tasks/t-k3j9x2.md
      const taskWithMd = await svc["tasks:get"]("t-k3j9x2");
      expect(existsSync(join(root, "tasks/t-k3j9x2.md"))).toBe(true);
      await svc["tasks:remove"]("t-k3j9x2", taskWithMd.etag);
      expect(existsSync(join(root, "tasks/t-k3j9x2.json"))).toBe(false);
      expect(existsSync(join(root, "tasks/t-k3j9x2.md"))).toBe(false);

      const taskRefd = await svc["tasks:get"]("t-f3g8sj");
      await svc["tasks:remove"]("t-f3g8sj", taskRefd.etag);
      expect(existsSync(join(root, "tasks/t-f3g8sj.json"))).toBe(false);

      const validation = await svc["meta:validate"]();
      expect(validation.errors).toBe(0);
    });
  });

  test("tasks:note:get and tasks:note:save handle existing, missing, conflict, and missing task", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      await expectInTheLoopError(svc["tasks:note:get"]("t-000000"), "not_found");

      const missingNote = await svc["tasks:note:get"]("t-p0q7ze");
      expect(missingNote).toEqual({ text: "", exists: false });

      const saved1 = await svc["tasks:note:save"]("t-p0q7ze", "# Notes\nLine 1\n");
      expect(saved1.exists).toBe(true);
      expect(saved1.etag).toBeDefined();

      await expectInTheLoopError(
        svc["tasks:note:save"]("t-p0q7ze", "stale", "bad-etag"),
        "conflict",
      );

      const saved2 = await svc["tasks:note:save"]("t-p0q7ze", "# Notes\nLine 2\n", saved1.etag);
      expect(saved2.text).toBe("# Notes\nLine 2\n");
    });
  });

  test("people:create, people:update, people:deleteImpact, people:delete", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const bob = await svc["people:create"]({ slug: "bob", name: "Bob", role: "QA" });
      expect(bob.data.slug).toBe("bob");

      await expectInTheLoopError(
        svc["people:update"]("bob", { slug: "bob2" } as any, bob.etag),
        "invalid",
      );

      const bobUpdated = await svc["people:update"]("bob", { name: "Robert" }, bob.etag);
      expect(bobUpdated.data.name).toBe("Robert");

      const expectedTasks = store
        .listTasks()
        .filter((t) => t.data.people.includes("maya") || t.data.waitingOn === "maya").length;
      const expectedRules = store
        .listRules()
        .filter((r) => r.data.task.people.includes("maya")).length;

      const impact = await svc["people:deleteImpact"]("maya");
      expect(impact).toEqual({ tasks: expectedTasks, rules: expectedRules });
      expect(impact.tasks + impact.rules > 0).toBe(true);

      await svc["people:delete"]("maya");
      expect(existsSync(join(root, "people/maya.json"))).toBe(false);
      expect(store.getPerson("maya")).toBeUndefined();
      expect(
        store.listTasks().some((t) => t.data.people.includes("maya") || t.data.waitingOn === "maya"),
      ).toBe(false);
      expect(store.listRules().some((r) => r.data.task.people.includes("maya"))).toBe(false);

      const validation = await svc["meta:validate"]();
      expect(validation.errors).toBe(0);
    });
  });

  test("projects:create, projects:update, projects:deleteImpact, projects:delete, initiatives:list/create/update", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const inits = await svc["initiatives:list"]();
      expect(inits.length).toBe(3);

      const init = await svc["initiatives:create"]({
        slug: "mobile-app",
        name: "Mobile app",
        description: "Companion viewer",
        due: "2027-02-01",
      });
      expect(init.data.due).toBe("2027-02-01");
      expect(init.data.active).toBe(true);
      await expectInTheLoopError(
        svc["initiatives:create"]({
          slug: "bad-due",
          name: "Bad due",
          due: "not-a-date",
        }),
        "invalid",
      );
      await expectInTheLoopError(
        svc["initiatives:update"]("mobile-app", { createdAt: "2026-01-01T00:00:00Z" } as any, init.etag),
        "invalid",
      );
      const initDueUpd = await svc["initiatives:update"](
        "mobile-app",
        { due: "2027-02-15" },
        init.etag,
      );
      expect(initDueUpd.data.due).toBe("2027-02-15");
      const initDueCleared = await svc["initiatives:update"](
        "mobile-app",
        { due: undefined },
        initDueUpd.etag,
      );
      expect(initDueCleared.data.due).toBeUndefined();
      const initUpd = await svc["initiatives:update"](
        "mobile-app",
        { archived: true },
        initDueCleared.etag,
      );
      expect(initUpd.data.archived).toBe(true);

      // Projects carry no initiative
      await expectInTheLoopError(
        svc["projects:create"]({ slug: "nope", name: "Nope", initiative: "mobile-app" } as any),
        "invalid",
      );
      const proj = await svc["projects:create"]({
        slug: "docs",
        name: "Docs",
        color: "teal",
      });
      await expectInTheLoopError(
        svc["projects:update"]("docs", { slug: "docs2" } as any, proj.etag),
        "invalid",
      );
      const projUpd = await svc["projects:update"]("docs", { name: "Documentation" }, proj.etag);
      expect(projUpd.data.name).toBe("Documentation");

      const expectedTasks = store.listTasks().filter((t) => t.data.project === "website").length;
      const expectedRules = store.listRules().filter((r) => r.data.task.project === "website").length;

      const impact = await svc["projects:deleteImpact"]("website");
      expect(impact).toEqual({ tasks: expectedTasks, rules: expectedRules });
      expect(impact.tasks > 0).toBe(true);

      // A project still in use cannot be deleted: its tasks and rules would be left without one
      await expectInTheLoopError(svc["projects:delete"]("website"), "invalid");
      for (const t of store.listTasks().filter((x) => x.data.project === "website")) {
        await svc["tasks:update"](t.data.id, { project: "personal" }, t.etag);
      }
      for (const r of store.listRules().filter((x) => x.data.task.project === "website")) {
        await svc["rules:update"](r.data.id, { task: { project: "personal" } }, r.etag);
      }
      await svc["projects:delete"]("website");
      expect(existsSync(join(root, "projects/website.json"))).toBe(false);
      expect(store.getProject("website")).toBeUndefined();
      expect(store.listTasks().some((t) => t.data.project === "website")).toBe(false);
      expect(store.listRules().some((r) => r.data.task.project === "website")).toBe(false);

      const validation = await svc["meta:validate"]();
      expect(validation.errors).toBe(0);
    });
  });

  test("runRepeatScheduler creates tasks through store and is idempotent on second run", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const first = await runRepeatScheduler(store, new Date("2026-11-30T09:00:00Z"));
      expect(first.today).toBe("2026-11-30");
      expect(first.created.length > 0).toBe(true);

      const second = await runRepeatScheduler(store, new Date("2026-11-30T15:00:00Z"));
      expect(second.created).toEqual([]);
      expect(second.marked).toEqual([]);

      const tree = checkTree(root);
      expect(summarize(tree).errors).toBe(0);
    });
  });

  test("readonly and blocked error codes propagate cleanly", async () => {
    await withTempCopy(async (root) => {
      // Blocked intent check
      let interrupted = false;
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (idx) => {
          if (idx === 0 && !interrupted) {
            interrupted = true;
            throw new Error("simulated crash");
          }
        },
      });
      const svc1 = createCoreService({ getStore: () => store1, clock: () => fixedNow });
      await expectRejectsMessage(svc1["people:delete"]("maya"), "simulated crash");

      // External edit blocks replay on next open
      const mayaTask = store1.listTasks().find((t) => t.data.people.includes("maya"))!;
      const taskPath = join(root, `tasks/${mayaTask.data.id}.json`);
      const edited = JSON.parse(readFileSync(taskPath, "utf8")) as Task;
      edited.title = "External edit during tx";
      writeFileSync(taskPath, canonicalJson(edited), "utf8");

      const store2 = await DataStore.open(root);
      const svc2 = createCoreService({ getStore: () => store2, clock: () => fixedNow });
      const probs = await svc2["meta:problems"]();
      expect(probs.blockedIntents.length).toBe(1);

      await expectInTheLoopError(
        svc2["tasks:update"](mayaTask.data.id, { title: "App edit" }, mayaTask.etag),
        "blocked",
      );

      const intentId = probs.blockedIntents[0].record.id;
      await svc2["meta:discardIntent"](intentId);
      expect((await svc2["meta:problems"]()).blockedIntents.length).toBe(0);
    });

    await withTempCopy(async (root) => {
      const cfgPath = join(root, "config.json");
      const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      cfg.schemaVersion = 99;
      writeFileSync(cfgPath, canonicalJson(cfg), "utf8");

      const roStore = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => roStore, clock: () => fixedNow });
      expect((await svc["meta:get"]()).readOnly).toBe(true);
      await expectInTheLoopError(svc["tasks:create"]({ project: "website", title: "Blocked by RO" }), "readonly");
      const sched = await runRepeatScheduler(roStore, fixedNow);
      expect(sched.created).toEqual([]);
    });
  });

  test("store.reloadPath returns { kind, idOrDate, path, removed } and host callbacks work", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const r1 = await store.reloadPath("tasks/t-k3j9x2.json");
      expect(r1).toEqual({
        kind: "task",
        idOrDate: "t-k3j9x2",
        path: "tasks/t-k3j9x2.json",
        removed: false,
      });

      const r2 = await store.reloadPath("journal/2026/11/24/day-log.md");
      expect(r2).toEqual({
        kind: "day-log",
        idOrDate: "2026-11-24",
        path: "journal/2026/11/24/day-log.md",
        removed: false,
      });

      rmSync(join(root, "tasks/t-k3j9x2.md"));
      const r3 = await store.reloadPath("tasks/t-k3j9x2.md");
      expect(r3).toEqual({
        kind: "task-note",
        idOrDate: "t-k3j9x2",
        path: "tasks/t-k3j9x2.md",
        removed: true,
      });

      let revealed = false;
      const svc = createCoreService({
        getStore: () => store,
        clock: () => fixedNow,
        host: {
          chooseDataFolder: async () => ({ changed: true, path: root }),
          createDataFolder: async () => ({ changed: false }),
          reveal: async () => {
            revealed = true;
          },
        },
      });
      expect(await svc["meta:chooseDataFolder"]()).toEqual({ changed: true, path: root });
      expect(await svc["meta:createDataFolder"]()).toEqual({ changed: false });
      await svc["meta:reveal"]();
      expect(revealed).toBe(true);
    });
  });

  test("quickAdd:parse and quickAdd:commit handle valid phrases, unparseable, and create_person", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const parsed = await svc["quickAdd:parse"]("Fix rounding bug tomorrow #risk !high @sam");
      expect(parsed.valid).toBe(true);
      expect(parsed.title).toBe("Fix rounding bug Sam Ortiz");
      expect(parsed.due).toBe("2026-11-26");
      expect(parsed.risk).toBe(true);
      expect(parsed.priority).toBe("high");
      expect(parsed.people).toEqual(["sam"]);

      // Rejects empty title as unparseable
      await expectInTheLoopError(svc["quickAdd:commit"]("#risk tomorrow"), "unparseable");

      // Rejects unresolved required ambiguity as unparseable without writing
      await expectInTheLoopError(svc["quickAdd:commit"]("Book 1:1 with @anna"), "unparseable");
      await expectInTheLoopError(
        svc["quickAdd:commit"]("#website-relaunch Review copy"),
        "unparseable",
      );

      // No #project is fine: the task lands in Triage
      const homeless = await svc["quickAdd:commit"]("Ask @bob about staging");
      expect(homeless.data.project).toBeUndefined();

      // Unknown @bob without choice keeps @bob in title and commits validly with default todo status
      const keptBob = await svc["quickAdd:commit"]("Ask @bob about staging #blocked #website");
      expect(keptBob.data.title).toBe("Ask @bob about staging");
      expect(keptBob.data.status).toBe("todo");
      expect(keptBob.data.blocked).toBe(true);
      expect(keptBob.data.people).toEqual([]);

      // Resolving unknown @bob with create_person creates people/bob.json first
      const withBob = await svc["quickAdd:commit"]("Ask @bob about taxes #website", {
        "@bob": { action: "create_person", name: "Bob", role: "Accountant" },
      });
      expect(withBob.data.title).toBe("Ask Bob about taxes");
      expect(withBob.data.people).toEqual(["bob"]);
      expect(store.getPerson("bob")?.data.name).toBe("Bob");
      expect(store.getPerson("bob")?.data.role).toBe("Accountant");

      // Creating another Bob picks unique slug "bob-2"
      const withBob2 = await svc["quickAdd:commit"]("Ask @bob2 about payroll #website", {
        "@bob2": { action: "create_person", name: "Bob" },
      });
      expect(withBob2.data.people).toEqual(["bob-2"]);
      expect(store.getPerson("bob-2")?.data.name).toBe("Bob");

      // Resolving ambiguous #website-relaunch + @anna
      const resolvedBoth = await svc["quickAdd:commit"](
        "#website-relaunch Review copy with @anna",
        {
          "#website-relaunch": { action: "project", slug: "website" },
          "@anna": { action: "person", slug: "anna-m" },
        },
      );
      expect(resolvedBoth.data.title).toBe("Review copy with Anna Meyer");
      expect(resolvedBoth.data.project).toBe("website");
      expect(resolvedBoth.data.people).toEqual(["anna-m"]);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("views:myDay, views:breadcrumbs, and day:clock return expected derived data", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const myDay = await svc["views:myDay"]();
      expect(myDay.today).toBe("2026-11-25");
      expect(myDay.orderedSections.map((s) => s.key)).toEqual([
        "overdue",
        "today",
        "inProgress",
        "waiting",
        "backlog",
      ]);
      expect(myDay.summary.totalOpen).toBe(15);

      const filtered = await svc["views:myDay"]({ risksOnly: true, person: "leo" });
      expect(filtered.summary.totalOpen).toBe(2);

      const crumbsDefault = await svc["views:breadcrumbs"]();
      expect(crumbsDefault).toEqual({
        date: "2026-11-24",
        items: [
          "Start in checkout.spec.ts: applyCoupon() fails on rounding",
          "PR #412 needs one more review from @sam",
        ],
        shutdownCompletedAt: "2026-11-24T17:04:00Z",
      });

      const crumbsEarlier = await svc["views:breadcrumbs"]("2026-11-24");
      expect(crumbsEarlier?.date).toBe("2026-11-23");

      await expectInTheLoopError(svc["views:breadcrumbs"]("2026-02-30"), "invalid");

      // fixedNow is 2026-11-25T10:30:00Z in Europe/London -> Deep work 09:00-11:30
      const clock = await svc["day:clock"]();
      expect(clock.today).toBe("2026-11-25");
      expect(clock.time).toBe("10:30");
      expect(clock.isWorkday).toBe(true);
      expect(clock.currentBlock?.name).toBe("Deep work");

      // Removing schedule.json falls back to defaultSchedule()
      rmSync(join(root, "schedule.json"));
      await store.reloadPath("schedule.json");
      const fallbackClock = await svc["day:clock"]();
      expect(fallbackClock.currentBlock?.name).toBe("Deep work");
    });
  });

  test("views:wall and views:initiativeSummary expose derived views", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const wall = await svc["views:wall"]({
        initiative: "website-relaunch",
        person: "priya",
        types: ["blocker", "task"],
      });
      expect(wall.map((i) => i.task.id)).toEqual(["t-f3g8sj", "t-m1z4ro"]);
      expect(wall.map((i) => i.type)).toEqual(["blocker", "task"]);

      const summary = await svc["views:initiativeSummary"]("website-relaunch");
      expect(summary.slug).toBe("website-relaunch");
      expect(summary.openTasks).toBe(8);
      expect(summary.overdue).toBe(2);
      expect(summary.openBlockers).toBe(1);

      await expectInTheLoopError(svc["views:initiativeSummary"]("no-such-initiative"), "not_found");
    });
  });

  test("people:delete(maya) interrupted after step 1 recovers cleanly on reopen and passes checkTree", async () => {
    await withTempCopy(async (root) => {
      let interrupted = false;
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (idx) => {
          if (idx === 1 && !interrupted) {
            interrupted = true;
            throw new Error("simulated crash after step 1");
          }
        },
      });
      const svc1 = createCoreService({ getStore: () => store1, clock: () => fixedNow });
      await expectRejectsMessage(svc1["people:delete"]("maya"), "simulated crash after step 1");

      // Reopen replays the pending intent log cleanly without user intervention
      const store2 = await DataStore.open(root);
      expect(store2.getBlockedIntents()).toEqual([]);
      expect(existsSync(join(root, "people/maya.json"))).toBe(false);
      expect(store2.getPerson("maya")).toBeUndefined();
      expect(
        store2.listTasks().some((t) => t.data.people.includes("maya") || t.data.waitingOn === "maya"),
      ).toBe(false);
      expect(store2.listRules().some((r) => r.data.task.people.includes("maya"))).toBe(false);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("meta:copyText and dayLog:list delegate to the host and list days with a day log", async () => {
    await withTempCopy(async (root) => {
      const currentTime = new Date("2026-11-25T10:30:00Z");
      const copied: string[] = [];
      const store = await DataStore.open(root);
      const svc = createCoreService({
        getStore: () => store,
        clock: () => currentTime,
        host: {
          copyText: async (text) => {
            copied.push(text);
          },
        },
      });

      // meta:copyText delegates to host callback
      await svc["meta:copyText"]("Yesterday:\n- Done");
      expect(copied).toEqual(["Yesterday:\n- Done"]);

      // dayLog:list returns dates with a day log + optional range filter
      expect(await svc["dayLog:list"]()).toEqual(["2026-11-24", "2026-11-23"]);
      expect(await svc["dayLog:list"]("2026-11-24", "2026-11-30")).toEqual(["2026-11-24"]);
      expect(await svc["dayLog:list"](undefined, "2026-11-23")).toEqual(["2026-11-23"]);
      await expectInTheLoopError(svc["dayLog:list"]("2026-11-31"), "invalid");

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("rules:list, rules:create, rules:update, rules:next, and schedule:run enforce schema, transitions, conflicts, and idempotency", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      // rules:list returns initial rules from data.example
      const initialRules = await svc["rules:list"]();
      expect(initialRules.length).toBe(4);
      expect(initialRules.map((r) => r.data.id).sort()).toEqual([
        "r-k2b8ys",
        "r-m4i6vo",
        "r-s7d3nq",
        "r-w9e2pl",
      ]);

      // rules:create rejects read-only fields
      for (const ro of [
        { id: "r-aaaaaa" },
        { createdAt: "2026-11-01T00:00:00Z" },
        { lastGeneratedFor: "2026-11-25" },
      ]) {
        await expectInTheLoopError(
          svc["rules:create"]({
            task: { title: "Bad RO" },
            frequency: "daily",
            interval: 1,
            startDate: "2026-11-25",
            ...ro,
          } as any),
          "invalid",
        );
      }

      // rules:create rejects invalid task references
      await expectInTheLoopError(
        svc["rules:create"]({
          task: { title: "Bad proj", project: "no-such-project" },
          frequency: "daily",
          interval: 1,
          startDate: "2026-11-25",
        }),
        "invalid",
      );
      await expectInTheLoopError(
        svc["rules:create"]({
          task: { title: "Bad init", initiative: "no-such-init" },
          frequency: "daily",
          interval: 1,
          startDate: "2026-11-25",
        }),
        "invalid",
      );
      await expectInTheLoopError(
        svc["rules:create"]({
          task: { title: "Bad person", people: ["nobody"] },
          frequency: "daily",
          interval: 1,
          startDate: "2026-11-25",
        }),
        "invalid",
      );

      // rules:create defaults + strips irrelevant frequency fields (weekdays on daily, dayOfMonth on weekly)
      const createdWeekly = await svc["rules:create"]({
        task: {
          title: "Team check-in",
          project: "website",
          initiative: "website-relaunch",
          people: ["maya"],
        },
        frequency: "weekly",
        interval: 1,
        weekdays: ["thu", "mon"],
        dayOfMonth: 15,
        startDate: "2026-11-26",
        endDate: "2026-12-31",
      });
      expect(createdWeekly.data.paused).toBe(false);
      expect(createdWeekly.data.task.priority).toBe("normal");
      expect(createdWeekly.data.task.risk).toBe(false);
      expect(createdWeekly.data.task.people).toEqual(["maya"]);
      expect(createdWeekly.data.dayOfMonth).toBeUndefined();
      expect(createdWeekly.data.weekdays).toEqual(["thu", "mon"]);
      expect(createdWeekly.data.endDate).toBe("2026-12-31");

      // rules:update rejects read-only keys including lastGeneratedFor
      for (const ro of [
        { id: "r-bbbbbb" },
        { createdAt: "2026-11-01T00:00:00Z" },
        { lastGeneratedFor: "2026-11-25" },
      ]) {
        await expectInTheLoopError(
          svc["rules:update"](createdWeekly.data.id, ro as any, createdWeekly.etag),
          "invalid",
        );
      }

      // rules:update rejects invalid references and nonexistent id
      await expectInTheLoopError(
        svc["rules:update"](
          createdWeekly.data.id,
          { task: { project: "missing-proj" } },
          createdWeekly.etag,
        ),
        "invalid",
      );
      await expectInTheLoopError(
        svc["rules:update"]("r-000000", { paused: true }, createdWeekly.etag),
        "not_found",
      );

      // rules:update pause & resume
      const paused = await svc["rules:update"](
        createdWeekly.data.id,
        { paused: true },
        createdWeekly.etag,
      );
      expect(paused.data.paused).toBe(true);

      // Stale etag throws conflict
      await expectInTheLoopError(
        svc["rules:update"](createdWeekly.data.id, { paused: false }, createdWeekly.etag),
        "conflict",
      );

      const resumed = await svc["rules:update"](
        createdWeekly.data.id,
        { paused: false },
        paused.etag,
      );
      expect(resumed.data.paused).toBe(false);

      // A project can be changed but not cleared
      await expectInTheLoopError(
        svc["rules:update"](createdWeekly.data.id, { task: { project: undefined } }, resumed.etag),
        "invalid",
      );

      // Transition weekly -> monthly (deletes weekdays, sets dayOfMonth), merge task & change project
      const asMonthly = await svc["rules:update"](
        createdWeekly.data.id,
        {
          frequency: "monthly",
          dayOfMonth: 31,
          task: { priority: "high", project: "personal" },
        },
        resumed.etag,
      );
      expect(asMonthly.data.frequency).toBe("monthly");
      expect(asMonthly.data.dayOfMonth).toBe(31);
      expect(asMonthly.data.weekdays).toBeUndefined();
      expect(asMonthly.data.task.priority).toBe("high");
      expect(asMonthly.data.task.project).toBe("personal");
      expect(asMonthly.data.task.initiative).toBe("website-relaunch");
      expect(asMonthly.data.task.title).toBe("Team check-in");

      // Transition monthly -> daily (deletes dayOfMonth), clear endDate via undefined
      const asDaily = await svc["rules:update"](
        createdWeekly.data.id,
        {
          frequency: "daily",
          endDate: undefined,
          task: { initiative: undefined },
        },
        asMonthly.etag,
      );
      expect(asDaily.data.frequency).toBe("daily");
      expect(asDaily.data.dayOfMonth).toBeUndefined();
      expect(asDaily.data.endDate).toBeUndefined();
      expect(asDaily.data.task.initiative).toBeUndefined();

      // rules:next returns descriptions and nextDate (null for paused r-k2b8ys)
      const nextList = await svc["rules:next"]();
      const pausedNext = nextList.find((n) => n.id === "r-k2b8ys");
      expect(pausedNext).toEqual({
        id: "r-k2b8ys",
        description: "Every 2 weeks on Sunday",
        nextDate: null,
      });
      const createdNext = nextList.find((n) => n.id === createdWeekly.data.id);
      expect(createdNext).toEqual({
        id: createdWeekly.data.id,
        description: "Every day",
        nextDate: "2026-11-26",
      });

      // Create a rule with startDate === today (2026-11-25) and run schedule:run twice
      const todayRule = await svc["rules:create"]({
        task: { project: "website", title: "Daily standup prep" },
        frequency: "daily",
        interval: 1,
        startDate: "2026-11-25",
      });

      const run1 = await svc["schedule:run"]();
      expect(run1.today).toBe("2026-11-25");
      expect(run1.created.length).toBe(1);
      expect(run1.marked).toEqual([]);

      const generatedTask = await svc["tasks:get"](run1.created[0]);
      expect(generatedTask.data.title).toBe("Daily standup prep");
      expect(generatedTask.data.status).toBe("todo");
      expect(generatedTask.data.recurringId).toBe(todayRule.data.id);
      expect(generatedTask.data.due).toBe("2026-11-25");

      const updatedTodayRule = store.getRule(todayRule.data.id)!;
      expect(updatedTodayRule.data.lastGeneratedFor).toBe("2026-11-25");

      // Second schedule:run on same day creates nothing
      const run2 = await svc["schedule:run"]();
      expect(run2.created).toEqual([]);
      expect(run2.marked).toEqual([]);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("dayLog:get and dayLog:save handle round-trip, conflict, and validation", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      // Missing date returns template with exists: false
      const missing = await svc["dayLog:get"]("2026-11-25");
      expect(missing.exists).toBe(false);
      expect(missing.etag).toBeUndefined();
      expect(missing.text).toContain("# Day log – 2026-11-25");

      // Save new day log for 2026-11-25
      const draftText = [
        "# Day log – 2026-11-25",
        "",
        "## Breadcrumbs for tomorrow",
        "- Follow up on PR #415",
        "",
      ].join("\n");
      const saved = await svc["dayLog:save"]("2026-11-25", draftText);
      expect(saved.exists).toBe(true);
      expect(typeof saved.etag).toBe("string");

      const reloaded = await svc["dayLog:get"]("2026-11-25");
      expect(reloaded.exists).toBe(true);
      expect(reloaded.text).toBe(draftText);
      expect(reloaded.etag).toBe(saved.etag);

      // Stale save throws conflict
      await expectInTheLoopError(
        svc["dayLog:save"]("2026-11-25", draftText + "x", "wrong-etag"),
        "conflict",
      );

      // Invalid date throws invalid
      await expectInTheLoopError(svc["dayLog:get"]("2026-02-30"), "invalid");

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("day:get, settings:get, settings:save (conflict & invalid), and settings:testNotification", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      let notifResult = { sent: true } as { sent: boolean; fallback?: string };
      const svc = createCoreService({
        getStore: () => store,
        clock: () => fixedNow,
        host: {
          testNotification: () => notifResult,
        },
      });

      // day:get returns existing day-state and null for missing
      const existingDay = await svc["day:get"]("2026-11-24");
      expect(existingDay).not.toBeNull();
      expect(existingDay?.data.focus.completed).toBe(4);
      expect(await svc["day:get"]("2026-11-25")).toBeNull();
      await expectInTheLoopError(svc["day:get"]("2026-02-30"), "invalid");

      // settings:get returns disk schedule with isDefault: false
      const got = await svc["settings:get"]();
      expect(got.isDefault).toBe(false);
      expect(got.schedule.etag.length > 0).toBe(true);
      expect(got.schedule.data.focusTimer.focusMinutes).toBe(25);

      // settings:save updates schedule and rejects stale etag and invalid schedules
      const modified = structuredClone(got.schedule.data);
      modified.focusTimer.focusMinutes = 30;
      const saved = await svc["settings:save"](modified, got.schedule.etag);
      expect(saved.data.focusTimer.focusMinutes).toBe(30);

      await expectInTheLoopError(
        svc["settings:save"](modified, got.schedule.etag),
        "conflict",
      );

      const overlapping = structuredClone(saved.data);
      overlapping.blocks = [
        { name: "A", type: "deep_work", start: "09:00", end: "11:00", notify: true },
        { name: "B", type: "communication", start: "10:00", end: "12:00", notify: true },
      ];
      await expectInTheLoopError(
        svc["settings:save"](overlapping, saved.etag),
        "invalid",
      );

      // settings:testNotification delegates to host and falls back when unconfigured
      expect(await svc["settings:testNotification"]()).toEqual({ sent: true });
      notifResult = { sent: false, fallback: "Notifications blocked by OS" };
      expect(await svc["settings:testNotification"]()).toEqual({
        sent: false,
        fallback: "Notifications blocked by OS",
      });

      const bareSvc = createCoreService({ getStore: () => store, clock: () => fixedNow });
      const fallback = await bareSvc["settings:testNotification"]();
      expect(fallback.sent).toBe(false);
      expect(typeof fallback.fallback).toBe("string");
    });

    // When schedule.json is missing, settings:get returns default with isDefault: true, and settings:save creates it
    await withTempCopy(async (root) => {
      unlinkSync(join(root, "schedule.json"));
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const got = await svc["settings:get"]();
      expect(got.isDefault).toBe(true);
      expect(got.schedule.data).toEqual(defaultSchedule());

      const saved = await svc["settings:save"](got.schedule.data);
      expect(saved.etag.length > 0).toBe(true);
      expect((await svc["settings:get"]()).isDefault).toBe(false);
    });
  });

  test("focus:* channels and reconcileFocusTimer drive transitions and midnight rollover", async () => {
    await withTempCopy(async (root) => {
      let currentNow = new Date("2026-11-25T10:00:00Z");
      const store = await DataStore.open(root);
      const focusEvents: FocusSnapshot[] = [];
      const svc = createCoreService({
        getStore: () => store,
        clock: () => currentNow,
        host: {
          onFocusChanged: (snap) => focusEvents.push(snap),
        },
      });

      // Idle initial state
      const idle = await svc["focus:state"]();
      expect(idle.status).toBe("idle");
      expect(idle.completed).toBe(0);
      expect(idle.sessionNumber).toBe(1);
      expect(idle.remainingSeconds).toBe(1500);
      expect(idle.date).toBe("2026-11-25");

      // Start -> cannot start again -> pause -> resume -> reset
      const started = await svc["focus:start"]();
      expect(started.status).toBe("running");
      expect(started.phase).toBe("focus");
      expect(focusEvents.length).toBe(1);
      await expectInTheLoopError(svc["focus:start"](), "invalid");

      currentNow = new Date("2026-11-25T10:10:00Z");
      const paused = await svc["focus:pause"]();
      expect(paused.status).toBe("paused");
      expect(paused.remainingSeconds).toBe(900);

      currentNow = new Date("2026-11-25T10:15:00Z");
      const resumed = await svc["focus:resume"]();
      expect(resumed.status).toBe("running");
      expect(resumed.endsAt).toBe("2026-11-25T10:30:00Z");

      const afterReset = await svc["focus:reset"]();
      expect(afterReset.status).toBe("idle");
      expect(afterReset.completed).toBe(0);

      // Start and let focus finish -> short break -> skip break
      await svc["focus:start"]();
      currentNow = new Date("2026-11-25T10:40:00Z");
      const reconciled = await reconcileFocusTimer(store, currentNow);
      expect(reconciled.event).toBe("focus_ended");
      expect(reconciled.snapshot.status).toBe("running");
      expect(reconciled.snapshot.phase).toBe("short_break");
      expect(reconciled.snapshot.completed).toBe(1);
      expect(reconciled.snapshot.sessionNumber).toBe(2);

      const skipped = await svc["focus:skip"]();
      expect(skipped.status).toBe("idle");
      expect(skipped.completed).toBe(1);
      expect(skipped.sessionNumber).toBe(2);

      // Skipping when idle rejects
      await expectInTheLoopError(svc["focus:skip"](), "invalid");

      // Midnight rollover: start at 2026-11-25T23:50:00Z (config timezone is America/New_York, UTC-5: 18:50 local).
      // Use Europe/London in config so 23:50 UTC is 23:50 local on 2026-11-25 and 00:20 UTC is 00:20 local on 2026-11-26.
      const cfg = store.getConfig()!;
      await store.saveConfig({ ...cfg.data, timezone: "Europe/London" }, cfg.etag);

      currentNow = new Date("2026-11-25T23:50:00Z");
      const preMidnight = await svc["focus:start"]();
      expect(preMidnight.date).toBe("2026-11-25");
      expect(preMidnight.endsAt).toBe("2026-11-26T00:15:00Z");

      // Advance past midnight & endsAt with fromRestart: true -> counts on 2026-11-25, no break starts
      currentNow = new Date("2026-11-26T00:20:00Z");
      const restartReconcile = await reconcileFocusTimer(store, currentNow, { fromRestart: true });
      expect(restartReconcile.event).toBe("focus_ended");
      expect(restartReconcile.snapshot.date).toBe("2026-11-26");
      expect(restartReconcile.snapshot.status).toBe("idle");
      expect(restartReconcile.snapshot.completed).toBe(0);

      const nov25 = await svc["day:get"]("2026-11-25");
      expect(nov25?.data.focus.completed).toBe(2);
      expect(nov25?.data.focus.session).toBeUndefined();
      expect(await svc["day:get"]("2026-11-26")).toBeNull();

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("meta:quit invokes host.quitApp and validateChannelArgs validates shutdown:* channels", async () => {
    expect(() => validateChannelArgs("meta:quit", [])).not.toThrow();
    expect(() => validateChannelArgs("meta:quit", ["x"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:state", [])).not.toThrow();
    expect(() => validateChannelArgs("shutdown:state", ["2026-11-26"])).not.toThrow();
    expect(() => validateChannelArgs("shutdown:state", ["bad-date"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:saveStep", [1])).not.toThrow();
    expect(() =>
      validateChannelArgs("shutdown:saveStep", [
        2,
        { checklist: { dayLog: true }, reviewed: ["t-k3j9x2"] },
      ]),
    ).not.toThrow();
    expect(() => validateChannelArgs("shutdown:saveStep", [0])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:saveStep", [5])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:saveStep", [1.5])).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("shutdown:saveStep", [1, { reviewed: ["not-a-task"] }]),
    ).toThrow(InTheLoopError);
    expect(() =>
      validateChannelArgs("shutdown:saveStep", [1, { unknownKey: true }]),
    ).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:complete", [])).not.toThrow();
    expect(() => validateChannelArgs("shutdown:complete", ["extra"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("shutdown:reopen", [])).not.toThrow();
    expect(() => validateChannelArgs("shutdown:reopen", ["extra"])).toThrow(InTheLoopError);

    let quitCalls = 0;
    const svc = createCoreService({
      getStore: () => undefined,
      host: {
        quitApp: () => {
          quitCalls++;
        },
      },
    });
    await svc["meta:quit"]();
    expect(quitCalls).toBe(1);
  });

  test("meta:answerClose passes a boolean answer to host.answerClose", async () => {
    expect(() => validateChannelArgs("meta:answerClose", [true])).not.toThrow();
    expect(() => validateChannelArgs("meta:answerClose", [false])).not.toThrow();
    expect(() => validateChannelArgs("meta:answerClose", [])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("meta:answerClose", ["yes"])).toThrow(InTheLoopError);
    expect(() => validateChannelArgs("meta:answerClose", [true, 1])).toThrow(InTheLoopError);

    const answers: boolean[] = [];
    const svc = createCoreService({
      getStore: () => undefined,
      host: {
        answerClose: (close) => {
          answers.push(close);
        },
      },
    });
    await svc["meta:answerClose"](true);
    await svc["meta:answerClose"](false);
    expect(answers).toEqual([true, false]);

    const bare = createCoreService({ getStore: () => undefined });
    await expect(bare["meta:answerClose"](true)).resolves.toBeUndefined();
  });

  test("shutdown:* channels and markShutdownPrompted manage state, risk sorting, validation, and lifecycle", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const cfg = store.getConfig()!;
      await store.saveConfig({ ...cfg.data, timezone: "Europe/London" }, cfg.etag);

      let currentNow = new Date("2026-11-26T16:50:00Z"); // Thursday inside shutdown block (16:45-17:00)
      const svc = createCoreService({
        getStore: () => store,
        clock: () => currentNow,
      });

      // Add a done risk task (must be excluded) and a critical open risk task (must sort first)
      await svc["tasks:create"]({ project: "website",
        title: "Done risk task",
        status: "done",
        priority: "high",
        risk: true,
      });
      const criticalRisk = await svc["tasks:create"]({ project: "website",
        title: "Critical open risk",
        status: "todo",
        priority: "high",
        risk: true,
        due: "2020-01-01",
      });

      // Initial shutdown:state defaults to today
      const initial = await svc["shutdown:state"]();
      expect(initial.date).toBe("2026-11-26");
      expect(initial.shutdownBlock).toEqual({
        start: "16:45",
        end: "17:00",
        name: "Shutdown ritual",
      });
      expect(initial.isLateBannerDue).toBe(true);
      expect(initial.riskTasks.length > 0).toBe(true);
      expect(initial.riskTasks.every((t) => t.data.status !== "done" && t.data.risk)).toBe(true);
      expect(initial.riskTasks[0].data.id).toBe(criticalRisk.data.id);
      const expectedSortedIds = [...initial.riskTasks]
        .sort((a, b) => compareMyDayTasks(a.data, b.data))
        .map((t) => t.data.id);
      expect(initial.riskTasks.map((t) => t.data.id)).toEqual(expectedSortedIds);

      // dueTasks includes open overdue & due-today tasks, excludes done and future tasks
      const dueToday = await svc["tasks:create"]({ project: "website",
        title: "Due today task",
        status: "todo",
        priority: "normal",
        due: "2026-11-26",
      });
      await svc["tasks:create"]({ project: "website",
        title: "Due future task",
        status: "todo",
        priority: "normal",
        due: "2026-11-27",
      });
      await svc["tasks:create"]({ project: "website",
        title: "Done due task",
        status: "done",
        priority: "normal",
        due: "2026-11-25",
      });
      const stateWithDue = await svc["shutdown:state"]();
      const dueIds = (stateWithDue.dueTasks ?? []).map((t) => t.data.id);
      expect(dueIds).toContain(criticalRisk.data.id);
      expect(dueIds).toContain(dueToday.data.id);
      expect((stateWithDue.dueTasks ?? []).every((t) => t.data.status !== "done" && t.data.due !== undefined && t.data.due <= "2026-11-26")).toBe(true);

      // Explicit past date returns that date's state with isLateBannerDue === false
      const past = await svc["shutdown:state"]("2026-11-24");
      expect(past.date).toBe("2026-11-24");
      expect(past.isLateBannerDue).toBe(false);
      await expectInTheLoopError(svc["shutdown:state"]("2026-99-99"), "invalid");

      // markShutdownPrompted sets promptedAt on today's day-state
      const prompted = await markShutdownPrompted(store, currentNow);
      expect(prompted.shutdown.promptedAt).toBe("2026-11-26T16:50:00Z");

      // saveStep merges checklist, deduplicates reviewed, rejects bad step/ids/timestamp
      const step1 = await svc["shutdown:saveStep"](1, {
        checklist: { reviewRisks: true },
        reviewed: [criticalRisk.data.id, criticalRisk.data.id],
      });
      expect(step1.etag).toBeDefined();
      expect(step1.dayState.shutdown.step).toBe(1);
      expect(step1.dayState.shutdown.checklist.reviewRisks).toBe(true);
      expect(step1.dayState.shutdown.reviewed).toEqual([criticalRisk.data.id]);
      expect(step1.dayState.shutdown.promptedAt).toBe("2026-11-26T16:50:00Z");
      expect(step1.summary.risksReviewed).toBe(1);

      const step3 = await svc["shutdown:saveStep"](3, {
        checklist: { dayLog: true, breadcrumbs: true },
      });
      expect(step3.dayState.shutdown.step).toBe(3);
      expect(step3.dayState.shutdown.checklist.reviewRisks).toBe(true);
      expect(step3.dayState.shutdown.checklist.dayLog).toBe(true);
      expect(step3.dayState.shutdown.checklist.breadcrumbs).toBe(true);
      expect("promoteTasks" in step3.dayState.shutdown.checklist).toBe(false);
      expect("tasksPromoted" in step3.summary).toBe(false);

      await expectInTheLoopError(svc["shutdown:saveStep"](4 as 3), "invalid");
      expect(() =>
        validateChannelArgs("shutdown:saveStep", [1, { checklist: { promoteTasks: true } }]),
      ).toThrow(InTheLoopError);

      await expectInTheLoopError(
        svc["shutdown:saveStep"](0 as 1),
        "invalid",
      );
      await expectInTheLoopError(
        svc["shutdown:saveStep"](1, { reviewed: ["bad-id"] }),
        "invalid",
      );
      expect(() => validateChannelArgs("shutdown:saveStep", [1, { promoted: ["t-k3j9x2"] }])).toThrow(
        InTheLoopError,
      );
      await expectInTheLoopError(
        svc["shutdown:saveStep"](1, { promptedAt: "not-a-timestamp" }),
        "invalid",
      );

      // Complete sets completedAt + step=3 and clears late banner
      currentNow = new Date("2026-11-26T16:55:00Z");
      const completed = await svc["shutdown:complete"]();
      expect(completed.dayState.shutdown.completedAt).toBe("2026-11-26T16:55:00Z");
      expect(completed.dayState.shutdown.step).toBe(3);
      expect(completed.isLateBannerDue).toBe(false);

      // Reopen clears completedAt and restores late banner
      currentNow = new Date("2026-11-26T17:05:00Z");
      const reopened = await svc["shutdown:reopen"]();
      expect(reopened.dayState.shutdown.completedAt).toBeUndefined();
      expect(reopened.isLateBannerDue).toBe(true);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("task dependencies: create, update, cycle rejection, empty omission, and delete cleanup", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      // Seed dataset has t-a5k8wi depending on t-f3g8sj
      const seedDependent = await svc["tasks:get"]("t-a5k8wi");
      expect(seedDependent.data.dependsOn).toEqual(["t-f3g8sj"]);

      // Creating a task with valid dependsOn persists it; empty array omits the key
      const taskA = await svc["tasks:create"]({ project: "website", title: "Step A", dependsOn: [] });
      expect(taskA.data.dependsOn).toBeUndefined();
      expect("dependsOn" in JSON.parse(readFileSync(join(root, `tasks/${taskA.data.id}.json`), "utf8"))).toBe(false);

      const taskB = await svc["tasks:create"]({ project: "website", title: "Step B", dependsOn: [taskA.data.id] });
      expect(taskB.data.dependsOn).toEqual([taskA.data.id]);

      const taskC = await svc["tasks:create"]({ project: "website", title: "Step C", dependsOn: [taskB.data.id] });
      expect(taskC.data.dependsOn).toEqual([taskB.data.id]);

      // Rejects unknown task id on create
      await expectInTheLoopError(
        svc["tasks:create"]({ project: "website", title: "Bad dep", dependsOn: ["t-000000"] }),
        "invalid",
      );

      // Rejects self-dependency on update
      await expectInTheLoopError(
        svc["tasks:update"](taskA.data.id, { dependsOn: [taskA.data.id] }, taskA.etag),
        "invalid",
      );

      // Rejects 3-node circular dependency (A -> C -> B -> A)
      await expectInTheLoopError(
        svc["tasks:update"](taskA.data.id, { dependsOn: [taskC.data.id] }, taskA.etag),
        "invalid",
      );

      // Rejects 2-node circular dependency (A -> B -> A)
      await expectInTheLoopError(
        svc["tasks:update"](taskA.data.id, { dependsOn: [taskB.data.id] }, taskA.etag),
        "invalid",
      );

      // IPC argument validation rejects malformed dependsOn
      expect(() => validateChannelArgs("tasks:create", [{ title: "X", dependsOn: ["bad"] }])).toThrow();
      expect(() => validateChannelArgs("tasks:update", [taskA.data.id, { dependsOn: "t-123456" }, taskA.etag])).toThrow();

      // Updating dependsOn to empty array omits the key cleanly
      const taskB2 = await svc["tasks:update"](taskB.data.id, { dependsOn: [taskA.data.id, "t-f3g8sj"] }, taskB.etag);
      expect(taskB2.data.dependsOn).toEqual([taskA.data.id, "t-f3g8sj"]);

      // Deleting taskA removes taskA from taskB's dependsOn (keeping t-f3g8sj), and deleting taskB clears taskC's dependsOn completely
      await svc["tasks:remove"](taskA.data.id, taskA.etag);
      const afterRemoveA = await svc["tasks:get"](taskB.data.id);
      expect(afterRemoveA.data.dependsOn).toEqual(["t-f3g8sj"]);

      await svc["tasks:remove"](taskB.data.id, afterRemoveA.etag);
      const afterRemoveB = await svc["tasks:get"](taskC.data.id);
      expect(afterRemoveB.data.dependsOn).toBeUndefined();
      expect("dependsOn" in JSON.parse(readFileSync(join(root, `tasks/${taskC.data.id}.json`), "utf8"))).toBe(false);

      // Clearing remaining dependsOn via update omits key
      const cleared = await svc["tasks:update"](
        seedDependent.data.id,
        { dependsOn: [] },
        seedDependent.etag,
      );
      expect(cleared.data.dependsOn).toBeUndefined();

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
    });
  });
});
