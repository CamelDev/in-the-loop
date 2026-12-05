import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DataStore,
  defaultSchedule,
  emptyDayState,
  startFocus,
  type FocusSnapshot,
  type Schedule,
} from "@intheloop/core";
import { FocusDriver } from "../src/main/focus-driver.ts";
import {
  AppNotifier,
  registerWindowsAppUserModelId,
  type CreateNotificationOptions,
  type NoticePayload,
} from "../src/main/notifier.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

describe("AppNotifier", () => {
  test("sends silent OS toast and emits chime notice for block start without leaking task details", () => {
    const schedule = defaultSchedule();
    const created: { opts: CreateNotificationOptions; handlers: Record<string, () => void>; shown: boolean }[] = [];
    const notices: NoticePayload[] = [];
    let focusCalls = 0;
    let shutdownCalls = 0;

    const notifier = new AppNotifier({
      iconPath: "C:\\app\\resources\\icon.png",
      isSupported: () => true,
      createNotification: (opts) => {
        const entry = { opts, handlers: {} as Record<string, () => void>, shown: false };
        created.push(entry);
        return {
          on(event, listener) {
            entry.handlers[event] = listener;
          },
          show() {
            entry.shown = true;
          },
        };
      },
      getSchedule: () => schedule,
      onNotice: (n) => notices.push(n),
      onFocusWindow: () => {
        focusCalls++;
      },
      onShutdownClick: () => {
        shutdownCalls++;
      },
    });

    const res = notifier.notifyBlockStart({ name: "Deep work", end: "11:30", type: "deep_work" });
    expect(res).toEqual({ sent: true });
    expect(created.length).toBe(1);
    expect(created[0].shown).toBe(true);
    expect(created[0].opts.silent).toBe(true);
    expect(created[0].opts.icon).toBe("C:\\app\\resources\\icon.png");
    expect(created[0].opts.title).toBe("Deep work");
    expect(created[0].opts.body).toBe("Until 11:30");
    expect(notices).toEqual([
      { message: "Deep work until 11:30", playSound: true, kind: "block" },
    ]);

    created[0].handlers["click"]();
    expect(focusCalls).toBe(1);
    expect(shutdownCalls).toBe(0);

    notifier.notifyShutdown();
    expect(created.length).toBe(2);
    expect(created[1].opts.title).toBe("Shutdown ritual");
    expect(created[1].opts.body).toBe("Time to wrap up your workday");
    created[1].handlers["click"]();
    expect(focusCalls).toBe(2);
    expect(shutdownCalls).toBe(1);

    notifier.notifyTaskAddedViaApi(1, "rest");
    expect(created[2].opts.title).toBe("New task added");
    expect(created[2].opts.body).toBe("Added via API");
    expect(created[2].opts.icon).toBe("C:\\app\\resources\\icon.png");

    notifier.notifyTaskAddedViaApi(3, "mcp");
    expect(created[3].opts.title).toBe("3 new tasks added");
    expect(created[3].opts.body).toBe("Added via MCP");

    notifier.notifyFocusEnded("short_break");
    expect(created[4].opts.title).toBe("Focus session complete");
    expect(created[4].opts.body).toBe("Time for a short break");

    notifier.notifyBreakEnded();
    expect(created[5].opts.title).toBe("Break ended");
    expect(created[5].opts.body).toBe("Ready for the next focus session");

    notifier.sendTestNotification();
    expect(created[6].opts.title).toBe("Test notification");
    expect(created[6].opts.body).toBe("InTheLoop notifications are working");
  });

  test("registerWindowsAppUserModelId writes DisplayName and IconUri on win32 only", () => {
    const calls: string[][] = [];
    registerWindowsAppUserModelId({
      appId: "com.intheloop.desktop",
      displayName: "InTheLoop",
      iconPath: "C:\\app\\resources\\icon.png",
      platform: "darwin",
      runReg: (args) => calls.push(args),
    });
    expect(calls).toEqual([]);

    registerWindowsAppUserModelId({
      appId: "com.intheloop.desktop",
      displayName: "InTheLoop",
      iconPath: "C:\\app\\resources\\icon.png",
      platform: "win32",
      runReg: (args) => calls.push(args),
    });
    expect(calls).toEqual([
      [
        "add",
        "HKCU\\Software\\Classes\\AppUserModelId\\com.intheloop.desktop",
        "/v",
        "DisplayName",
        "/t",
        "REG_SZ",
        "/d",
        "InTheLoop",
        "/f",
      ],
      [
        "add",
        "HKCU\\Software\\Classes\\AppUserModelId\\com.intheloop.desktop",
        "/v",
        "IconUri",
        "/t",
        "REG_SZ",
        "/d",
        "C:\\app\\resources\\icon.png",
        "/f",
      ],
    ]);
  });

  test("falls back cleanly to notice when Notification.isSupported() is false or show() throws", () => {
    const schedule = defaultSchedule();
    const notices: NoticePayload[] = [];

    const unsupportedNotifier = new AppNotifier({
      isSupported: () => false,
      getSchedule: () => schedule,
      onNotice: (n) => notices.push(n),
      onFocusWindow: () => {},
    });

    const r1 = unsupportedNotifier.notifyFocusEnded("short_break");
    expect(r1).toEqual({
      sent: false,
      fallback: "Focus session complete — time for a short break",
    });
    expect(notices[0]).toEqual({
      message: "Focus session complete — time for a short break",
      playSound: true,
      kind: "focus",
      fallback: true,
    });

    const throwingNotifier = new AppNotifier({
      isSupported: () => true,
      createNotification: () => ({
        on() {},
        show() {
          throw new Error("Notification permission denied");
        },
      }),
      getSchedule: () => ({
        ...schedule,
        notifications: { ...schedule.notifications, sound: false },
      }),
      onNotice: (n) => notices.push(n),
      onFocusWindow: () => {},
    });

    const r2 = throwingNotifier.sendTestNotification();
    expect(r2).toEqual({
      sent: false,
      fallback: "InTheLoop notifications are working",
    });
    expect(notices[1]).toEqual({
      message: "InTheLoop notifications are working",
      playSound: false,
      kind: "test",
      fallback: true,
    });
  });

  test("respects notifications.enabled=false except for sendTestNotification()", () => {
    const schedule: Schedule = {
      ...defaultSchedule(),
      notifications: { enabled: false, sound: true, openShutdownRitual: true },
    };
    let createdCount = 0;
    const notices: NoticePayload[] = [];

    const notifier = new AppNotifier({
      isSupported: () => true,
      createNotification: () => {
        createdCount++;
        return { on() {}, show() {} };
      },
      getSchedule: () => schedule,
      onNotice: (n) => notices.push(n),
      onFocusWindow: () => {},
    });

    expect(notifier.notifyBlockStart({ name: "Deep work", end: "11:30" })).toEqual({ sent: false });
    expect(notifier.notifyFocusEnded("short_break")).toEqual({ sent: false });
    expect(notifier.notifyBreakEnded()).toEqual({ sent: false });
    expect(notifier.notifyShutdown()).toEqual({ sent: false });
    expect(createdCount).toBe(0);
    expect(notices).toEqual([]);

    expect(notifier.sendTestNotification()).toEqual({ sent: true });
    expect(createdCount).toBe(1);
    expect(notices.length).toBe(1);
  });
});

describe("FocusDriver", () => {
  test("reconcileOnStartup finishes expired focus without starting a break and tick only writes when due", async () => {
    const root = mkdtempSync(join(tmpdir(), "um2-focus-driver-"));
    cpSync(EXAMPLE, root, { recursive: true });

    try {
      const store = await DataStore.open(root);
      const schedule = store.getSchedule()?.data ?? defaultSchedule();
      // Start a 25m focus session at 2026-11-25T10:00:00Z (endsAt 10:25:00Z)
      const startedAt = new Date("2026-11-25T10:00:00Z");
      const activeDay = startFocus(emptyDayState("2026-11-25", startedAt), schedule.focusTimer, startedAt);
      await store.saveDayState("2026-11-25", activeDay);

      const dayStatePath = join(root, "journal", "2026", "11", "25", "day-state.json");
      const beforeTickRaw = readFileSync(dayStatePath, "utf8");

      let now = new Date("2026-11-25T10:10:00Z");
      const focusEvents: FocusSnapshot[] = [];
      let focusEndedCount = 0;
      let breakEndedCount = 0;

      const driver = new FocusDriver({
        getStore: () => store,
        clock: () => now,
        onFocus: (s) => focusEvents.push(s),
        onFocusEnded: () => {
          focusEndedCount++;
        },
        onBreakEnded: () => {
          breakEndedCount++;
        },
      });

      // Before deadline: tick must not write day-state.json or emit events
      await driver.tick();
      expect(readFileSync(dayStatePath, "utf8")).toBe(beforeTickRaw);
      expect(focusEvents).toEqual([]);

      // Past deadline: tick finishes focus, starts short_break, emits onFocus + onFocusEnded
      now = new Date("2026-11-25T10:25:00Z");
      await driver.tick();
      expect(focusEvents.length).toBe(1);
      expect(focusEvents[0].status).toBe("running");
      expect(focusEvents[0].phase).toBe("short_break");
      expect(focusEvents[0].completed).toBe(1);
      expect(focusEndedCount).toBe(1);
      expect(breakEndedCount).toBe(0);

      // Past break deadline: tick clears session, emits onFocus + onBreakEnded
      now = new Date("2026-11-25T10:30:00Z");
      await driver.tick();
      expect(focusEvents.length).toBe(2);
      expect(focusEvents[1].status).toBe("idle");
      expect(focusEvents[1].phase).toBeNull();
      expect(breakEndedCount).toBe(1);

      // Startup with expired focus: reconcileOnStartup completes without starting break
      const restartStart = new Date("2026-11-25T11:00:00Z");
      const latestEntry = store.getDayState("2026-11-25")!;
      const restartedDay = startFocus(latestEntry.data, schedule.focusTimer, restartStart);
      await store.saveDayState("2026-11-25", restartedDay, latestEntry.etag);

      now = new Date("2026-11-25T11:40:00Z");
      const startupSnap = await driver.reconcileOnStartup();
      expect(startupSnap?.status).toBe("idle");
      expect(startupSnap?.phase).toBeNull();
      expect(startupSnap?.completed).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
