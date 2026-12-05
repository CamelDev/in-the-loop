import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  ClockSnapshot,
  EventMap,
  FocusSnapshot,
  MetaInfo,
  MyDayView,
  ShutdownStateResult,
  ThemeMode,
  ThemeState,
  InTheLoopApi,
} from "../src/renderer/src/api/types.ts";

const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { queryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { App } = await import("../src/renderer/src/App.tsx");

function installThemeTestApi(initial: ThemeState = { mode: "auto", resolved: "day" }) {
  let currentTheme = initial;
  const listeners = new Map<keyof EventMap, Set<(payload: unknown) => void>>();

  const meta: MetaInfo = {
    dataPath: "/tmp/intheloop-theme",
    today: "2026-11-25",
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
    config: { schemaVersion: 1, timezone: "UTC" },
  };
  const clock: ClockSnapshot = {
    today: "2026-11-25",
    time: "10:00",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: null,
    nextBlock: null,
  };
  const focus: FocusSnapshot = {
    date: "2026-11-25",
    phase: null,
    status: "idle",
    completed: 0,
    remainingSeconds: 1500,
    sessionNumber: 1,
    longBreakAfter: 4,
  };
  const shutdown: ShutdownStateResult = {
    date: "2026-11-25",
    dayState: {
      schemaVersion: 1,
      date: "2026-11-25",
      updatedAt: "2026-11-25T10:00:00Z",
      focus: { completed: 0 },
      shutdown: {
        checklist: {
          reviewRisks: false,
          dayLog: false,
          breadcrumbs: false,
        },
      },
    },
    summary: {
      tasksDone: 0,
      tasksForNextWorkday: 0,
      risksReviewed: 0,
      focusSessions: 0,
      breadcrumbCount: 0,
      nextWorkdayDate: "2026-11-26",
    },
    riskTasks: [],
    shutdownBlock: null,
    isLateBannerDue: false,
  };
  const myDay: MyDayView = {
    today: "2026-11-25",
    sections: {
      overdue: [],
      today: [],
      inProgress: [],
      waiting: [],
      backlog: [],
    },
    orderedSections: [],
    openBlockers: [],
    summary: {
      totalOpen: 0,
      triage: 0,
      overdue: 0,
      today: 0,
      inProgress: 0,
      waiting: 0,
      backlog: 0,
      risks: 0,
      openBlockers: 0,
    },
  };

  const getTheme = mock(async () => currentTheme);
  const setTheme = mock(async (mode: ThemeMode): Promise<ThemeState> => {
    currentTheme = {
      mode,
      resolved: mode === "night" ? "night" : "day",
    };
    return currentTheme;
  });

  (window as unknown as { intheloop: InTheLoopApi }).intheloop = {
    meta: { get: async () => meta },
    day: { clock: async () => clock },
    focus: { state: async () => focus },
    shutdown: { state: async () => shutdown },
    views: {
      myDay: async () => myDay,
      breadcrumbs: async () => null,
    },
    people: { list: async () => [] },
    projects: { list: async () => [] },
    initiatives: { list: async () => [] },
    rules: { list: async () => [] },
    theme: {
      get: getTheme,
      set: setTheme,
    },
    events: {
      on<K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void) {
        let set = listeners.get(name);
        if (!set) {
          set = new Set();
          listeners.set(name, set);
        }
        const wrapped = handler as (payload: unknown) => void;
        set.add(wrapped);
        return () => {
          set?.delete(wrapped);
        };
      },
    },
  } as unknown as InTheLoopApi;

  return {
    getTheme,
    setTheme,
    emit<K extends keyof EventMap>(name: K, payload: EventMap[K]) {
      for (const fn of listeners.get(name) ?? []) {
        fn(payload);
      }
    },
  };
}

afterEach(() => {
  cleanup();
  queryClient.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themeMode;
});

describe("ThemeSwitcher and theme synchronization", () => {
  test("places theme button beside Settings, switches Day/Night/Auto, handles Escape, and reacts to theme IPC events", async () => {
    const api = installThemeTestApi({ mode: "auto", resolved: "day" });

    render(<App />);

    const trigger = await screen.findByRole("button", { name: "Theme: Auto" });
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(trigger.closest(".nav-bottom-row")).toBe(settingsLink.closest(".nav-bottom-row"));

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("day");
      expect(document.documentElement.dataset.themeMode).toBe("auto");
    });

    // Open menu and check options
    fireEvent.click(trigger);
    const dayOpt = screen.getByRole("menuitemradio", { name: /Day/i });
    const nightOpt = screen.getByRole("menuitemradio", { name: /Night/i });
    const autoOpt = screen.getByRole("menuitemradio", { name: /Auto/i });
    expect(autoOpt.getAttribute("aria-checked")).toBe("true");
    expect(dayOpt.getAttribute("aria-checked")).toBe("false");
    expect(nightOpt.getAttribute("aria-checked")).toBe("false");

    // Switch to Night
    fireEvent.click(nightOpt);
    await waitFor(() => {
      expect(api.setTheme.mock.calls).toEqual([["night"]]);
      expect(document.documentElement.dataset.theme).toBe("night");
      expect(document.documentElement.dataset.themeMode).toBe("night");
    });
    expect(screen.queryByRole("menu", { name: "Theme" })).toBeNull();
    expect(screen.getByRole("button", { name: "Theme: Night" })).toBeTruthy();

    // Open menu and switch to Day
    fireEvent.click(screen.getByRole("button", { name: "Theme: Night" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Day/i }));
    await waitFor(() => {
      expect(api.setTheme.mock.calls).toEqual([["night"], ["day"]]);
      expect(document.documentElement.dataset.theme).toBe("day");
      expect(document.documentElement.dataset.themeMode).toBe("day");
    });

    // Switch back to Auto, then receive an OS-driven theme IPC event
    fireEvent.click(screen.getByRole("button", { name: "Theme: Day" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Auto/i }));
    await waitFor(() => {
      expect(api.setTheme.mock.calls).toEqual([["night"], ["day"], ["auto"]]);
      expect(document.documentElement.dataset.themeMode).toBe("auto");
    });

    act(() => {
      api.emit("theme", { mode: "auto", resolved: "night" });
    });
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("night");
      expect(document.documentElement.dataset.themeMode).toBe("auto");
    });

    // Open menu and close with Escape, restoring focus to trigger
    const autoTrigger = screen.getByRole("button", { name: "Theme: Auto" });
    fireEvent.click(autoTrigger);
    expect(screen.getByRole("menu", { name: "Theme" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Theme" })).toBeNull();
    expect(document.activeElement).toBe(autoTrigger);
  });
});
