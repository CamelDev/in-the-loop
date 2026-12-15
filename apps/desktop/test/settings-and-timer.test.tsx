import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { defaultSchedule, InTheLoopError } from "@intheloop/core";
import type {
  ClockSnapshot,
  Config,
  CoreNoticeEvent,
  EventMap,
  FocusSnapshot,
  MetaInfo,
  Schedule,
  SettingsGetResult,
  TestNotificationResult,
  InTheLoopApi,
  UpdateConfigPatch,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { act, cleanup, fireEvent, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { useNoticeBanner } = await import("../src/renderer/src/api/queries.ts");
const { useAppEvents } = await import("../src/renderer/src/api/useAppEvents.ts");
const { TimeGuardianBar } = await import(
  "../src/renderer/src/components/TimeGuardianBar.tsx"
);
const { SettingsScreen } = await import(
  "../src/renderer/src/screens/SettingsScreen.tsx"
);

const TODAY = "2026-11-25";

function createMockApi(overrides?: {
  settingsGet?: InTheLoopApi["settings"]["get"];
  settingsSave?: InTheLoopApi["settings"]["save"];
  testNotification?: InTheLoopApi["settings"]["testNotification"];
  updateConfig?: InTheLoopApi["meta"]["updateConfig"];
  chooseDataFolder?: InTheLoopApi["meta"]["chooseDataFolder"];
  reveal?: InTheLoopApi["meta"]["reveal"];
  validate?: InTheLoopApi["meta"]["validate"];
  focusStart?: InTheLoopApi["focus"]["start"];
  focusPause?: InTheLoopApi["focus"]["pause"];
  focusResume?: InTheLoopApi["focus"]["resume"];
  focusReset?: InTheLoopApi["focus"]["reset"];
  focusSkip?: InTheLoopApi["focus"]["skip"];
  apiServer?: InTheLoopApi["apiServer"];
  copyText?: InTheLoopApi["meta"]["copyText"];
  onNoticeEmit?: (fn: (payload: CoreNoticeEvent) => void) => void;
}): InTheLoopApi {
  const schedule = defaultSchedule();
  const defaultMeta: MetaInfo = {
    config: { schemaVersion: 1, timezone: "Europe/Warsaw", displayName: "Alex" },
    configEtag: "etag-cfg-1",
    dataPath: "/mock/data-folder",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
  };

  const defaultClock: ClockSnapshot = {
    today: TODAY,
    time: "10:15",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: {
      name: "Deep work",
      type: "deep_work",
      start: "09:00",
      end: "11:30",
      notify: true,
      progress: 0.5,
      minutesLeft: 75,
    },
    nextBlock: {
      name: "Inbox and messages",
      type: "communication",
      start: "11:30",
      end: "12:00",
      notify: true,
    },
  };

  const idleFocus: FocusSnapshot = {
    status: "idle",
    phase: null,
    completed: 0,
    sessionNumber: 1,
    longBreakAfter: 4,
    remainingSeconds: 1500,
    date: TODAY,
  };

  return {
    meta: {
      get: mock(async () => defaultMeta),
      updateConfig:
        overrides?.updateConfig ??
        mock(async (patch: UpdateConfigPatch, etag: string): Promise<WithEtag<Config>> => ({
          data: {
            schemaVersion: 1,
            timezone: patch.timezone ?? "Europe/Warsaw",
            ...(patch.displayName ? { displayName: patch.displayName } : {}),
          },
          etag: `${etag}-next`,
        })),
      problems: mock(async () => ({ problems: [], blockedIntents: [] })),
      fixFormat: mock(async () => undefined),
      assignProject: mock(async () => undefined),
      chooseDataFolder: overrides?.chooseDataFolder ?? mock(async () => ({ changed: false })),
      createDataFolder: mock(async () => ({ changed: false })),
      repairDataFolder: mock(async () => ({ changed: false, created: [] })),
      reveal: overrides?.reveal ?? mock(async () => undefined),
      validate:
        overrides?.validate ??
        mock(async () => ({ filesChecked: 12, errors: 0, warnings: 1, problems: [] })),
      retryIntent: mock(async () => undefined),
      discardIntent: mock(async () => undefined),
      copyText: mock(async () => undefined),
      quit: mock(async () => undefined),
      answerClose: mock(async () => {}),
    },
    tasks: {
      list: mock(async () => []),
      get: mock(async () => {
        throw new Error("not implemented");
      }),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      remove: mock(async () => undefined),
      complete: mock(async () => {
        throw new Error("not implemented");
      }),
      reopen: mock(async () => {
        throw new Error("not implemented");
      }),
      move: mock(async () => {
        throw new Error("not implemented");
      }),
      quickMove: mock(async () => {
        throw new Error("not implemented");
      }),
      note: {
        get: mock(async () => ({ text: "", exists: false })),
        save: mock(async () => ({ text: "", exists: true, etag: "md-1" })),
      },
    },
    people: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    initiatives: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    projects: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    quickAdd: {
      parse: mock(async () => {
        throw new Error("not implemented");
      }),
      commit: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    views: {
      myDay: mock(async () => {
        throw new Error("not implemented");
      }),
      wall: mock(async () => []),
      initiativeSummary: mock(async () => {
        throw new Error("not implemented");
      }),
      breadcrumbs: mock(async () => null),
    },
    day: {
      get: mock(async () => null),
      clock: mock(async () => defaultClock),
    },
    settings: {
      get:
        overrides?.settingsGet ??
        mock(async (): Promise<SettingsGetResult> => ({
          schedule: { data: structuredClone(schedule), etag: "sched-etag-1" },
          isDefault: false,
        })),
      save:
        overrides?.settingsSave ??
        mock(async (next: Schedule): Promise<WithEtag<Schedule>> => ({
          data: next,
          etag: "sched-etag-2",
        })),
      testNotification:
        overrides?.testNotification ??
        mock(async (): Promise<TestNotificationResult> => ({ sent: true })),
    },
    theme: {
      get: mock(async () => ({ mode: "auto" as const, resolved: "day" as const })),
      set: mock(async (mode) => ({ mode, resolved: mode === "night" ? ("night" as const) : ("day" as const) })),
    },
    workspaces: {
      list: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data-folder" })),
      switch: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data-folder" })),
      addExisting: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data-folder" } })),
      create: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data-folder" } })),
      rename: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data-folder" })),
      remove: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data-folder" })),
      reveal: mock(async () => undefined),
    },
    apiServer: overrides?.apiServer,
    focus: {
      state: mock(async () => idleFocus),
      start: overrides?.focusStart ?? mock(async () => idleFocus),
      pause: overrides?.focusPause ?? mock(async () => idleFocus),
      resume: overrides?.focusResume ?? mock(async () => idleFocus),
      reset: overrides?.focusReset ?? mock(async () => idleFocus),
      skip: overrides?.focusSkip ?? mock(async () => idleFocus),
    },
    rules: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      next: mock(async () => []),
    },
    schedule: {
      run: mock(async () => ({ today: TODAY, created: [], marked: [] })),
    },
    dayLog: {
      list: mock(async () => [] as string[]),
      get: mock(async (date: string) => ({
        exists: false,
        date,
        text: "",
      })),
      save: mock(async (_date: string, text: string) => ({ exists: true, text, etag: "bd-1" })),
    },
    shutdown: {
      state: mock(async () => ({
        date: "2026-11-25",
        dayState: {
          date: "2026-11-25",
          focus: { completed: 0 },
          shutdown: {
            checklist: {
              reviewRisks: false,
              dayLog: false,
              breadcrumbs: false,
            },
          },
          createdAt: "2026-11-25T09:00:00Z",
          updatedAt: "2026-11-25T09:00:00Z",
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
        shutdownBlock: { start: "16:45", end: "17:00", name: "Shutdown ritual" },
        isLateBannerDue: false,
      })),
      saveStep: mock(async () => {
        throw new Error("not implemented");
      }),
      complete: mock(async () => {
        throw new Error("not implemented");
      }),
      reopen: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    events: {
      on: mock(<K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void) => {
        if (name === "notice" && overrides?.onNoticeEmit) {
          overrides.onNoticeEmit(handler as unknown as (payload: CoreNoticeEvent) => void);
        }
        return () => {};
      }),
    },
  };
}

function renderSettings(initialPath = "/settings") {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/settings/:tab?" element={<SettingsScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("TimeGuardianBar focus timer and notice fallback", () => {
  test("supports Start, Pause, Resume, Reset, and Skip across idle, focus, and break states", async () => {
    const startMock = mock(async () => ({
      status: "running" as const,
      phase: "focus" as const,
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      endsAt: new Date(Date.now() + 25 * 60_000).toISOString(),
      remainingSeconds: 1500,
      date: TODAY,
    }));
    const pauseMock = mock(async () => ({
      status: "paused" as const,
      phase: "focus" as const,
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      remainingSeconds: 1122,
      date: TODAY,
    }));
    const resumeMock = mock(async () => ({
      status: "running" as const,
      phase: "focus" as const,
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      endsAt: new Date(Date.now() + 1122 * 1000).toISOString(),
      remainingSeconds: 1122,
      date: TODAY,
    }));
    const resetMock = mock(async () => ({
      status: "idle" as const,
      phase: null,
      completed: 0,
      sessionNumber: 1,
      longBreakAfter: 4,
      remainingSeconds: 1500,
      date: TODAY,
    }));
    const skipMock = mock(async () => ({
      status: "idle" as const,
      phase: null,
      completed: 1,
      sessionNumber: 2,
      longBreakAfter: 4,
      remainingSeconds: 1500,
      date: TODAY,
    }));

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      focusStart: startMock,
      focusPause: pauseMock,
      focusResume: resumeMock,
      focusReset: resetMock,
      focusSkip: skipMock,
    });

    const clock: ClockSnapshot = {
      today: TODAY,
      time: "10:15",
      isWorkday: true,
      nextWorkday: "2026-11-26",
      currentBlock: null,
      nextBlock: null,
    };

    const view = render(
      <TimeGuardianBar
        clock={clock}
        focus={{
          status: "idle",
          phase: null,
          completed: 0,
          sessionNumber: 1,
          longBreakAfter: 4,
          remainingSeconds: 1500,
          date: TODAY,
        }}
      />,
    );

    expect(view.getByRole("timer", { name: "Focus timer" })).toBeTruthy();
    expect(view.getByText("Ready · 0 done today")).toBeTruthy();
    expect(view.getByText("25:00")).toBeTruthy();
    const liveEl = view.container.querySelector('[aria-live="polite"]');
    expect(liveEl?.textContent).toBe("Ready · 0 done today");

    fireEvent.click(view.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(startMock.mock.calls.length).toBe(1));

    // Running focus
    view.rerender(
      <TimeGuardianBar
        clock={clock}
        focus={{
          status: "running",
          phase: "focus",
          completed: 1,
          sessionNumber: 2,
          longBreakAfter: 4,
          endsAt: new Date(Date.now() + 18 * 60_000 + 42_000).toISOString(),
          remainingSeconds: 1122,
          date: TODAY,
        }}
      />,
    );
    expect(view.getByText("Focus · session 2 of 4 · 1 done today")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(pauseMock.mock.calls.length).toBe(1));

    // Paused focus
    view.rerender(
      <TimeGuardianBar
        clock={clock}
        focus={{
          status: "paused",
          phase: "focus",
          completed: 1,
          sessionNumber: 2,
          longBreakAfter: 4,
          remainingSeconds: 605,
          date: TODAY,
        }}
      />,
    );
    expect(view.getByText("10:05")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(resumeMock.mock.calls.length).toBe(1));

    fireEvent.click(view.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(resetMock.mock.calls.length).toBe(1));

    // Break state shows Skip
    view.rerender(
      <TimeGuardianBar
        clock={clock}
        focus={{
          status: "running",
          phase: "short_break",
          completed: 1,
          sessionNumber: 2,
          longBreakAfter: 4,
          endsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
          remainingSeconds: 300,
          date: TODAY,
        }}
      />,
    );
    expect(view.getByText("Short break · 1 done today")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(skipMock.mock.calls.length).toBe(1));
  });

  test("displays fallback notice banner when notice fallback arrives through useAppEvents", async () => {
    let emitNotice: ((payload: CoreNoticeEvent) => void) | undefined;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      onNoticeEmit: (fn) => {
        emitNotice = fn;
      },
    });

    function Harness() {
      useAppEvents();
      const notice = useNoticeBanner();
      return (
        <TimeGuardianBar
          clock={{
            today: TODAY,
            time: "10:15",
            isWorkday: true,
            nextWorkday: "2026-11-26",
            currentBlock: null,
            nextBlock: null,
          }}
          noticeMessage={notice.data}
        />
      );
    }

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    );

    expect(emitNotice).toBeDefined();
    act(() => {
      emitNotice!({
        message: "Deep work until 11:30",
        playSound: false,
        kind: "block",
        fallback: true,
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Deep work until 11:30");
    });
  });
});

describe("SettingsScreen", () => {
  test("Day template validates overlapping blocks live, disables Save, and saves valid blocks and workdays", async () => {
    const saveMock = mock(async (schedule: Schedule): Promise<WithEtag<Schedule>> => ({
      data: schedule,
      etag: "sched-etag-2",
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      settingsSave: saveMock,
    });

    renderSettings("/settings/day");

    await waitFor(() => {
      expect(screen.getByLabelText("Day overview 08:00 to 18:00")).toBeTruthy();
      expect(screen.getByLabelText("Block 5 start time")).toBeTruthy();
    });

    // Block 4 ends at 15:30; changing Block 5 start from 15:30 to 15:15 causes an overlap
    const block5Start = screen.getByLabelText("Block 5 start time") as HTMLInputElement;
    fireEvent.change(block5Start, { target: { value: "15:15" } });

    const saveBtn = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Overlaps");
      expect(saveBtn.disabled).toBe(true);
    });

    // Fix overlap back to 15:30 and toggle Saturday workday on
    fireEvent.change(block5Start, { target: { value: "15:30" } });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(saveBtn.disabled).toBe(false);
    });

    const satBtn = screen.getByRole("button", { name: "Saturday" });
    fireEvent.click(satBtn);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(saveMock.mock.calls.length).toBe(1));
    const savedSchedule = saveMock.mock.calls[0][0];
    expect(savedSchedule.workdays).toContain("sat");
  });

  test("Focus timer tab saves updated focus timer settings", async () => {
    const saveMock = mock(async (schedule: Schedule): Promise<WithEtag<Schedule>> => ({
      data: schedule,
      etag: "sched-etag-2",
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      settingsSave: saveMock,
    });

    renderSettings("/settings/focus");

    const focusInput = await screen.findByLabelText("Focus (min)");
    await waitFor(() => {
      expect((focusInput as HTMLInputElement).value).toBe("25");
    });

    fireEvent.change(focusInput, { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Long break after (sessions)"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveMock.mock.calls.length).toBe(1));
    expect(saveMock.mock.calls[0][0].focusTimer).toEqual({
      focusMinutes: 45,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      longBreakAfter: 3,
    });
  });

  test("Notifications tab toggles switches, saves, and runs Send a test notification", async () => {
    const saveMock = mock(async (schedule: Schedule): Promise<WithEtag<Schedule>> => ({
      data: schedule,
      etag: "sched-etag-2",
    }));
    const testNotifMock = mock(async (): Promise<TestNotificationResult> => ({
      sent: false,
      fallback: "InTheLoop notifications are working",
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      settingsSave: saveMock,
      testNotification: testNotifMock,
    });

    renderSettings("/settings/notifications");

    const soundSwitch = await screen.findByRole("switch", { name: "Play a sound" });
    expect(soundSwitch.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(soundSwitch);
    expect(soundSwitch.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveMock.mock.calls.length).toBe(1));
    expect(saveMock.mock.calls[0][0].notifications.sound).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Send a test notification" }));
    await waitFor(() => expect(testNotifMock.mock.calls.length).toBe(1));
    await waitFor(() => {
      expect(screen.getByText("InTheLoop notifications are working")).toBeTruthy();
    });
  });

  test("Data folder tab displays path/schema, updates config via meta.updateConfig, handles conflict, and validates", async () => {
    let failConflictOnce = true;
    const updateConfigMock = mock(
      async (patch: UpdateConfigPatch, etag: string): Promise<WithEtag<Config>> => {
        if (failConflictOnce) {
          failConflictOnce = false;
          throw new InTheLoopError("conflict", "config.json changed on disk", {
            path: "config.json",
            current: {
              data: { schemaVersion: 1, timezone: "UTC", displayName: "Disk Alex" },
              etag: "etag-cfg-disk",
            },
          });
        }
        return {
          data: {
            schemaVersion: 1,
            timezone: patch.timezone ?? "Europe/Warsaw",
            displayName: patch.displayName,
          },
          etag: `${etag}-saved`,
        };
      },
    );
    const validateMock = mock(async () => ({
      filesChecked: 14,
      errors: 0,
      warnings: 1,
      problems: [],
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      updateConfig: updateConfigMock,
      validate: validateMock,
    });

    renderSettings("/settings/data");

    await waitFor(() => {
      expect(screen.getByText("/mock/data-folder")).toBeTruthy();
      expect(screen.getByText("1")).toBeTruthy();
    });

    const tzInput = screen.getByLabelText("Timezone") as HTMLInputElement;
    const nameInput = screen.getByLabelText("Display name") as HTMLInputElement;
    fireEvent.change(tzInput, { target: { value: "America/New_York" } });
    fireEvent.change(nameInput, { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Conflict banner appears; Keep mine overwrites using disk etag
    await waitFor(() => {
      expect(screen.getByText("This changed on disk.")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() => expect(updateConfigMock.mock.calls.length).toBe(2));
    expect(updateConfigMock.mock.calls[1]).toEqual([
      { timezone: "America/New_York", displayName: "Sam" },
      "etag-cfg-disk",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Validate now" }));
    await waitFor(() => expect(validateMock.mock.calls.length).toBe(1));
    await waitFor(() => {
      expect(screen.getByText(/Checked 14 files · 0 errors · 1 warning/)).toBeTruthy();
    });
  });

  test("AI & API tab toggles server, updates mode, regenerates token, and copies Skill", async () => {
    let state = {
      enabled: false,
      mode: "read_only" as "read_only" | "read_write",
      port: 47831,
      running: false,
      bindAddress: "127.0.0.1",
      token: "tok-initial-123456",
    };
    const updateMock = mock(async (patch: { enabled?: boolean; mode?: "read_only" | "read_write"; port?: number }) => {
      state = {
        ...state,
        ...patch,
        running: patch.enabled ?? state.enabled,
      };
      return state;
    });
    const regenMock = mock(async () => {
      state = { ...state, token: "tok-regenerated-789" };
      return state;
    });
    const skillMock = mock(async (opts?: { inlineToken?: boolean }) =>
      opts?.inlineToken
        ? `---\nname: intheloop-api\n---\nBearer ${state.token}`
        : `---\nname: intheloop-api\n---\nBearer $INTHELOOP_API_TOKEN`,
    );

    const api = createMockApi({
      apiServer: {
        get: mock(async () => state),
        update: updateMock,
        regenerateToken: regenMock,
        skillMarkdown: skillMock,
      },
    });
    const copyMock = mock(async () => undefined);
    api.meta.copyText = copyMock;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    renderSettings("/settings/ai");

    await waitFor(() => {
      expect(screen.getByText("Local AI & API Server")).toBeTruthy();
      expect(screen.getByText("Stopped")).toBeTruthy();
    });

    const enableCheckbox = screen.getByLabelText(/Enable Local API & MCP Server/i) as HTMLInputElement;
    fireEvent.click(enableCheckbox);
    await waitFor(() => expect(updateMock.mock.calls.length).toBe(1));
    expect(updateMock.mock.calls[0]).toEqual([{ enabled: true }]);

    const modeSelect = screen.getByLabelText("API access mode") as HTMLSelectElement;
    fireEvent.change(modeSelect, { target: { value: "read_write" } });
    await waitFor(() => expect(updateMock.mock.calls.length).toBe(2));
    expect(updateMock.mock.calls[1]).toEqual([{ mode: "read_write" }]);

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm regenerate" }));
    await waitFor(() => expect(regenMock.mock.calls.length).toBe(1));

    await waitFor(() => {
      const skillTextarea = screen.getByLabelText("Generated SKILL.md") as HTMLTextAreaElement;
      expect(skillTextarea.value).toContain("$INTHELOOP_API_TOKEN");
    });

    fireEvent.click(screen.getByRole("button", { name: "Copy Skill" }));
    await waitFor(() => expect(copyMock.mock.calls.length).toBe(1));
  });
});
