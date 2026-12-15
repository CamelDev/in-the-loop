import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { InTheLoopError } from "@intheloop/core";
import type {
  ClockSnapshot,
  CreateRuleInput,
  Initiative,
  MetaInfo,
  MyDayView,
  Person,
  Project,
  RepeatRule,
  RuleNextInfo,
  ScheduleRunResult,
  InTheLoopApi,
  UpdateRulePatch,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { RecurringScreen } = await import("../src/renderer/src/screens/RecurringScreen.tsx");

const TODAY = "2026-11-25";

const PROJECT_Q1: Project = {
  slug: "q1-planning",
  name: "Q1 planning",
  color: "orange",
  createdAt: "2026-11-01T10:00:00Z",
};

const PROJECT_PERSONAL: Project = {
  slug: "personal",
  name: "Personal",
  color: "purple",
  createdAt: "2026-11-01T10:00:00Z",
};

const INITIATIVE_OPS: Initiative = {
  slug: "ops",
  name: "Operations",
  active: true,
  createdAt: "2026-11-01T10:00:00Z",
};

const PERSON_SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineer",
  createdAt: "2026-11-01T10:00:00Z",
};

const RULE_STANDUP: RepeatRule = {
  id: "r-standup",
  task: {
    title: "Prep standup notes",
    priority: "normal",
    risk: false,
    people: ["sam"],
    project: "q1-planning",
  },
  frequency: "weekly",
  interval: 1,
  weekdays: ["mon", "thu"],
  startDate: "2026-11-23",
  paused: false,
  createdAt: "2026-11-20T09:00:00Z",
};

const RULE_ENDED: RepeatRule = {
  id: "r-ended",
  task: {
    title: "Submit sprint report",
    priority: "high",
    risk: true,
    people: [],
    project: "q1-planning",
  },
  frequency: "daily",
  interval: 1,
  startDate: "2026-11-01",
  endDate: "2026-11-20",
  paused: false,
  createdAt: "2026-11-01T09:00:00Z",
};

const RULE_PAUSED: RepeatRule = {
  id: "r-photos",
  task: {
    title: "Back up photos",
    priority: "later",
    risk: false,
    people: [],
    project: "personal",
  },
  frequency: "weekly",
  interval: 2,
  weekdays: ["sun"],
  startDate: "2026-11-01",
  paused: true,
  createdAt: "2026-11-01T09:00:00Z",
};

const NEXT_INFOS: RuleNextInfo[] = [
  {
    id: "r-standup",
    description: "Every week on Monday and Thursday",
    nextDate: "2026-11-26",
  },
  {
    id: "r-ended",
    description: "Every day",
    nextDate: null,
  },
  {
    id: "r-photos",
    description: "Every 2 weeks on Sunday",
    nextDate: null,
  },
];

function createMockApi(overrides?: {
  listRules?: InTheLoopApi["rules"]["list"];
  createRule?: InTheLoopApi["rules"]["create"];
  updateRule?: InTheLoopApi["rules"]["update"];
  nextRules?: InTheLoopApi["rules"]["next"];
  runSchedule?: InTheLoopApi["schedule"]["run"];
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
    currentBlock: null,
    nextBlock: null,
  };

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
      list: mock(async () => [{ data: PERSON_SAM, etag: "p-sam" }]),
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
      list: mock(async () => [{ data: INITIATIVE_OPS, etag: "init-ops" }]),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    projects: {
      list: mock(async () => [
        { data: PROJECT_Q1, etag: "proj-q1" },
        { data: PROJECT_PERSONAL, etag: "proj-per" },
      ]),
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
      myDay: mock(async (): Promise<MyDayView> => ({
        today: TODAY,
        sections: { overdue: [], today: [], inProgress: [], waiting: [], backlog: [] },
        orderedSections: [
          { key: "overdue", label: "Overdue", tasks: [] },
          { key: "today", label: "Today", tasks: [] },
          { key: "inProgress", label: "In progress", tasks: [] },
          { key: "waiting", label: "Waiting on others", tasks: [] },
          { key: "backlog", label: "Backlog", tasks: [] },
        ],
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
      list:
        overrides?.listRules ??
        mock(async () => [
          { data: RULE_STANDUP, etag: "etag-standup" },
          { data: RULE_ENDED, etag: "etag-ended" },
          { data: RULE_PAUSED, etag: "etag-photos" },
        ]),
      create:
        overrides?.createRule ??
        mock(
          async (input: CreateRuleInput): Promise<WithEtag<RepeatRule>> => ({
            data: {
              id: "r-created",
              task: {
                title: input.task.title,
                priority: input.task.priority ?? "normal",
                risk: input.task.risk ?? false,
                people: input.task.people ?? [],
                project: input.task.project ?? "random",
                ...(input.task.initiative ? { initiative: input.task.initiative } : {}),
              },
              frequency: input.frequency,
              interval: input.interval,
              ...(input.weekdays ? { weekdays: input.weekdays } : {}),
              ...(input.dayOfMonth !== undefined ? { dayOfMonth: input.dayOfMonth } : {}),
              startDate: input.startDate,
              ...(input.endDate ? { endDate: input.endDate } : {}),
              paused: input.paused ?? false,
              createdAt: "2026-11-25T10:00:00Z",
            },
            etag: "etag-new",
          }),
        ),
      update:
        overrides?.updateRule ??
        mock(
          async (
            id: string,
            patch: UpdateRulePatch,
            etag: string,
          ): Promise<WithEtag<RepeatRule>> => ({
            data: {
              ...RULE_STANDUP,
              id,
              ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
            },
            etag: `${etag}-next`,
          }),
        ),
      next: overrides?.nextRules ?? mock(async () => NEXT_INFOS),
    },
    schedule: {
      run:
        overrides?.runSchedule ??
        mock(
          async (): Promise<ScheduleRunResult> => ({
            today: TODAY,
            created: ["t-new1"],
            marked: [],
          }),
        ),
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

function renderRecurringWithLayout() {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/recurring"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/recurring" element={<RecurringScreen />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderRecurringRoute() {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/recurring"]}>
        <Routes>
          <Route path="/recurring" element={<RecurringScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("RecurringScreen", () => {
  test("renders rule descriptions, project chips, next dates, Paused state, sidebar active count, and Pause calls rules.update", async () => {
    const updateRule = mock(
      async (
        id: string,
        patch: UpdateRulePatch,
        etag: string,
      ): Promise<WithEtag<RepeatRule>> => ({
        data: { ...RULE_STANDUP, id, paused: Boolean(patch.paused) },
        etag: `${etag}-next`,
      }),
    );

    window.intheloop = createMockApi({ updateRule });
    renderRecurringWithLayout();

    await waitFor(() => {
      expect(screen.getByText("Prep standup notes")).toBeTruthy();
    });

    // Sidebar badge shows active (non-paused) count: 2 (r-standup + r-ended), not 3
    const nav = screen.getByRole("navigation", { name: "Main" });
    const recurringLink = within(nav).getByRole("link", { name: /Recurring/ });
    expect(within(recurringLink).getByText("2")).toBeTruthy();

    // Active rule with next date
    const standupCard = screen.getByText("Prep standup notes").closest("article")!;
    expect(within(standupCard).getByText("Every week on Monday and Thursday")).toBeTruthy();
    expect(within(standupCard).getByText("Q1 planning")).toBeTruthy();
    expect(within(standupCard).getByText("Next: Thu 26 Nov")).toBeTruthy();
    expect(standupCard.className).not.toContain("paused");

    // Ended active rule shows "No upcoming dates"
    const endedCard = screen.getByText("Submit sprint report").closest("article")!;
    expect(within(endedCard).getByText("No upcoming dates")).toBeTruthy();

    // Paused rule shows .paused class and Paused label + Resume button
    const pausedCard = screen.getByText("Back up photos").closest("article")!;
    expect(pausedCard.className).toContain("paused");
    expect(within(pausedCard).getByText("Every 2 weeks on Sunday")).toBeTruthy();
    expect(within(pausedCard).getByText("Personal")).toBeTruthy();
    expect(within(pausedCard).getByText("Paused")).toBeTruthy();
    expect(within(pausedCard).getByRole("button", { name: "Resume" })).toBeTruthy();

    // Clicking Pause calls rules.update(id, { paused: true }, etag)
    fireEvent.click(within(standupCard).getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(updateRule.mock.calls.length).toBe(1);
    });
    expect(updateRule.mock.calls[0]).toEqual([
      "r-standup",
      { paused: true },
      "etag-standup",
    ]);
  });

  test("switching Repeats to Monthly shows Day of month, updates live Preview, accepts Ends, and submits rules.create", async () => {
    const createRule = mock(
      async (input: CreateRuleInput): Promise<WithEtag<RepeatRule>> => ({
        data: {
          id: "r-monthly",
          task: {
            title: input.task.title,
            priority: input.task.priority ?? "normal",
            risk: input.task.risk ?? false,
            people: input.task.people ?? [],
            project: input.task.project ?? "random",
            ...(input.task.initiative ? { initiative: input.task.initiative } : {}),
          },
          frequency: input.frequency,
          interval: input.interval,
          dayOfMonth: input.dayOfMonth,
          startDate: input.startDate,
          endDate: input.endDate,
          paused: false,
          createdAt: "2026-11-25T10:00:00Z",
        },
        etag: "etag-monthly",
      }),
    );

    window.intheloop = createMockApi({ createRule });
    renderRecurringRoute();

    await waitFor(() => {
      expect(screen.getByLabelText("Task")).toBeTruthy();
    });

    // Initially weekly: weekday toggle group is shown, Day of month is not
    expect(screen.getByRole("group", { name: "Days of the week" })).toBeTruthy();
    expect(screen.queryByLabelText("Day of month")).toBeNull();

    // Fill title
    fireEvent.change(screen.getByLabelText("Task"), {
      target: { value: "Month-end close" },
    });

    // Switch Repeats to Monthly
    fireEvent.change(screen.getByLabelText("Repeats"), {
      target: { value: "monthly" },
    });

    const dayInput = screen.getByLabelText("Day of month") as HTMLInputElement;
    expect(dayInput).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Days of the week" })).toBeNull();

    // Set Day of month to 31 and check live Preview
    fireEvent.change(dayInput, { target: { value: "31" } });
    expect(
      screen.getByText("Every month on the 31st (or the month's last day)"),
    ).toBeTruthy();

    // Set Ends (endDate), Project, Priority, Risk switch, and People checkbox
    fireEvent.change(screen.getByLabelText("Ends"), {
      target: { value: "2027-06-30" },
    });
    fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "q1-planning" },
    });
    fireEvent.change(screen.getByLabelText("Priority"), {
      target: { value: "high" },
    });
    fireEvent.click(screen.getByRole("switch", { name: "Risk" }));
    fireEvent.click(screen.getByLabelText("Sam Chen"));

    fireEvent.click(screen.getByRole("button", { name: "Save repeating task" }));

    await waitFor(() => {
      expect(createRule.mock.calls.length).toBe(1);
    });
    expect(createRule.mock.calls[0]).toEqual([
      {
        task: {
          title: "Month-end close",
          priority: "high",
          risk: true,
          people: ["sam"],
          project: "q1-planning",
        },
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 31,
        startDate: TODAY,
        endDate: "2027-06-30",
      },
    ]);
  });

  test("clicking Run scheduler now calls schedule.run() and displays the result", async () => {
    const runSchedule = mock(
      async (): Promise<ScheduleRunResult> => ({
        today: TODAY,
        created: ["t-101"],
        marked: ["t-102"],
      }),
    );

    window.intheloop = createMockApi({ runSchedule });
    renderRecurringRoute();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run scheduler now" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Run scheduler now" }));

    await waitFor(() => {
      expect(runSchedule.mock.calls.length).toBe(1);
    });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe(
        "Created 1 task · Marked 1 existing task",
      );
    });
  });

  test("editing a rule populates the aside and recovers from disk conflict via ConflictBanner", async () => {
    let attempt = 0;
    const diskRule: RepeatRule = {
      ...RULE_STANDUP,
      task: { ...RULE_STANDUP.task, title: "Prep standup notes (updated on disk)" },
    };

    const updateRule = mock(
      async (
        id: string,
        patch: UpdateRulePatch,
        etag: string,
      ): Promise<WithEtag<RepeatRule>> => {
        attempt++;
        if (attempt === 1) {
          throw new InTheLoopError("conflict", "ETag mismatch", {
            path: `rules/${id}.json`,
            current: { data: diskRule, etag: "etag-disk-2" },
          });
        }
        return {
          data: {
            ...diskRule,
            task: { ...diskRule.task, ...patch.task },
            weekdays: patch.weekdays ?? diskRule.weekdays,
          },
          etag: `${etag}-saved`,
        };
      },
    );

    window.intheloop = createMockApi({ updateRule });
    renderRecurringRoute();

    await waitFor(() => {
      expect(screen.getByText("Prep standup notes")).toBeTruthy();
    });

    const standupCard = screen.getByText("Prep standup notes").closest("article")!;
    fireEvent.click(within(standupCard).getByRole("button", { name: "Edit" }));

    expect(screen.getByRole("heading", { name: "Edit repeating task" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Task"), {
      target: { value: "Prep standup agenda" },
    });
    // Toggle Friday on
    fireEvent.click(screen.getByRole("button", { name: "Friday" }));

    fireEvent.click(screen.getByRole("button", { name: "Save repeating task" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("This changed on disk.");
    });

    // Click Keep mine -> Confirm overwrite -> retries with etag-disk-2
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() => {
      expect(updateRule.mock.calls.length).toBe(2);
    });
    expect(updateRule.mock.calls[1][0]).toBe("r-standup");
    expect(updateRule.mock.calls[1][2]).toBe("etag-disk-2");
    expect(updateRule.mock.calls[1][1]).toEqual({
      task: {
        title: "Prep standup agenda",
        priority: "normal",
        risk: false,
        people: ["sam"],
        project: "q1-planning",
        initiative: undefined,
      },
      frequency: "weekly",
      interval: 1,
      weekdays: ["mon", "thu", "fri"],
      startDate: "2026-11-23",
      endDate: undefined,
    });
  });
});
