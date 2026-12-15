import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  BreadcrumbsResult,
  ClockSnapshot,
  MetaInfo,
  MyDayFilter,
  MyDayView,
  Person,
  Project,
  QuickAddChoicesInput,
  QuickAddParseResult,
  Task,
  TaskListFilter,
  InTheLoopApi,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

// Import DOM/React modules after happy-dom globals are registered so react-dom binds to happy-dom.
const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { QuickAddBar } = await import("../src/renderer/src/components/QuickAddBar.tsx");
const { TimeGuardianBar } = await import("../src/renderer/src/components/TimeGuardianBar.tsx");
const { MyDayScreen } = await import("../src/renderer/src/screens/MyDayScreen.tsx");

const TODAY = "2026-11-25";

const SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineering",
  createdAt: "2026-11-01T09:00:00Z",
};

const ANNA_K: Person = {
  slug: "anna-k",
  name: "Anna Kowalska",
  role: "Design",
  createdAt: "2026-11-01T09:00:00Z",
};

const ANNA_M: Person = {
  slug: "anna-m",
  name: "Anna Meyer",
  role: "Operations",
  createdAt: "2026-11-01T09:00:00Z",
};

const WEBSITE_PROJECT: Project = {
  slug: "website",
  name: "Website relaunch",
  color: "blue",
  createdAt: "2026-11-01T09:00:00Z",
};

const TASK_TODAY_RISK: Task = {
  id: "t-risk01",
  title: "Fix rounding bug in applyCoupon",
  status: "todo",
  priority: "high",
  risk: true,
  rank: "b",
  people: ["sam"],
  subtasks: [],
  createdAt: "2026-11-24T10:00:00Z",
  due: TODAY,
  project: "website",
};

const TASK_TODAY_NORMAL: Task = {
  id: "t-norm01",
  title: "Review landing page copy",
  status: "todo",
  priority: "normal",
  risk: false,
  rank: "c",
  people: ["anna-k"],
  subtasks: [],
  createdAt: "2026-11-24T10:00:00Z",
  due: TODAY,
  project: "website",
};

function makeMyDayView(tasks: Task[], filter?: MyDayFilter): MyDayView {
  const filtered = tasks.filter((t) => {
    if (filter?.risksOnly && !t.risk) return false;
    if (filter?.person && !t.people.includes(filter.person) && t.waitingOn !== filter.person) {
      return false;
    }
    return true;
  });

  const sections = {
    overdue: [] as Task[],
    today: filtered.filter((t) => t.due === TODAY && t.status === "todo" && !t.waitingOn),
    inProgress: filtered.filter((t) => t.status === "in_progress" && !t.waitingOn),
    waiting: filtered.filter((t) => Boolean(t.waitingOn)),
    backlog: filtered.filter((t) => !t.due && t.status === "todo" && !t.waitingOn),
  };

  return {
    today: TODAY,
    sections,
    orderedSections: [
      { key: "overdue", label: "Overdue", tasks: sections.overdue },
      { key: "today", label: "Today", tasks: sections.today },
      { key: "inProgress", label: "In progress", tasks: sections.inProgress },
      { key: "waiting", label: "Waiting on others", tasks: sections.waiting },
      { key: "backlog", label: "Backlog", tasks: sections.backlog },
    ],
    openBlockers: [],
    summary: {
      totalOpen: filtered.length,
      triage: 0,
      overdue: sections.overdue.length,
      today: sections.today.length,
      inProgress: sections.inProgress.length,
      waiting: sections.waiting.length,
      backlog: sections.backlog.length,
      risks: filtered.filter((t) => t.risk).length,
      openBlockers: 0,
    },
  };
}

function createMockApi(overrides?: {
  quickAddParse?: (text: string, choices?: QuickAddChoicesInput) => Promise<QuickAddParseResult>;
  quickAddCommit?: (text: string, choices?: QuickAddChoicesInput) => Promise<WithEtag<Task>>;
  myDay?: (filter?: MyDayFilter) => Promise<MyDayView>;
  listTasks?: InTheLoopApi["tasks"]["list"];
  completeTask?: (id: string) => Promise<WithEtag<Task>>;
}): InTheLoopApi {
  const defaultMeta: MetaInfo = {
    config: { schemaVersion: 1, timezone: "Europe/Warsaw", displayName: "Alex" },
    configEtag: "etag-cfg",
    dataPath: "/mock/data",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
  };

  const defaultClock: ClockSnapshot = {
    today: TODAY,
    time: "09:30",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: {
      name: "Deep work",
      type: "deep_work",
      start: "09:00",
      end: "11:30",
      notify: true,
      progress: 0.2,
      minutesLeft: 120,
    },
    nextBlock: {
      name: "Communication",
      type: "communication",
      start: "11:30",
      end: "12:00",
      notify: true,
    },
  };

  const defaultBreadcrumbs: BreadcrumbsResult = {
    date: "2026-11-24",
    items: ["Check rounding test"],
    shutdownCompletedAt: "2026-11-24T17:02:00Z",
  };

  const allTasks = [TASK_TODAY_RISK, TASK_TODAY_NORMAL];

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
      quit: mock(async () => undefined),
      answerClose: mock(async () => {}),
    },
    tasks: {
      list: overrides?.listTasks ?? mock(async () => []),
      get: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-1" })),
      create: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-1" })),
      update: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-2" })),
      remove: mock(async () => undefined),
      complete:
        overrides?.completeTask ??
        mock(async (id: string) => ({
          data: {
            ...TASK_TODAY_RISK,
            id,
            status: "done" as const,
            completedAt: "2026-11-25T10:00:00Z",
          },
          etag: "etag-done",
        })),
      reopen: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-1" })),
      move: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-1" })),
      quickMove: mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-1" })),
      note: {
        get: mock(async () => ({ text: "", exists: false })),
        save: mock(async () => ({ text: "", exists: true, etag: "etag-n" })),
      },
    },
    people: {
      list: mock(async () => [
        { data: SAM, etag: "p1" },
        { data: ANNA_K, etag: "p2" },
        { data: ANNA_M, etag: "p3" },
      ]),
      create: mock(async () => ({ data: SAM, etag: "p1" })),
      update: mock(async () => ({ data: SAM, etag: "p1" })),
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
      list: mock(async () => [{ data: WEBSITE_PROJECT, etag: "pr1" }]),
      create: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr1" })),
      update: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr1" })),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    quickAdd: {
      parse:
        overrides?.quickAddParse ??
        mock(async (text: string): Promise<QuickAddParseResult> => ({
          valid: text.trim().length > 0,
          title: text.trim(),
          people: [],
          risk: false,
          blocked: false,
          priority: "normal",
          choicesNeeded: [],
          warnings: [],
          tokens: [],
        })),
      commit:
        overrides?.quickAddCommit ??
        mock(async () => ({ data: TASK_TODAY_RISK, etag: "etag-new" })),
    },
    views: {
      myDay: overrides?.myDay ?? mock(async (filter?: MyDayFilter) => makeMyDayView(allTasks, filter)),
      wall: mock(async () => []),
      initiativeSummary: mock(async () => {
        throw new Error("not implemented");
      }),
      breadcrumbs: mock(async () => defaultBreadcrumbs),
    },
    day: {
      get: mock(async () => null),
      clock: mock(async () => defaultClock),
    },
    settings: {
      get: mock(async () => ({
        schedule: {
          data: {
            blocks: [],
            focusTimer: {
              focusMinutes: 25,
              shortBreakMinutes: 5,
              longBreakMinutes: 15,
              longBreakAfter: 4,
            },
            notifications: { enabled: true, sound: true, openShutdownRitual: true },
            workdays: ["mon", "tue", "wed", "thu", "fri"] as ("mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun")[],
          },
          etag: "sched-1",
        },
        isDefault: false,
      })),
      save: mock(async (schedule) => ({ data: schedule, etag: "sched-2" })),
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
      state: mock(async () => ({
        status: "idle" as const,
        phase: null,
        completed: 0,
        sessionNumber: 1,
        longBreakAfter: 4,
        remainingSeconds: 1500,
        date: TODAY,
      })),
      start: mock(async () => {
        throw new Error("not implemented");
      }),
      pause: mock(async () => {
        throw new Error("not implemented");
      }),
      resume: mock(async () => {
        throw new Error("not implemented");
      }),
      reset: mock(async () => {
        throw new Error("not implemented");
      }),
      skip: mock(async () => {
        throw new Error("not implemented");
      }),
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
      save: mock(async (_date: string, text: string) => ({
        exists: true,
        text,
        etag: "bd-1",
      })),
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
      on: mock(() => () => {}),
    },
  };
}

function renderWithProviders(ui: React.ReactElement) {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("QuickAddBar", () => {
  test("renders live parsed chips and calls quickAdd.commit on submit", async () => {
    const parseMock = mock(async (): Promise<QuickAddParseResult> => ({
      valid: true,
      title: "Fix rounding bug",
      due: "2026-11-26",
      people: ["sam"],
      risk: true,
      blocked: false,
      priority: "high",
      choicesNeeded: [],
      warnings: [],
      tokens: [
        { kind: "due", token: "tomorrow", label: "Tomorrow", value: "2026-11-26" },
        { kind: "risk", token: "#risk", label: "Risk", value: "true" },
        { kind: "priority", token: "!high", label: "High", value: "high" },
        { kind: "person", token: "@sam", label: "Sam Chen", value: "sam" },
      ],
    }));
    const commitMock = mock(async (_text: string, _choices?: QuickAddChoicesInput) => ({
      data: TASK_TODAY_RISK,
      etag: "etag-new",
    }));

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      quickAddParse: parseMock,
      quickAddCommit: commitMock,
    });

    renderWithProviders(<QuickAddBar />);

    const input = screen.getByLabelText("Quick add a task") as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: "Fix rounding bug tomorrow #risk !high @sam" },
    });

    await waitFor(() => {
      expect(screen.getByText("Due: Tomorrow")).toBeTruthy();
      expect(screen.getByText("Risk")).toBeTruthy();
      expect(screen.getByText("High")).toBeTruthy();
      expect(screen.getByText("@Sam Chen")).toBeTruthy();
    });

    const addBtn = screen.getByRole("button", { name: "Add" });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(commitMock.mock.calls.length).toBe(1);
    });
    expect(commitMock.mock.calls[0][0]).toBe("Fix rounding bug tomorrow #risk !high @sam");
    expect(commitMock.mock.calls[0][1]).toBeUndefined();
    await waitFor(() => {
      expect(input.value).toBe("");
    });
  });

  test("renders disambiguation choices for @anna and Create button for unknown @bob", async () => {
    const parseMock = mock(
      async (text: string, choices?: QuickAddChoicesInput): Promise<QuickAddParseResult> => {
        if (text.includes("@anna")) {
          if (choices?.["@anna"]?.action === "person") {
            return {
              valid: true,
              title: "Book 1:1 with",
              people: [choices["@anna"].slug],
              risk: false,
              blocked: false,
              priority: "normal",
              choicesNeeded: [],
              warnings: [],
              tokens: [{ kind: "person", token: "@anna", label: "Anna Kowalska", value: "anna-k" }],
            };
          }
          return {
            valid: true,
            title: "Book 1:1 with @anna",
            people: [],
            risk: false,
            blocked: false,
            priority: "normal",
            choicesNeeded: [
              {
                key: "@anna",
                token: "@anna",
                target: "person",
                reason: "ambiguous_person",
                required: true,
                message: "@anna matches multiple people. Choose one.",
                options: [
                  { kind: "person", slug: "anna-k", name: "Anna Kowalska", detail: "Design" },
                  { kind: "person", slug: "anna-m", name: "Anna Meyer", detail: "Operations" },
                ],
              },
            ],
            warnings: [],
            tokens: [],
          };
        }

        if (choices?.["@bob"]?.action === "create_person") {
          return {
            valid: true,
            title: "Ask about budget",
            people: ["bob"],
            risk: false,
            blocked: false,
            priority: "normal",
            choicesNeeded: [],
            warnings: [],
            tokens: [{ kind: "person", token: "@bob", label: "Bob", value: "bob" }],
          };
        }

        return {
          valid: true,
          title: "Ask @bob about budget",
          people: [],
          risk: false,
          blocked: false,
          priority: "normal",
          choicesNeeded: [
            {
              key: "@bob",
              token: "@bob",
              target: "person",
              reason: "unknown_person",
              required: false,
              message: "@bob is not in People",
              options: [],
              canCreatePerson: true,
              suggestedName: "Bob",
            },
          ],
          warnings: [{ code: "unknown_person", token: "@bob", message: "@bob is not in People" }],
          tokens: [],
        };
      },
    );

    const commitMock = mock(async (_text: string, _choices?: QuickAddChoicesInput) => ({
      data: TASK_TODAY_RISK,
      etag: "etag-bob",
    }));

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      quickAddParse: parseMock,
      quickAddCommit: commitMock,
    });

    renderWithProviders(<QuickAddBar />);

    const input = screen.getByLabelText("Quick add a task");
    fireEvent.change(input, { target: { value: "Book 1:1 with @anna" } });

    await waitFor(() => {
      expect(screen.getByText("@anna matches multiple people. Choose one.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Anna Kowalska (Design)" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Anna Meyer (Operations)" })).toBeTruthy();
    });

    fireEvent.change(input, { target: { value: "Ask @bob about budget" } });

    await waitFor(() => {
      expect(screen.getByText("@bob is not in People")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByText("@Bob")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(commitMock.mock.calls.length).toBe(1);
    });
    expect(commitMock.mock.calls[0][1]).toEqual({
      "@bob": { action: "create_person", name: "Bob" },
    });
  });
});

describe("MyDayScreen", () => {
  test("passes Risks only and person filters to views.myDay", async () => {
    const allTasks = [TASK_TODAY_RISK, TASK_TODAY_NORMAL];
    const myDayMock = mock(async (filter?: MyDayFilter) => makeMyDayView(allTasks, filter));

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      myDay: myDayMock,
    });

    renderWithProviders(<MyDayScreen />);

    await waitFor(() => {
      expect(Boolean(screen.queryByText("Fix rounding bug in applyCoupon"))).toBe(true);
      expect(Boolean(screen.queryByText("Review landing page copy"))).toBe(true);
      expect(Boolean(screen.queryByText("Sam Chen"))).toBe(true);
    });

    // Toggle Risks only
    const risksBtn = screen.getByText("Risks only").closest("button")!;
    expect(risksBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(risksBtn);

    await waitFor(() => {
      expect(risksBtn.getAttribute("aria-pressed")).toBe("true");
      expect(Boolean(screen.queryByText("Review landing page copy"))).toBe(false);
    });
    expect(myDayMock.mock.calls.some((call) => call[0]?.risksOnly === true)).toBe(true);

    // Also filter by person Sam Chen
    const personSelect = screen.getByLabelText("Filter by person") as HTMLSelectElement;
    fireEvent.change(personSelect, { target: { value: "sam" } });

    await waitFor(() => {
      expect(
        myDayMock.mock.calls.some((call) => call[0]?.risksOnly === true && call[0]?.person === "sam"),
      ).toBe(true);
    });

    // Rows no longer show a completion checkbox.
    expect(screen.queryByLabelText("Mark done: Fix rounding bug in applyCoupon")).toBeNull();
  });

  test("renders backlog tasks directly in My Day without hiding them behind a toggle", async () => {
    const backlogTask: Task = {
      id: "t-bkl01",
      title: "Plan Q2 architecture review",
      status: "todo",
      priority: "normal",
      risk: false,
      rank: "d",
      people: ["sam"],
      subtasks: [],
      createdAt: "2026-11-24T10:00:00Z",
      project: "website",
    };

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      myDay: mock(async (filter?: MyDayFilter) =>
        makeMyDayView([TASK_TODAY_RISK, backlogTask], filter),
      ),
    });

    renderWithProviders(<MyDayScreen />);

    const backlogTitleLink = await screen.findByRole("link", {
      name: "Plan Q2 architecture review",
    });
    expect(screen.getByRole("heading", { name: "Backlog" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();

    // Row layout: priority icon | title | project | people | links | actions menu (no checkbox).
    const backlogRow = backlogTitleLink.closest(".row");
    expect(backlogRow).toBeTruthy();
    expect(backlogRow?.classList.contains("backlog-row")).toBe(true);
    expect(backlogRow?.querySelector('input[type="checkbox"]')).toBeNull();
    const firstChild = backlogRow?.firstElementChild as HTMLElement | null;
    expect(firstChild?.classList.contains("pri-icon")).toBe(true);
    expect(backlogRow?.querySelector('.task-line-people [title="Sam Chen"]')).toBeTruthy();
    expect(backlogRow?.querySelector(".row-menu-btn")).toBeTruthy();
  });
});

describe("TimeGuardianBar", () => {
  test("renders active block with progressbar, outside-block state, and non-workday state", () => {
    const activeClock: ClockSnapshot = {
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
        name: "Communication",
        type: "communication",
        start: "11:30",
        end: "12:00",
        notify: true,
      },
    };

    const view = render(<TimeGuardianBar clock={activeClock} />);
    expect(view.getByText("Deep work")).toBeTruthy();
    expect(view.getByText("09:00–11:30")).toBeTruthy();
    expect(view.getByText("75 min left")).toBeTruthy();
    const progressbar = view.getByRole("progressbar", { name: "Block progress" });
    expect(progressbar.getAttribute("aria-valuenow")).toBe("50");
    expect(progressbar.getAttribute("aria-valuemin")).toBe("0");
    expect(progressbar.getAttribute("aria-valuemax")).toBe("100");

    // Outside block
    view.rerender(
      <TimeGuardianBar
        clock={{
          today: TODAY,
          time: "12:15",
          isWorkday: true,
          nextWorkday: "2026-11-26",
          currentBlock: null,
          nextBlock: {
            name: "Deep work",
            type: "deep_work",
            start: "12:45",
            end: "15:30",
            notify: true,
          },
        }}
      />,
    );
    expect(view.getByText(/No block right now/)).toBeTruthy();
    expect(view.getByText("Deep work")).toBeTruthy();

    // Non-workday
    view.rerender(
      <TimeGuardianBar
        clock={{
          today: "2026-11-28",
          time: "10:00",
          isWorkday: false,
          nextWorkday: "2026-11-26",
          currentBlock: null,
          nextBlock: null,
        }}
      />,
    );
    expect(view.getByText("Not a workday")).toBeTruthy();
  });

  test("open blockers render blocked tasks and clicking Unblock clears blocked flag via tasks.update", async () => {
    const blockedTask: Task = {
      ...TASK_TODAY_NORMAL,
      id: "t-blk99",
      title: "Wait for API key rotation",
      blocked: true,
    };
    const updateMock = mock(async (_id: string, patch: Record<string, unknown>, etag: string) => ({
      data: { ...blockedTask, ...patch },
      etag: `${etag}-next`,
    }));

    const api = createMockApi({
      myDay: mock(async () => ({
        today: TODAY,
        sections: {
          overdue: [],
          today: [blockedTask],
          inProgress: [],
          waiting: [],
          backlog: [],
        },
        orderedSections: [
          { key: "overdue" as const, label: "Overdue", tasks: [] },
          { key: "today" as const, label: "Today", tasks: [blockedTask] },
          { key: "inProgress" as const, label: "In progress", tasks: [] },
          { key: "waiting" as const, label: "Waiting on others", tasks: [] },
          { key: "backlog" as const, label: "Backlog", tasks: [] },
        ],
        openBlockers: [{ task: blockedTask, ageDays: 2 }],
        summary: {
          totalOpen: 1,
          triage: 0,
          overdue: 0,
          today: 1,
          inProgress: 0,
          waiting: 0,
          backlog: 0,
          risks: 0,
          openBlockers: 1,
        },
      })),
    });
    api.tasks.get = mock(async () => ({ data: blockedTask, etag: "blk-etag-1" }));
    api.tasks.update = updateMock as unknown as InTheLoopApi["tasks"]["update"];
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    renderWithProviders(<MyDayScreen />);

    await screen.findAllByText("Wait for API key rotation");
    expect(screen.getAllByText("Blocked").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "Unblock Wait for API key rotation" }));

    await waitFor(() => {
      expect(updateMock.mock.calls.length).toBe(1);
    });
    expect(updateMock.mock.calls[0][0]).toBe("t-blk99");
    expect(updateMock.mock.calls[0][1]).toEqual({ blocked: undefined });
    expect(updateMock.mock.calls[0][2]).toBe("blk-etag-1");
  });

  test("Next day chip jumps to Monday on a Friday and the due buttons use the next workday", async () => {
    const api = createMockApi();
    api.day.clock = mock(async () => ({
      today: "2026-11-27",
      time: "09:30",
      isWorkday: true,
      nextWorkday: "2026-11-30",
      currentBlock: null,
      nextBlock: null,
    }));
    const baseMyDay = api.views.myDay;
    const myDaySpy = mock(async (filter?: { date?: string }) => baseMyDay(filter as never));
    api.views.myDay = myDaySpy as never;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    renderWithProviders(<MyDayScreen />);

    const dayNav = within(await screen.findByRole("group", { name: "Day selector" }));
    const chip = dayNav.getByRole("button", { name: "Next day" });
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(chip);
    await waitFor(() => {
      expect(myDaySpy.mock.calls.some((call) => call[0]?.date === "2026-11-30")).toBe(true);
    });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
  });

  test("Layout places Pomodoro timer in sidebar above Settings, removes top bar, and My Day shows workday badge, icons, and End workday / Reopen", async () => {
    const api = createMockApi();
    api.day.clock = mock(async () => ({
      today: "2026-11-28",
      time: "09:30",
      isWorkday: false,
      nextWorkday: "2026-11-26",
      currentBlock: null,
      nextBlock: null,
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    const client = createAppQueryClient();
    const { container, unmount } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<MyDayScreen />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Top TimeGuardianBar is removed
    expect(container.querySelector("header.tg")).toBeNull();

    // Pomodoro timer renders inside the left sidebar above Settings
    const timer = await screen.findByRole("timer", { name: "Focus timer" });
    const sidebar = container.querySelector("nav.side");
    expect(sidebar?.contains(timer)).toBe(true);
    const settingsLink = screen.getByRole("link", { name: "Settings" });
    expect(
      Boolean(timer.compareDocumentPosition(settingsLink) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // "Not a workday" badge appears alongside Good morning
    expect(await screen.findByText("Good morning, Alex")).toBeTruthy();
    expect(screen.getByText("Not a workday")).toBeTruthy();

    // The Day log button renders an inline SVG icon; there is no Standup button
    const dayLogBtn = screen.getByRole("button", { name: "Day log" });
    expect(dayLogBtn.querySelector("svg")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Standup" })).toBeNull();

    // End workday button is in the My Day header and opens the shutdown dialog
    const endWorkdayBtn = screen.getByRole("button", { name: "End workday" });
    expect(endWorkdayBtn.closest(".myday-header-row")).toBeTruthy();
    fireEvent.click(endWorkdayBtn);
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    unmount();

    // When workday is closed, My Day header shows closed status and Reopen button
    const reopenMock = mock(async () => ({
      date: TODAY,
      dayState: {
        date: TODAY,
        focus: { completed: 2 },
        shutdown: {
          checklist: {
            reviewRisks: true,
            dayLog: true,
            breadcrumbs: true,
          },
        },
        createdAt: "2026-11-25T09:00:00Z",
        updatedAt: "2026-11-25T17:05:00Z",
      },
      summary: {
        tasksDone: 3,
        tasksForNextWorkday: 1,
        risksReviewed: 0,
        focusSessions: 2,
        breadcrumbCount: 1,
        nextWorkdayDate: "2026-11-26",
      },
      riskTasks: [],
      shutdownBlock: { start: "16:45", end: "17:00", name: "Shutdown ritual" },
      isLateBannerDue: false,
    }));
    const closedApi = createMockApi();
    closedApi.shutdown.state = mock(async () => ({
      date: TODAY,
      dayState: {
        date: TODAY,
        focus: { completed: 2 },
        shutdown: {
          step: 4 as const,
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
      summary: {
        tasksDone: 3,
        tasksForNextWorkday: 1,
        risksReviewed: 0,
        focusSessions: 2,
        breadcrumbCount: 1,
        nextWorkdayDate: "2026-11-26",
      },
      riskTasks: [],
      shutdownBlock: { start: "16:45", end: "17:00", name: "Shutdown ritual" },
      isLateBannerDue: false,
    }));
    closedApi.shutdown.reopen = reopenMock;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = closedApi;

    renderWithProviders(<MyDayScreen />);
    expect(await screen.findByText("Workday closed at 17:04")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(reopenMock.mock.calls.length).toBe(1));
  });

  test("Day selector lets user peek at Tomorrow and future days without allowing looking back", async () => {
    const TOMORROW = "2026-11-26";
    const DAY_AFTER = "2026-11-27";
    const tomorrowTask: Task = {
      ...TASK_TODAY_NORMAL,
      id: "t-tmrw01",
      title: "Prepare sprint demo",
      due: TOMORROW,
    };
    const dayAfterTask: Task = {
      ...TASK_TODAY_NORMAL,
      id: "t-day2",
      title: "Ship release notes",
      due: DAY_AFTER,
    };
    const allTasks = [TASK_TODAY_RISK, tomorrowTask, dayAfterTask];

    const myDayMock = mock(async (filter?: MyDayFilter) => {
      const targetDate = filter?.date ?? TODAY;
      const sections = {
        overdue: allTasks.filter((t) => Boolean(t.due && t.due < targetDate)),
        today: allTasks.filter((t) => t.due === targetDate),
        inProgress: [] as Task[],
        waiting: [] as Task[],
        backlog: [] as Task[],
      };
      return {
        today: targetDate,
        sections,
        orderedSections: [
          { key: "overdue" as const, label: "Overdue", tasks: sections.overdue },
          { key: "today" as const, label: "Today", tasks: sections.today },
          { key: "inProgress" as const, label: "In progress", tasks: sections.inProgress },
          { key: "waiting" as const, label: "Waiting on others", tasks: sections.waiting },
          { key: "backlog" as const, label: "Backlog", tasks: sections.backlog },
        ],
        openBlockers: [],
        summary: {
          totalOpen: sections.overdue.length + sections.today.length,
          triage: 0,
          overdue: sections.overdue.length,
          today: sections.today.length,
          inProgress: 0,
          waiting: 0,
          backlog: 0,
          risks: allTasks.filter((t) => t.risk).length,
          openBlockers: 0,
        },
      };
    });

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      myDay: myDayMock,
    });

    renderWithProviders(<MyDayScreen />);

    await screen.findByText("Fix rounding bug in applyCoupon");

    const dayNav = within(screen.getByRole("group", { name: "Day selector" }));
    const prevBtn = dayNav.getByRole("button", { name: "Previous calendar day" }) as HTMLButtonElement;
    const todayBtn = dayNav.getByRole("button", { name: "Today" });
    const tomorrowBtn = dayNav.getByRole("button", { name: "Next day" });
    const nextBtn = dayNav.getByRole("button", { name: "Next calendar day" }) as HTMLButtonElement;

    // On Today, looking back is disabled
    expect(prevBtn.disabled).toBe(true);
    expect(todayBtn.getAttribute("aria-pressed")).toBe("true");
    expect(tomorrowBtn.getAttribute("aria-pressed")).toBe("false");

    // Click Tomorrow -> peeks at 2026-11-26 and enables Previous day
    fireEvent.click(tomorrowBtn);
    await screen.findByText("Prepare sprint demo");
    expect(myDayMock.mock.calls.some((call) => call[0]?.date === TOMORROW)).toBe(true);
    expect(prevBtn.disabled).toBe(false);
    expect(tomorrowBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/Previewing/)).toBeTruthy();

    // Click Next day -> peeks at 2026-11-27
    fireEvent.click(nextBtn);
    await screen.findByText("Ship release notes");
    expect(myDayMock.mock.calls.some((call) => call[0]?.date === DAY_AFTER)).toBe(true);
    expect(tomorrowBtn.getAttribute("aria-pressed")).toBe("false");

    // Click Previous day -> steps back to Tomorrow
    fireEvent.click(prevBtn);
    await screen.findByText("Prepare sprint demo");
    expect(tomorrowBtn.getAttribute("aria-pressed")).toBe("true");

    // Click Previous day again -> returns to Today and disables Previous day
    fireEvent.click(prevBtn);
    await waitFor(() => {
      expect(prevBtn.disabled).toBe(true);
      expect(todayBtn.getAttribute("aria-pressed")).toBe("true");
    });

    // Jump to +2 days and return directly via Today button
    fireEvent.click(nextBtn);
    fireEvent.click(nextBtn);
    await screen.findByText("Ship release notes");
    fireEvent.click(todayBtn);
    await waitFor(() => {
      expect(prevBtn.disabled).toBe(true);
      expect(todayBtn.getAttribute("aria-pressed")).toBe("true");
    });
  });

  test("search input filters My Day and Triage only when 3 or more characters are entered", async () => {
    const myDayMock = mock(async (filter?: MyDayFilter) => {
      const q = filter?.search?.trim().toLowerCase();
      const tasks =
        q && q.length >= 3
          ? [TASK_TODAY_RISK, TASK_TODAY_NORMAL].filter((t) => t.title.toLowerCase().includes(q))
          : [TASK_TODAY_RISK, TASK_TODAY_NORMAL];
      return makeMyDayView(tasks, filter);
    });
    const listTasksMock = mock(async (_filter?: TaskListFilter) => []);

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      myDay: myDayMock,
      listTasks: listTasksMock,
    });

    renderWithProviders(<MyDayScreen />);

    await screen.findByText("Fix rounding bug in applyCoupon");
    expect(screen.getByText("Review landing page copy")).toBeTruthy();

    const searchInput = screen.getByLabelText("Search tasks and notes") as HTMLInputElement;

    // 2 characters should NOT trigger a search filter
    fireEvent.change(searchInput, { target: { value: "ap" } });
    await waitFor(() => {
      expect(searchInput.value).toBe("ap");
    });
    expect(myDayMock.mock.calls.some((call) => call[0]?.search !== undefined)).toBe(false);
    expect(screen.getByText("Review landing page copy")).toBeTruthy();

    // 3+ characters passes search to views.myDay and tasks.list (Triage)
    fireEvent.change(searchInput, { target: { value: "app" } });
    await waitFor(() => {
      expect(myDayMock.mock.calls.some((call) => call[0]?.search === "app")).toBe(true);
      expect(
        listTasksMock.mock.calls.some(
          (call) => call[0]?.triage === true && call[0]?.search === "app",
        ),
      ).toBe(true);
      expect(screen.queryByText("Review landing page copy")).toBeNull();
    });
    expect(screen.getByText("Fix rounding bug in applyCoupon")).toBeTruthy();

    // Clear button resets search
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => {
      expect(searchInput.value).toBe("");
      expect(screen.getByText("Review landing page copy")).toBeTruthy();
    });
  });
});
