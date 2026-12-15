import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { defaultSchedule } from "@intheloop/core";
import type {
  DayLogGetResult,
  ClockSnapshot,
  EventMap,
  FocusSnapshot,
  MarkdownDoc,
  MetaInfo,
  Person,
  Project,
  ShutdownDueEvent,
  ShutdownStateResult,
  ShutdownStepPatch,
  Task,
  InTheLoopApi,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { act, cleanup, fireEvent, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { useAppEvents } = await import("../src/renderer/src/api/useAppEvents.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { ShutdownDialog, hasBreadcrumbsInMarkdown } = await import(
  "../src/renderer/src/components/ShutdownDialog.tsx"
);
const { TimeGuardianBar } = await import(
  "../src/renderer/src/components/TimeGuardianBar.tsx"
);

const TODAY = "2026-11-25";
const TOMORROW = "2026-11-26";

const WEBSITE_PROJECT: Project = {
  slug: "website",
  name: "Website relaunch",
  color: "blue",
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
};

const SAM: Person = {
  slug: "sam",
  name: "Sam",
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
};

const RISK_TASK: WithEtag<Task> = {
  data: {
    id: "t-risk01",
    title: "Fix rounding bug in applyCoupon",
    status: "in_progress",
    priority: "high",
    risk: true,
    rank: "a0",
    people: ["sam"],
    subtasks: [],
    project: "website",
    due: TODAY,
    createdAt: "2026-11-20T09:00:00Z",
    updatedAt: "2026-11-25T09:00:00Z",
  },
  etag: "etag-risk-1",
};

function makeShutdownState(overrides?: Partial<ShutdownStateResult>): ShutdownStateResult {
  return {
    date: TODAY,
    dayState: {
      date: TODAY,
      focus: { completed: 4 },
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
    etag: "ds-etag-1",
    summary: {
      tasksDone: 5,
      tasksForNextWorkday: 3,
      risksReviewed: 1,
      focusSessions: 4,
      breadcrumbCount: 2,
      nextWorkdayDate: TOMORROW,
    },
    riskTasks: [RISK_TASK],
    shutdownBlock: { start: "16:45", end: "17:00", name: "Shutdown ritual" },
    isLateBannerDue: false,
    ...overrides,
  };
}

function createMockApi(overrides?: {
  shutdownState?: () => Promise<ShutdownStateResult>;
  shutdownSaveStep?: (
    step: 1 | 2 | 3,
    patch?: ShutdownStepPatch,
  ) => Promise<ShutdownStateResult>;
  shutdownComplete?: () => Promise<ShutdownStateResult>;
  shutdownReopen?: () => Promise<ShutdownStateResult>;
  taskUpdate?: InTheLoopApi["tasks"]["update"];
  taskComplete?: InTheLoopApi["tasks"]["complete"];
  taskNoteGet?: InTheLoopApi["tasks"]["note"]["get"];
  taskNoteSave?: InTheLoopApi["tasks"]["note"]["save"];
  dayLogGet?: InTheLoopApi["dayLog"]["get"];
  dayLogSave?: InTheLoopApi["dayLog"]["save"];
  metaQuit?: InTheLoopApi["meta"]["quit"];
  onShutdownDueEmit?: (fn: (payload: ShutdownDueEvent) => void) => void;
}): InTheLoopApi {
  const schedule = defaultSchedule();
  const defaultMeta: MetaInfo = {
    config: { schemaVersion: 1, timezone: "Europe/Warsaw", displayName: "Alex" },
    configEtag: "etag-cfg-1",
    dataPath: "/mock/data",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
  };

  const defaultClock: ClockSnapshot = {
    today: TODAY,
    time: "16:50",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: {
      name: "Shutdown ritual",
      type: "shutdown",
      start: "16:45",
      end: "17:00",
      notify: true,
      progress: 0.33,
      minutesLeft: 10,
    },
    nextBlock: null,
  };

  const idleFocus: FocusSnapshot = {
    status: "idle",
    phase: null,
    completed: 4,
    sessionNumber: 1,
    longBreakAfter: 4,
    remainingSeconds: 1500,
    date: TODAY,
  };

  const defaultDayLogText =
    `# Day log — ${TODAY}\n\n## Breadcrumbs for tomorrow\n\n## Loose thoughts\n- Fix rounding in applyCoupon\n`;

  return {
    meta: {
      get: mock(async () => defaultMeta),
      updateConfig: mock(async () => {
        throw new Error("not implemented");
      }),
      problems: mock(async () => ({ problems: [], blockedIntents: [] })),
      fixFormat: mock(async () => undefined),
      assignProject: mock(async () => undefined),
      chooseDataFolder: mock(async () => ({ changed: false })),
      createDataFolder: mock(async () => ({ changed: false })),
      repairDataFolder: mock(async () => ({ changed: false, created: [] })),
      reveal: mock(async () => undefined),
      validate: mock(async () => ({ filesChecked: 0, errors: 0, warnings: 0, problems: [] })),
      retryIntent: mock(async () => undefined),
      discardIntent: mock(async () => undefined),
      copyText: mock(async () => undefined),
      quit: overrides?.metaQuit ?? mock(async () => undefined),
      answerClose: mock(async () => {}),
    },
    tasks: {
      list: mock(async () => [RISK_TASK]),
      get: mock(async () => RISK_TASK),
      create: mock(async () => RISK_TASK),
      update:
        overrides?.taskUpdate ??
        mock(async (_id, patch, etag) => ({
          data: { ...RISK_TASK.data, ...patch },
          etag: `${etag}-next`,
        })),
      remove: mock(async () => undefined),
      complete:
        overrides?.taskComplete ??
        mock(async (): Promise<WithEtag<Task>> => ({
          data: { ...RISK_TASK.data, status: "done", completedAt: "2026-11-25T16:51:00Z" },
          etag: "etag-done",
        })),
      reopen: mock(async () => RISK_TASK),
      move: mock(async () => RISK_TASK),
      quickMove: mock(async () => RISK_TASK),
      note: {
        get:
          overrides?.taskNoteGet ??
          mock(async () => ({ exists: true, text: "Check checkout.spec.ts", etag: "note-1" })),
        save:
          overrides?.taskNoteSave ??
          mock(async (_id, text) => ({ exists: true, text, etag: "note-2" })),
      },
    },
    people: {
      list: mock(async () => [{ data: SAM, etag: "p-1" }]),
      create: mock(async () => ({ data: SAM, etag: "p-1" })),
      update: mock(async () => ({ data: SAM, etag: "p-1" })),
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
      list: mock(async () => [{ data: WEBSITE_PROJECT, etag: "pr-1" }]),
      create: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr-1" })),
      update: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr-1" })),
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
      myDay: mock(async () => ({
        today: TODAY,
        sections: { overdue: [], today: [], inProgress: [], waiting: [], backlog: [] },
        orderedSections: [],
        openBlockers: [],
        summary: {
          totalOpen: 1,
          triage: 0,
          overdue: 0,
          today: 1,
          inProgress: 0,
          waiting: 0,
          backlog: 0,
          risks: 1,
          openBlockers: 0,
        },
      })),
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
      get: mock(async () => ({
        schedule: { data: schedule, etag: "sched-1" },
        isDefault: false,
      })),
      save: mock(async (s) => ({ data: s, etag: "sched-2" })),
      testNotification: mock(async () => ({ sent: true })),
    },
    theme: {
      get: mock(async () => ({ mode: "auto" as const, resolved: "day" as const })),
      set: mock(async (mode) => ({ mode, resolved: mode === "night" ? ("night" as const) : ("day" as const) })),
    },
    workspaces: {
      list: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      switch: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      addExisting: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data" } })),
      create: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data" } })),
      rename: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      remove: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      reveal: mock(async () => undefined),
    },
    focus: {
      state: mock(async () => idleFocus),
      start: mock(async () => idleFocus),
      pause: mock(async () => idleFocus),
      resume: mock(async () => idleFocus),
      reset: mock(async () => idleFocus),
      skip: mock(async () => idleFocus),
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
      get:
        overrides?.dayLogGet ??
        mock(async (date: string): Promise<DayLogGetResult> => ({
          exists: true,
          date,
          text: defaultDayLogText,
          etag: "bd-etag-1",
        })),
      save:
        overrides?.dayLogSave ??
        mock(async (_date: string, text: string): Promise<MarkdownDoc> => ({
          exists: true,
          text,
          etag: "bd-etag-2",
        })),
    },
    shutdown: {
      state: overrides?.shutdownState ?? mock(async () => makeShutdownState()),
      saveStep:
        overrides?.shutdownSaveStep ??
        mock(async (step, patch) => {
          const base = makeShutdownState();
          return {
            ...base,
            dayState: {
              ...base.dayState,
              shutdown: {
                ...base.dayState.shutdown,
                step,
                checklist: {
                  ...base.dayState.shutdown.checklist,
                  ...(patch?.checklist ?? {}),
                },
                reviewed: patch?.reviewed ?? base.dayState.shutdown.reviewed,
              },
            },
          };
        }),
      complete:
        overrides?.shutdownComplete ??
        mock(async () => {
          const base = makeShutdownState();
          return {
            ...base,
            dayState: {
              ...base.dayState,
              shutdown: {
                ...base.dayState.shutdown,
                step: 4,
                completedAt: "2026-11-25T17:04:00Z",
                checklist: {
                  reviewRisks: true,
                  dayLog: true,
                  breadcrumbs: true,
                },
              },
            },
          };
        }),
      reopen:
        overrides?.shutdownReopen ??
        mock(async () => {
          const base = makeShutdownState();
          return {
            ...base,
            dayState: {
              ...base.dayState,
              shutdown: {
                ...base.dayState.shutdown,
                step: 4,
              },
            },
          };
        }),
    },
    events: {
      on: mock(<K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void) => {
        if (name === "shutdownDue" && overrides?.onShutdownDueEmit) {
          overrides.onShutdownDueEmit(handler as unknown as (payload: ShutdownDueEvent) => void);
        }
        return () => {};
      }),
    },
  };
}

afterEach(() => {
  cleanup();
});

describe("M10 Shutdown ritual UI", () => {
  test("hasBreadcrumbsInMarkdown detects non-empty bullets under Breadcrumbs heading", () => {
    expect(hasBreadcrumbsInMarkdown("## Breadcrumbs for tomorrow\n\n## Loose thoughts\n- A")).toBe(
      false,
    );
    expect(
      hasBreadcrumbsInMarkdown("## Breadcrumbs for tomorrow\n- Start in checkout.spec.ts\n"),
    ).toBe(true);
  });

  test("runs all 3 steps through closing screen, Reopen workday, and Close InTheLoop", async () => {
    let currentState = makeShutdownState();

    const taskUpdate = mock(async (_id: string, patch: { status?: Task["status"] }, etag: string) => ({
      data: { ...RISK_TASK.data, ...patch },
      etag: `${etag}-next`,
    }));
    const taskNoteSave = mock(async (_id: string, text: string) => ({
      exists: true,
      text,
      etag: "note-2",
    }));
    const saveStep = mock(async (step: 1 | 2 | 3, patch?: ShutdownStepPatch) => {
      currentState = {
        ...currentState,
        dayState: {
          ...currentState.dayState,
          shutdown: {
            ...currentState.dayState.shutdown,
            step,
            checklist: {
              ...currentState.dayState.shutdown.checklist,
              ...(patch?.checklist ?? {}),
            },
            reviewed: patch?.reviewed ?? currentState.dayState.shutdown.reviewed,
          },
        },
      };
      return currentState;
    });
    const complete = mock(async () => {
      currentState = {
        ...currentState,
        dayState: {
          ...currentState.dayState,
          shutdown: {
            ...currentState.dayState.shutdown,
            step: 3,
            completedAt: "2026-11-25T16:04:00Z",
          },
        },
      };
      return currentState;
    });
    const reopen = mock(async () => {
      const { completedAt: _removed, ...rest } = currentState.dayState.shutdown;
      void _removed;
      currentState = {
        ...currentState,
        dayState: {
          ...currentState.dayState,
          shutdown: rest,
        },
      };
      return currentState;
    });
    const metaQuit = mock(async () => undefined);

    window.intheloop = createMockApi({
      shutdownState: mock(async () => currentState),
      shutdownSaveStep: saveStep,
      shutdownComplete: complete,
      shutdownReopen: reopen,
      taskUpdate,
      taskNoteSave,
      metaQuit,
    });

    const client = createAppQueryClient();
    const onClose = mock(() => {});

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Step 1: Risk audit
    await screen.findByText("Fix rounding bug in applyCoupon");
    expect(screen.getByText("Shutdown ritual · 16:45–17:00")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Status for Fix rounding bug in applyCoupon"), {
      target: { value: "in_progress" },
    });
    await waitFor(() => expect(taskUpdate.mock.calls.length).toBe(1));

    // Open inline note and save without leaving dialog
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const noteArea = await screen.findByLabelText("Note for Fix rounding bug in applyCoupon");
    fireEvent.change(noteArea, { target: { value: "Updated context" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(taskNoteSave.mock.calls.length).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "Next: Day log" }));
    await waitFor(() => expect(saveStep.mock.calls.length).toBe(1));
    expect(saveStep.mock.calls[0]).toEqual([
      2,
      {
        checklist: { reviewRisks: true },
        reviewed: ["t-risk01"],
      },
    ]);

    // Step 2: Day log — no breadcrumbs warning on first click
    await screen.findByRole("button", { name: "Next: Shut down" });
    fireEvent.click(screen.getByRole("button", { name: "Next: Shut down" }));
    await screen.findByText("No breadcrumbs yet. Next day starts cold.");

    // Continue anyway advances to Step 3 (Shut down)
    fireEvent.click(screen.getByRole("button", { name: "Continue anyway" }));
    await waitFor(() => expect(saveStep.mock.calls.length).toBe(2));
    expect(saveStep.mock.calls[1]).toEqual([
      3,
      {
        checklist: { dayLog: true, breadcrumbs: false },
      },
    ]);

    // Step 3: Shut down. There is no promote step any more.
    expect(screen.queryByText(/Already promoted/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Create \d+ task/ })).toBeNull();
    expect(screen.getByText("Step 3 of 3 · progress is saved in day-state.json")).toBeTruthy();

    await screen.findByRole("button", { name: "Close the workday" });
    fireEvent.click(screen.getByRole("button", { name: "Close the workday" }));
    await waitFor(() => expect(complete.mock.calls.length).toBe(1));

    // Closing screen
    await screen.findByText("Workday closed");
    expect(
      screen.getByText("System state saved. Time for your fake commute and unplugging from work."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Closed Wednesday 25 November at 17:04 · Next day starts with 2 breadcrumbs",
      ),
    ).toBeTruthy();

    // Close InTheLoop calls meta.quit
    fireEvent.click(screen.getByRole("button", { name: "Close InTheLoop" }));
    await waitFor(() => expect(metaQuit.mock.calls.length).toBe(1));

    // Reopen workday returns to step 3
    fireEvent.click(screen.getByRole("button", { name: "Reopen workday" }));
    await waitFor(() => expect(reopen.mock.calls.length).toBe(1));
    await screen.findByRole("button", { name: "Close the workday" });
  });

  test("resumes at saved step 3 on open and closes via Continue later and Esc without losing step", async () => {
    const savedState = makeShutdownState({
      dayState: {
        date: TODAY,
        focus: { completed: 2 },
        shutdown: {
          step: 3,
          checklist: {
            reviewRisks: true,
            dayLog: true,
            breadcrumbs: true,
          },
        },
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T16:50:00Z",
      },
    });

    const saveStep = mock(async () => savedState);
    window.intheloop = createMockApi({
      shutdownState: mock(async () => savedState),
      shutdownSaveStep: saveStep,
    });

    const client = createAppQueryClient();
    const onClose = mock(() => {});

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Step 3 of 3 · progress is saved in day-state.json");
    expect(screen.getByRole("button", { name: "Close the workday" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Continue later" }));
    expect(onClose.mock.calls.length).toBe(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose.mock.calls.length).toBe(2);
    expect(saveStep.mock.calls.length).toBe(0);
  });

  test("a day-state saved at step 4 by an older version resumes at the shut-down step and lists no promote item", async () => {
    const legacyState = makeShutdownState({
      dayState: {
        date: TODAY,
        focus: { completed: 2 },
        shutdown: {
          step: 4,
          checklist: {
            reviewRisks: true,
            dayLog: true,
            breadcrumbs: true,
            promoteTasks: true,
          },
        },
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T16:50:00Z",
      },
    });
    window.intheloop = createMockApi({ shutdownState: mock(async () => legacyState) });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Step 3 of 3 · progress is saved in day-state.json");
    expect(screen.getByRole("button", { name: "Close the workday" })).toBeTruthy();
    expect(screen.queryByText(/Promoted tasks for next day/)).toBeNull();
    expect(screen.getByText("Reviewed risks")).toBeTruthy();
  });

  test("TimeGuardianBar shows Workday closed with Reopen button, and Layout shows late banner + auto-opens on shutdownDue", async () => {
    const reopenMock = mock(async () => {});
    const closedState = makeShutdownState({
      dayState: {
        date: TODAY,
        focus: { completed: 4 },
        shutdown: {
          step: 4,
          completedAt: "2026-11-25T16:04:00Z",
          checklist: {
            reviewRisks: true,
            dayLog: true,
            breadcrumbs: true,
          },
        },
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T16:04:00Z",
      },
    });

    const { unmount } = render(
      <TimeGuardianBar
        shutdownState={closedState}
        timezone="Europe/Warsaw"
        onReopenWorkday={reopenMock}
      />,
    );

    expect(screen.getByText("Workday closed at 17:04")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(reopenMock.mock.calls.length).toBe(1));
    unmount();

    // Now test Layout late banner + shutdownDue auto-open
    let emitShutdownDue: ((payload: ShutdownDueEvent) => void) | undefined;
    const lateState = makeShutdownState({ isLateBannerDue: true });
    window.intheloop = createMockApi({
      shutdownState: mock(async () => lateState),
      onShutdownDueEmit: (fn) => {
        emitShutdownDue = fn;
      },
    });

    function ShellWithEvents() {
      useAppEvents();
      return (
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<div>Home content</div>} />
          </Route>
        </Routes>
      );
    }

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <ShellWithEvents />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const startBtn = await screen.findByRole("button", { name: "Start the shutdown ritual" });
    fireEvent.click(startBtn);
    await screen.findByRole("dialog", { name: "End workday" });

    // Close dialog via Esc, then emit shutdownDue to verify auto-open
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "End workday" })).toBeNull());

    expect(emitShutdownDue).toBeDefined();
    act(() => {
      emitShutdownDue?.({ date: TODAY, autoOpen: true });
    });
    await screen.findByRole("dialog", { name: "End workday" });
  });

  test("plays a randomly picked celebration on Close the workday, clears on Reopen, and skips if already closed on mount", async () => {
    let currentState = makeShutdownState({
      dayState: {
        date: TODAY,
        focus: { completed: 4 },
        shutdown: {
          step: 4,
          checklist: {
            reviewRisks: true,
            dayLog: true,
            breadcrumbs: true,
          },
        },
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T16:50:00Z",
      },
    });

    const picks = ["fireworks", "thumbs-up"] as const;
    let pickIndex = 0;
    const pickAnimation = mock(() => picks[pickIndex++] ?? "balloons");

    window.intheloop = createMockApi({
      shutdownState: mock(async () => currentState),
      shutdownComplete: mock(async () => {
        currentState = {
          ...currentState,
          dayState: {
            ...currentState.dayState,
            shutdown: {
              ...currentState.dayState.shutdown,
              step: 4,
              completedAt: "2026-11-25T16:04:00Z",
            },
          },
        };
        return currentState;
      }),
      shutdownReopen: mock(async () => {
        const { completedAt: _removed, ...rest } = currentState.dayState.shutdown;
        void _removed;
        currentState = {
          ...currentState,
          dayState: {
            ...currentState.dayState,
            shutdown: rest,
          },
        };
        return currentState;
      }),
    });

    const client = createAppQueryClient();
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={mock(() => {})} pickAnimation={pickAnimation} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const closeBtn = await screen.findByRole("button", { name: "Close the workday" });
    expect(screen.queryByTestId("day-close-celebration")).toBeNull();

    // First close -> fireworks
    fireEvent.click(closeBtn);
    await screen.findByText("Workday closed");
    const firstOverlay = await screen.findByTestId("day-close-celebration");
    expect(firstOverlay.getAttribute("data-animation")).toBe("fireworks");
    expect(pickAnimation.mock.calls.length).toBe(1);

    // Reopen clears celebration
    fireEvent.click(screen.getByRole("button", { name: "Reopen workday" }));
    await screen.findByRole("button", { name: "Close the workday" });
    expect(screen.queryByTestId("day-close-celebration")).toBeNull();

    // Second close -> thumbs-up
    fireEvent.click(screen.getByRole("button", { name: "Close the workday" }));
    await screen.findByText("Workday closed");
    const secondOverlay = await screen.findByTestId("day-close-celebration");
    expect(secondOverlay.getAttribute("data-animation")).toBe("thumbs-up");
    expect(pickAnimation.mock.calls.length).toBe(2);

    unmount();

    // Opening dialog when already closed does NOT replay celebration spuriously
    const pickSpy = mock(() => "balloons" as const);
    const secondClient = createAppQueryClient();
    render(
      <QueryClientProvider client={secondClient}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={mock(() => {})} pickAnimation={pickSpy} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Workday closed");
    expect(screen.queryByTestId("day-close-celebration")).toBeNull();
    expect(pickSpy.mock.calls.length).toBe(0);
  });

  test("Step 1 revises overdue and due-today tasks with Move to next workday, custom date, Clear, Done, and Move all", async () => {
    const overdueTask: WithEtag<Task> = {
      data: {
        id: "t-due01",
        title: "Submit expense report",
        project: "website",
        status: "todo",
        priority: "normal",
        risk: false,
        rank: "a1",
        people: [],
        subtasks: [],
        due: "2026-11-24",
        createdAt: "2026-11-20T09:00:00Z",
        updatedAt: "2026-11-24T09:00:00Z",
      },
      etag: "etag-due-1",
    };
    const todayTask: WithEtag<Task> = {
      data: {
        id: "t-due02",
        title: "Review PR #42",
        project: "website",
        status: "in_progress",
        priority: "high",
        risk: false,
        rank: "a2",
        people: [],
        subtasks: [],
        due: TODAY,
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T09:00:00Z",
      },
      etag: "etag-due-2",
    };

    const taskUpdate = mock(async (_id: string, _patch: unknown, _etag: string) => overdueTask);
    const taskComplete = mock(async () => ({ ...todayTask, data: { ...todayTask.data, status: "done" as const } }));

    window.intheloop = createMockApi({
      shutdownState: async () =>
        makeShutdownState({
          riskTasks: [],
          dueTasks: [overdueTask, todayTask],
        }),
      taskUpdate: taskUpdate as InTheLoopApi["tasks"]["update"],
      taskComplete: taskComplete as InTheLoopApi["tasks"]["complete"],
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ShutdownDialog open={true} onClose={mock(() => {})} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Submit expense report");
    expect(screen.getByText("Review PR #42")).toBeTruthy();

    // Move first due task to next workday (Thu 26 Nov)
    const moveButtons = screen.getAllByRole("button", { name: "Move to Thu 26 Nov" });
    fireEvent.click(moveButtons[0]);
    await waitFor(() => expect(taskUpdate.mock.calls.length).toBe(1));
    expect(taskUpdate.mock.calls[0]).toEqual(["t-due01", { due: TOMORROW }, "etag-due-1"]);

    // Clear due date on second task
    const clearButtons = screen.getAllByRole("button", { name: "Clear" });
    fireEvent.click(clearButtons[1]);
    await waitFor(() => expect(taskUpdate.mock.calls.length).toBe(2));
    expect(taskUpdate.mock.calls[1]).toEqual(["t-due02", { due: undefined }, "etag-due-2"]);

    // Custom date on first task
    const dateInput = screen.getByLabelText("Due date for Submit expense report");
    fireEvent.change(dateInput, { target: { value: "2026-11-30" } });
    await waitFor(() => expect(taskUpdate.mock.calls.length).toBe(3));
    expect(taskUpdate.mock.calls[2]).toEqual(["t-due01", { due: "2026-11-30" }, "etag-due-1"]);

    // Move all to next workday
    fireEvent.click(screen.getByRole("button", { name: "Move all to Thu 26 Nov" }));
    await waitFor(() => expect(taskUpdate.mock.calls.length).toBe(5));
    expect(taskUpdate.mock.calls[3]).toEqual(["t-due01", { due: TOMORROW }, "etag-due-1"]);
    expect(taskUpdate.mock.calls[4]).toEqual(["t-due02", { due: TOMORROW }, "etag-due-2"]);

    // Done on second task (wait for Move all's actionBusy state to clear)
    await waitFor(() => {
      const buttons = screen.getAllByRole("button", { name: "Done" }) as HTMLButtonElement[];
      expect(buttons[1].disabled).toBe(false);
    });
    const doneButtons = screen.getAllByRole("button", { name: "Done" });
    fireEvent.click(doneButtons[1]);
    await waitFor(() => expect(taskComplete.mock.calls.length).toBe(1));
    expect(taskComplete.mock.calls[0]).toEqual(["t-due02"]);
  });
});
