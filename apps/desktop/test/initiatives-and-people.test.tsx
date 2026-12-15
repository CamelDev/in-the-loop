import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  ClockSnapshot,
  CreateInitiativeInput,
  CreatePersonInput,
  CreateProjectInput,
  DeleteImpact,
  Initiative,
  InitiativeSummary,
  MetaInfo,
  MyDayView,
  Person,
  Project,
  Task,
  InTheLoopApi,
  UpdateInitiativePatch,
  UpdatePersonPatch,
  UpdateProjectPatch,
  WallFilter,
  WallItem,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes, useLocation } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { InitiativesScreen } = await import("../src/renderer/src/screens/InitiativesScreen.tsx");
const { PeopleScreen } = await import("../src/renderer/src/screens/PeopleScreen.tsx");
const { ProjectScreen } = await import("../src/renderer/src/screens/ProjectScreen.tsx");

const TODAY = "2026-11-25";

const ANNA_M: Person = {
  slug: "anna",
  name: "Anna Meyer",
  role: "Operations",
  createdAt: "2026-11-01T09:00:00Z",
};

const SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineering",
  createdAt: "2026-11-01T09:00:00Z",
};

const WEBSITE_INITIATIVE: Initiative = {
  slug: "website-relaunch",
  name: "Website relaunch",
  active: true,
  description: "Q4 marketing relaunch",
  createdAt: "2026-11-01T09:00:00Z",
};

const CHECKOUT_INITIATIVE: Initiative = {
  slug: "checkout",
  name: "Checkout reliability",
  active: true,
  createdAt: "2026-11-02T09:00:00Z",
};

const WEBSITE_PROJECT: Project = {
  slug: "website",
  name: "Website",
  color: "blue",
  initiative: "website-relaunch",
  createdAt: "2026-11-01T09:00:00Z",
};

const BLOCKED_TASK: Task = {
  id: "t-blk001",
  title: "Waiting on brand logo files",
  project: "website",
  status: "in_progress",
  priority: "high",
  risk: false,
  blocked: true,
  rank: "a",
  people: ["sam"],
  subtasks: [],
  initiative: "website-relaunch",
  createdAt: "2026-11-23T10:00:00Z",
};

const OPEN_TASK: Task = {
  id: "t-web001",
  title: "Review landing page copy",
  status: "todo",
  priority: "high",
  risk: true,
  rank: "b",
  people: ["sam"],
  subtasks: [],
  createdAt: "2026-11-24T10:00:00Z",
  due: TODAY,
  project: "website",
  initiative: "website-relaunch",
};

const DEFAULT_WALL_ITEMS: WallItem[] = [
  { type: "blocker", task: BLOCKED_TASK, etag: "blk-etag-1", ageDays: 2 },
  { type: "task", task: OPEN_TASK, etag: "task-etag-1" },
];

const DEFAULT_SUMMARY: InitiativeSummary = {
  slug: "website-relaunch",
  name: "Website relaunch",
  description: "Q4 marketing relaunch",
  openTasks: 5,
  overdue: 1,
  openBlockers: 1,
  people: [
    { slug: "sam", name: "Sam Chen", taskCount: 1, blockerCount: 1, total: 2 },
  ],
};

function createMockApi(overrides?: {
  listTasks?: InTheLoopApi["tasks"]["list"];
  updateTask?: InTheLoopApi["tasks"]["update"];
  listPeople?: InTheLoopApi["people"]["list"];
  createPerson?: InTheLoopApi["people"]["create"];
  updatePerson?: InTheLoopApi["people"]["update"];
  deletePersonImpact?: InTheLoopApi["people"]["deleteImpact"];
  deletePerson?: InTheLoopApi["people"]["delete"];
  listInitiatives?: InTheLoopApi["initiatives"]["list"];
  createInitiative?: InTheLoopApi["initiatives"]["create"];
  updateInitiative?: InTheLoopApi["initiatives"]["update"];
  listProjects?: InTheLoopApi["projects"]["list"];
  createProject?: InTheLoopApi["projects"]["create"];
  updateProject?: InTheLoopApi["projects"]["update"];
  deleteProjectImpact?: InTheLoopApi["projects"]["deleteImpact"];
  deleteProject?: InTheLoopApi["projects"]["delete"];
  wall?: InTheLoopApi["views"]["wall"];
  initiativeSummary?: InTheLoopApi["views"]["initiativeSummary"];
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
      list: overrides?.listTasks ?? mock(async () => [{ data: OPEN_TASK, etag: "task-etag-1" }]),
      get: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-1" })),
      create: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-1" })),
      update:
        overrides?.updateTask ??
        mock(async (_id, patch, etag) => ({
          data: { ...BLOCKED_TASK, ...patch },
          etag: `${etag}-next`,
        })),
      remove: mock(async () => undefined),
      complete: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-done" })),
      reopen: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-open" })),
      move: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-move" })),
      quickMove: mock(async () => ({ data: OPEN_TASK, etag: "task-etag-qm" })),
      note: {
        get: mock(async () => ({ text: "", exists: false })),
        save: mock(async () => ({ text: "", exists: true, etag: "md-1" })),
      },
    },
    people: {
      list:
        overrides?.listPeople ??
        mock(async () => [
          { data: ANNA_M, etag: "p-anna" },
          { data: SAM, etag: "p-sam" },
        ]),
      create:
        overrides?.createPerson ??
        mock(
          async (input: CreatePersonInput): Promise<WithEtag<Person>> => ({
            data: {
              slug: input.slug,
              name: input.name,
              createdAt: "2026-11-25T10:00:00Z",
              ...(input.role ? { role: input.role } : {}),
            },
            etag: "p-new",
          }),
        ),
      update:
        overrides?.updatePerson ??
        mock(
          async (slug: string, patch: UpdatePersonPatch, etag: string): Promise<WithEtag<Person>> => ({
            data: { ...ANNA_M, slug, ...patch },
            etag: `${etag}-next`,
          }),
        ),
      deleteImpact:
        overrides?.deletePersonImpact ??
        mock(async (): Promise<DeleteImpact> => ({ tasks: 2, rules: 3 })),
      delete: overrides?.deletePerson ?? mock(async () => undefined),
    },
    initiatives: {
      list:
        overrides?.listInitiatives ??
        mock(async () => [
          { data: WEBSITE_INITIATIVE, etag: "init-web" },
          { data: CHECKOUT_INITIATIVE, etag: "init-chk" },
        ]),
      create:
        overrides?.createInitiative ??
        mock(
          async (input: CreateInitiativeInput): Promise<WithEtag<Initiative>> => ({
            data: {
              slug: input.slug,
              name: input.name,
              active: input.active ?? true,
              createdAt: "2026-11-25T10:00:00Z",
              ...(input.description ? { description: input.description } : {}),
              ...(input.due ? { due: input.due } : {}),
            },
            etag: "init-new",
          }),
        ),
      update:
        overrides?.updateInitiative ??
        mock(
          async (
            slug: string,
            patch: UpdateInitiativePatch,
            etag: string,
          ): Promise<WithEtag<Initiative>> => ({
            data: { ...WEBSITE_INITIATIVE, slug, ...patch },
            etag: `${etag}-next`,
          }),
        ),
    },
    projects: {
      list:
        overrides?.listProjects ?? mock(async () => [{ data: WEBSITE_PROJECT, etag: "proj-web" }]),
      create:
        overrides?.createProject ??
        mock(
          async (input: CreateProjectInput): Promise<WithEtag<Project>> => ({
            data: {
              slug: input.slug,
              name: input.name,
              color: input.color ?? "blue",
              createdAt: "2026-11-25T10:00:00Z",
            },
            etag: "proj-new",
          }),
        ),
      update:
        overrides?.updateProject ??
        mock(
          async (
            slug: string,
            patch: UpdateProjectPatch,
            etag: string,
          ): Promise<WithEtag<Project>> => ({
            data: { ...WEBSITE_PROJECT, slug, ...patch },
            etag: `${etag}-next`,
          }),
        ),
      deleteImpact:
        overrides?.deleteProjectImpact ??
        mock(async (): Promise<DeleteImpact> => ({ tasks: 4, rules: 1 })),
      delete: overrides?.deleteProject ?? mock(async () => undefined),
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
      wall: overrides?.wall ?? mock(async () => DEFAULT_WALL_ITEMS),
      initiativeSummary: overrides?.initiativeSummary ?? mock(async () => DEFAULT_SUMMARY),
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

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>;
}

afterEach(() => {
  cleanup();
});

describe("InitiativesScreen", () => {
  test("combinable filters (initiative + person + Show toggles) pass expected WallFilter to views.wall", async () => {
    const wallMock = mock(async (_filter?: WallFilter) => DEFAULT_WALL_ITEMS);
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      wall: wallMock,
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(wallMock.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Waiting on brand logo files")).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "All initiatives" })).toBeTruthy();
    });

    expect(wallMock.mock.calls[0][0]).toBeUndefined();

    // Select initiative chip
    const initGroup = screen.getByRole("group", { name: "Filter by initiative" });
    fireEvent.click(within(initGroup).getByRole("button", { name: "Checkout reliability" }));

    await waitFor(() => {
      expect(wallMock.mock.calls.some((c) => c[0]?.initiative === "checkout")).toBe(true);
      expect(screen.queryByText(/Mentioned/)).toBeNull();
    });

    // Search input requires at least 3 characters before passing search to views.wall
    const searchInput = screen.getByLabelText("Search tasks and notes") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "lo" } });
    await waitFor(() => {
      expect(searchInput.value).toBe("lo");
    });
    expect(wallMock.mock.calls.some((c) => c[0]?.search !== undefined)).toBe(false);

    fireEvent.change(searchInput, { target: { value: "logo" } });
    await waitFor(() => {
      expect(
        wallMock.mock.calls.some(
          (c) => c[0]?.initiative === "checkout" && c[0]?.search === "logo",
        ),
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => {
      expect(searchInput.value).toBe("");
    });

    // Combine with person chip
    const personGroup = screen.getByRole("group", { name: "Filter by person" });
    fireEvent.click(within(personGroup).getByRole("button", { name: "Sam Chen" }));

    await waitFor(() => {
      expect(
        wallMock.mock.calls.some(
          (c) => c[0]?.initiative === "checkout" && c[0]?.person === "sam",
        ),
      ).toBe(true);
    });

    // Show filter is empty by default (none pressed => shows all active + blocked)
    const showGroup = screen.getByRole("group", { name: "Show item types" });
    const activeBtn = within(showGroup).getByRole("button", { name: "Active" });
    const blockedBtn = within(showGroup).getByRole("button", { name: "Blocked" });
    const archivedBtn = within(showGroup).getByRole("button", { name: "Archived" });
    expect(activeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(blockedBtn.getAttribute("aria-pressed")).toBe("false");
    expect(archivedBtn.getAttribute("aria-pressed")).toBe("false");

    // Clicking Blocked selects only Blocked
    fireEvent.click(blockedBtn);
    await waitFor(() => {
      const lastCall = wallMock.mock.calls[wallMock.mock.calls.length - 1][0];
      expect(lastCall).toEqual({
        initiative: "checkout",
        person: "sam",
        types: ["blocker"],
      });
    });
    expect(blockedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(activeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(archivedBtn.getAttribute("aria-pressed")).toBe("false");

    // Clicking Active selects only Active and unchecks Blocked automatically
    fireEvent.click(activeBtn);
    await waitFor(() => {
      const lastCall = wallMock.mock.calls[wallMock.mock.calls.length - 1][0];
      expect(lastCall).toEqual({
        initiative: "checkout",
        person: "sam",
        types: ["task"],
      });
    });
    expect(activeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(blockedBtn.getAttribute("aria-pressed")).toBe("false");

    // Clicking Archived selects only Archived and unchecks Active automatically
    fireEvent.click(archivedBtn);
    await waitFor(() => {
      const lastCall = wallMock.mock.calls[wallMock.mock.calls.length - 1][0];
      expect(lastCall).toEqual({
        initiative: "checkout",
        person: "sam",
        types: ["archived"],
      });
    });
    expect(archivedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(activeBtn.getAttribute("aria-pressed")).toBe("false");

    // Clicking Archived again clears selection back to empty (all active + blocked)
    fireEvent.click(archivedBtn);
    expect(archivedBtn.getAttribute("aria-pressed")).toBe("false");
    expect(activeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(blockedBtn.getAttribute("aria-pressed")).toBe("false");

    // Changing person with no Show chip selected passes no `types` filter (default active + blocked)
    fireEvent.click(within(personGroup).getByRole("button", { name: "Anna Meyer" }));
    await waitFor(() => {
      const lastCall = wallMock.mock.calls[wallMock.mock.calls.length - 1][0];
      expect(lastCall).toEqual({
        initiative: "checkout",
        person: "anna",
      });
    });
  });

  test("renders archived tasks when Archived filter is toggled on and supports Unarchive", async () => {
    const ARCHIVED_TASK: Task = {
      id: "t-arc999",
      title: "Archived launch checklist",
      project: "website",
      status: "done",
      priority: "normal",
      risk: false,
      archived: true,
      rank: "c",
      people: ["sam"],
      subtasks: [],
      initiative: "website-relaunch",
      createdAt: "2026-11-10T10:00:00Z",
      completedAt: "2026-11-20T10:00:00Z",
    };

    const updateTaskMock = mock(
      async (id: string, patch: Record<string, unknown>, etag: string): Promise<WithEtag<Task>> => ({
        data: { ...ARCHIVED_TASK, id, ...patch },
        etag: `${etag}-next`,
      }),
    );

    const wallMock = mock(async (filter?: WallFilter): Promise<WallItem[]> => {
      if (filter?.types?.includes("archived")) {
        return [
          ...DEFAULT_WALL_ITEMS,
          { type: "archived", task: ARCHIVED_TASK, etag: "arc-etag-1" },
        ];
      }
      return DEFAULT_WALL_ITEMS;
    });

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      wall: wallMock,
      updateTask: updateTaskMock as unknown as InTheLoopApi["tasks"]["update"],
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Waiting on brand logo files");
    expect(screen.queryByText("Archived launch checklist")).toBeNull();

    const showGroup = screen.getByRole("group", { name: "Show item types" });
    fireEvent.click(within(showGroup).getByRole("button", { name: "Archived" }));

    expect(await screen.findByText("Archived launch checklist")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unarchive" }));
    await waitFor(() => {
      expect(updateTaskMock.mock.calls.length).toBe(1);
    });
    expect(updateTaskMock.mock.calls[0]).toEqual(["t-arc999", { archived: undefined }, "arc-etag-1"]);
  });

  test("renders priority icons, infinity icon for undated tasks, Risks show filter, and Priority/Due date sorting", async () => {
    const wallItems: WallItem[] = [
      {
        type: "task",
        etag: "e-later",
        task: {
          ...OPEN_TASK,
          id: "t-lat001",
          title: "Later early due",
          priority: "later",
          risk: false,
          due: "2026-11-26",
        },
      },
      {
        type: "task",
        etag: "e-norm-undated",
        task: {
          ...OPEN_TASK,
          id: "t-nor001",
          title: "Normal undated risk",
          priority: "normal",
          risk: true,
          due: undefined,
        },
      },
      {
        type: "task",
        etag: "e-high-late",
        task: {
          ...OPEN_TASK,
          id: "t-hig001",
          title: "High later due",
          priority: "high",
          risk: true,
          due: "2026-11-29",
        },
      },
      {
        type: "task",
        etag: "e-high-early",
        task: {
          ...OPEN_TASK,
          id: "t-hig002",
          title: "High earlier due",
          priority: "high",
          risk: false,
          due: "2026-11-27",
        },
      },
    ];

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      wall: mock(async () => wallItems),
    });

    const client = createAppQueryClient();
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("High earlier due");

    // Default sort is Priority (high -> normal -> later), then due date ascending
    const getTitles = () =>
      Array.from(container.querySelectorAll(".wall-grid .sticky-task-link")).map(
        (el) => el.textContent,
      );
    expect(getTitles()).toEqual([
      "High earlier due",
      "High later due",
      "Normal undated risk",
      "Later early due",
    ]);

    // Priority icons rendered for all cards (high, normal, later)
    const priIcons = Array.from(container.querySelectorAll(".wall-grid .pri-icon")).map((el) =>
      el.getAttribute("data-priority"),
    );
    expect(priIcons).toEqual(["high", "high", "normal", "later"]);

    // Undated task displays infinity icon (∞)
    const infEl = screen.getByLabelText("No due date");
    expect(infEl.textContent).toBe("∞");

    // Switch Sort to Due date (earliest due first, undated last); sort chips live on the Show row without a Sort label
    const showRow = screen.getByRole("group", { name: "Show item types" });
    const sortGroup = within(showRow).getByRole("group", { name: "Sort items" });
    expect(screen.queryByText("Sort")).toBeNull();
    expect(within(sortGroup).getByRole("button", { name: "↓ By priority" })).toBeTruthy();
    fireEvent.click(within(sortGroup).getByRole("button", { name: "↓ By due date" }));
    expect(getTitles()).toEqual([
      "Later early due",
      "High earlier due",
      "High later due",
      "Normal undated risk",
    ]);

    // Toggle Risks in Show filter -> only risk: true items remain
    const showGroup = screen.getByRole("group", { name: "Show item types" });
    fireEvent.click(within(showGroup).getByRole("button", { name: "Risks" }));
    expect(getTitles()).toEqual(["High later due", "Normal undated risk"]);
  });

  test("creating an initiative with a due date and updating or clearing initiative due date in summary aside", async () => {
    let summaryDue: string | undefined;
    let initEtag = "init-web";
    const createInitMock = mock(
      async (input: CreateInitiativeInput): Promise<WithEtag<Initiative>> => ({
        data: {
          slug: input.slug,
          name: input.name,
          active: input.active ?? true,
          createdAt: "2026-11-25T10:00:00Z",
          ...(input.description ? { description: input.description } : {}),
          ...(input.due ? { due: input.due } : {}),
        },
        etag: "init-new",
      }),
    );
    const updateInitMock = mock(
      async (
        slug: string,
        patch: UpdateInitiativePatch,
        etag: string,
      ): Promise<WithEtag<Initiative>> => {
        if ("due" in patch) {
          summaryDue = patch.due;
        }
        initEtag = `${etag}-next`;
        return {
          data: {
            ...WEBSITE_INITIATIVE,
            slug,
            ...(summaryDue !== undefined ? { due: summaryDue } : {}),
          },
          etag: initEtag,
        };
      },
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      createInitiative: createInitMock,
      updateInitiative: updateInitMock,
      listInitiatives: mock(async () => [
        {
          data: {
            ...WEBSITE_INITIATIVE,
            ...(summaryDue !== undefined ? { due: summaryDue } : {}),
          },
          etag: initEtag,
        },
        { data: CHECKOUT_INITIATIVE, etag: "init-chk" },
      ]),
      initiativeSummary: mock(async () => ({
        ...DEFAULT_SUMMARY,
        ...(summaryDue !== undefined ? { due: summaryDue } : {}),
      })),
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Select Website relaunch from the initiative filter to inspect and edit its due date in the summary aside
    const aside = await screen.findByRole("complementary", { name: "Initiative summary" });
    await waitFor(() => {
      expect(within(aside).getByRole("heading", { level: 2, name: "All initiatives" })).toBeTruthy();
    });
    const filter = screen.getByRole("group", { name: "Filter by initiative" });
    fireEvent.click(within(filter).getByRole("button", { name: /Website relaunch/i }));

    await screen.findByLabelText("Initiative due date");

    // Set due date on summary aside
    fireEvent.change(screen.getByLabelText("Initiative due date"), {
      target: { value: "2027-01-15" },
    });
    await waitFor(() => {
      expect(updateInitMock.mock.calls.length).toBe(1);
    });
    expect(updateInitMock.mock.calls[0]).toEqual([
      "website-relaunch",
      { due: "2027-01-15" },
      "init-web",
    ]);

    // Clear due date once shown in summary aside
    const clearBtn = await screen.findByRole("button", { name: "Clear initiative due date" });
    fireEvent.click(clearBtn);
    await waitFor(() => {
      expect(updateInitMock.mock.calls.length).toBe(2);
    });
    expect(updateInitMock.mock.calls[1]).toEqual([
      "website-relaunch",
      { due: undefined },
      "init-web-next",
    ]);

    // Update color on summary aside
    fireEvent.click(screen.getByLabelText("Initiative color"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Color palette" })).getByRole("button", { name: "Purple" }));
    await waitFor(() => {
      expect(updateInitMock.mock.calls.length).toBe(3);
    });
    expect(updateInitMock.mock.calls[2]).toEqual([
      "website-relaunch",
      { color: "purple" },
      "init-web-next-next",
    ]);

    // Rename inline on summary aside
    fireEvent.click(screen.getByRole("button", { name: "Rename initiative" }));
    const nameInput = screen.getByLabelText("Initiative name");
    fireEvent.change(nameInput, { target: { value: "  Website v2  " } });
    fireEvent.keyDown(nameInput, { key: "Enter" });
    await waitFor(() => {
      expect(updateInitMock.mock.calls.length).toBe(4);
    });
    expect(updateInitMock.mock.calls[3]).toEqual([
      "website-relaunch",
      { name: "Website v2" },
      "init-web-next-next-next",
    ]);

    // Create a new initiative with a due date
    fireEvent.click(screen.getByRole("button", { name: "New initiative" }));
    const newInitSection = screen.getByRole("region", { name: "New initiative" });
    fireEvent.change(within(newInitSection).getByLabelText("Name"), {
      target: { value: "Mobile v2" },
    });
    fireEvent.change(within(newInitSection).getByLabelText("Due date"), {
      target: { value: "2027-02-01" },
    });
    fireEvent.click(within(newInitSection).getByLabelText("Color"));
    fireEvent.click(
      within(within(newInitSection).getByRole("dialog", { name: "Color palette" })).getByRole(
        "button",
        { name: "Green" },
      ),
    );
    fireEvent.click(within(newInitSection).getByRole("button", { name: "Create initiative" }));

    await waitFor(() => {
      expect(createInitMock.mock.calls.length).toBe(1);
    });
    expect(createInitMock.mock.calls[0][0]).toEqual({
      slug: "mobile-v2",
      name: "Mobile v2",
      color: "green",
      due: "2027-02-01",
    });
  });

  test("shows combined All initiatives summary with totals, all active initiatives, and aggregated people when All is selected", async () => {
    const checkoutSummary: InitiativeSummary = {
      slug: "checkout",
      name: "Checkout reliability",
      due: "2026-12-05",
      openTasks: 2,
      overdue: 0,
      openBlockers: 1,
      people: [
        { slug: "sam", name: "Sam Chen", taskCount: 0, blockerCount: 1, total: 1 },
        { slug: "anna", name: "Anna Meyer", taskCount: 1, blockerCount: 0, total: 1 },
      ],
    };

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      initiativeSummary: mock(async (slug: string) =>
        slug === "checkout" ? checkoutSummary : DEFAULT_SUMMARY,
      ),
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const aside = await screen.findByRole("complementary", { name: "Initiative summary" });
    await waitFor(() => {
      expect(within(aside).getByRole("heading", { level: 2, name: "All initiatives" })).toBeTruthy();
      expect(within(aside).getByText("Tasks status")).toBeTruthy();
      expect(within(aside).queryByText("2 active initiatives")).toBeNull();
      expect(within(aside).getByText("7")).toBeTruthy();
      expect(within(aside).getByText("Sam Chen · 3 items (2 blockers)")).toBeTruthy();
      expect(within(aside).getByText("Anna Meyer · 1 item")).toBeTruthy();
    });

    // The aside no longer repeats the initiative list; the filter row handles selection
    expect(within(aside).queryByRole("button", { name: /Website relaunch/i })).toBeNull();
    expect(within(aside).queryByRole("button", { name: /Checkout reliability/i })).toBeNull();

    // Picking an initiative in the filter row switches the summary aside to that single initiative
    const filter = screen.getByRole("group", { name: "Filter by initiative" });
    fireEvent.click(within(filter).getByRole("button", { name: /Checkout reliability/i }));
    await waitFor(() => {
      expect(
        within(aside).getByRole("heading", { level: 2, name: "Checkout reliability" }),
      ).toBeTruthy();
      expect(within(aside).queryByText(/Mentioned/)).toBeNull();
    });
  });

  test("Show archived toggle in Initiative filter row reveals archived initiatives and supports Unarchive initiative", async () => {
    const ARCHIVED_INITIATIVE: Initiative = {
      slug: "legacy-migration",
      name: "Legacy migration",
      active: false,
      archived: true,
      createdAt: "2026-10-01T09:00:00Z",
    };
    const ARCHIVED_INIT_SUMMARY: InitiativeSummary = {
      slug: "legacy-migration",
      name: "Legacy migration",
      openTasks: 0,
      overdue: 0,
      openBlockers: 0,
      people: [],
    };

    const wallMock = mock(async (_filter?: WallFilter) => DEFAULT_WALL_ITEMS);
    const updateInitMock = mock(
      async (
        slug: string,
        patch: UpdateInitiativePatch,
        etag: string,
      ): Promise<WithEtag<Initiative>> => ({
        data: { ...ARCHIVED_INITIATIVE, slug, ...patch },
        etag: `${etag}-next`,
      }),
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listInitiatives: mock(async () => [
        { data: WEBSITE_INITIATIVE, etag: "init-web" },
        { data: ARCHIVED_INITIATIVE, etag: "init-leg" },
      ]),
      wall: wallMock,
      updateInitiative: updateInitMock,
      initiativeSummary: mock(async (slug: string) =>
        slug === "legacy-migration" ? ARCHIVED_INIT_SUMMARY : DEFAULT_SUMMARY,
      ),
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/initiatives"]}>
          <Routes>
            <Route path="/initiatives" element={<InitiativesScreen />} />
            <Route path="/tasks/:id" element={<div>Task target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const initGroup = await screen.findByRole("group", { name: "Filter by initiative" });
    await within(initGroup).findByRole("button", { name: "Website relaunch" });
    expect(within(initGroup).queryByRole("button", { name: /Legacy migration/i })).toBeNull();

    const showArchivedBtn = within(initGroup).getByRole("button", { name: "Show archived" });
    expect(showArchivedBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(showArchivedBtn);

    expect(showArchivedBtn.getAttribute("aria-pressed")).toBe("true");
    const archivedChip = await within(initGroup).findByRole("button", {
      name: "Legacy migration (archived)",
    });
    fireEvent.click(archivedChip);

    await waitFor(() => {
      expect(wallMock.mock.calls.some((c) => c[0]?.initiative === "legacy-migration")).toBe(true);
    });

    const aside = screen.getByRole("complementary", { name: "Initiative summary" });
    const unarchiveBtn = await within(aside).findByRole("button", {
      name: "Unarchive initiative",
    });
    fireEvent.click(unarchiveBtn);

    await waitFor(() => {
      expect(updateInitMock.mock.calls.length).toBe(1);
    });
    expect(updateInitMock.mock.calls[0]).toEqual([
      "legacy-migration",
      { archived: undefined },
      "init-leg",
    ]);

    // Toggling Show archived off clears the selected archived initiative back to All
    fireEvent.click(showArchivedBtn);
    await waitFor(() => {
      expect(within(initGroup).queryByRole("button", { name: /Legacy migration/i })).toBeNull();
      expect(within(initGroup).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe(
        "true",
      );
    });
  });
});

describe("PeopleScreen", () => {
  test("creating a person suggests unique slug (anna-k), Show items navigates to #/initiatives?person=..., Archive calls people.update, and Delete confirms impact", async () => {
    const createPersonMock = mock(
      async (input: CreatePersonInput): Promise<WithEtag<Person>> => ({
        data: {
          slug: input.slug,
          name: input.name,
          role: input.role,
          createdAt: "2026-11-25T10:00:00Z",
        },
        etag: "p-anna-k",
      }),
    );
    const updatePersonMock = mock(
      async (slug: string, patch: UpdatePersonPatch, etag: string): Promise<WithEtag<Person>> => ({
        data: { ...ANNA_M, slug, ...patch },
        etag: `${etag}-next`,
      }),
    );
    const deleteImpactMock = mock(
      async (): Promise<DeleteImpact> => ({ tasks: 2, rules: 3 }),
    );
    const deletePersonMock = mock(async (_slug: string) => undefined);

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      createPerson: createPersonMock,
      updatePerson: updatePersonMock,
      deletePersonImpact: deleteImpactMock,
      deletePerson: deletePersonMock,
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/people"]}>
          <Routes>
            <Route
              path="/people"
              element={
                <>
                  <PeopleScreen />
                  <LocationProbe />
                </>
              }
            />
            <Route
              path="/initiatives"
              element={
                <>
                  <div>Initiatives landing</div>
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText("Anna Meyer");

    // No edit dialog shown by default
    expect(screen.queryByRole("dialog")).toBeNull();

    // Open Edit dialog for Anna Meyer
    const annaRow = screen.getByText("Anna Meyer").closest(".person-row") as HTMLElement;
    fireEvent.click(within(annaRow).getByRole("button", { name: "Edit" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit person" });

    // Archive Anna Meyer
    fireEvent.click(within(editDialog).getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(updatePersonMock.mock.calls.length).toBe(1);
    });
    expect(updatePersonMock.mock.calls[0]).toEqual(["anna", { archived: true }, "p-anna"]);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Re-open Edit dialog and delete person after checking impact counts
    fireEvent.click(within(annaRow).getByRole("button", { name: "Edit" }));
    const editDialog2 = screen.getByRole("dialog", { name: "Edit person" });
    await waitFor(() => {
      expect(
        within(editDialog2).getByText(/Removes Anna Meyer from 2 tasks and 3 repeat rules/),
      ).toBeTruthy();
    });
    fireEvent.click(within(editDialog2).getByRole("button", { name: "Delete person…" }));
    fireEvent.click(within(editDialog2).getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(deletePersonMock.mock.calls.length).toBe(1);
    });
    expect(deletePersonMock.mock.calls[0][0]).toBe("anna");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Create a new person named "Anna Kowalska" -> handle auto-suggests "anna-k" since "anna" is taken
    fireEvent.click(screen.getByRole("button", { name: "New person" }));
    const createDialog = screen.getByRole("dialog", { name: "New person" });
    fireEvent.change(within(createDialog).getByLabelText("Name"), {
      target: { value: "Anna Kowalska" },
    });
    const handleInput = within(createDialog).getByLabelText("Handle") as HTMLInputElement;
    expect(handleInput.value).toBe("anna-k");

    fireEvent.change(within(createDialog).getByLabelText("Role or context"), {
      target: { value: "Finance" },
    });
    fireEvent.click(within(createDialog).getByLabelText("Color"));
    fireEvent.click(
      within(within(createDialog).getByRole("dialog", { name: "Color palette" })).getByRole(
        "button",
        { name: "Orange" },
      ),
    );
    fireEvent.click(within(createDialog).getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(createPersonMock.mock.calls.length).toBe(1);
    });
    expect(createPersonMock.mock.calls[0][0]).toEqual({
      slug: "anna-k",
      name: "Anna Kowalska",
      role: "Finance",
      color: "orange",
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Click Show items for Sam Chen -> navigates to /initiatives?person=sam
    const samRow = screen.getByText("Sam Chen").closest(".person-row")!;
    fireEvent.click(within(samRow as HTMLElement).getByRole("button", { name: "Show items" }));

    await waitFor(() => {
      expect(screen.getByText("Initiatives landing")).toBeTruthy();
      expect(screen.getByTestId("location-probe").textContent).toBe("/initiatives?person=sam");
    });
  });

  test("editing a person's color calls people.update and applies avatar color class", async () => {
    const peopleState: WithEtag<Person>[] = [
      { data: { ...ANNA_M, color: "purple" }, etag: "p-anna" },
    ];
    const updatePersonMock = mock(
      async (slug: string, patch: UpdatePersonPatch, etag: string): Promise<WithEtag<Person>> => {
        const updated: Person = {
          ...peopleState[0].data,
          slug,
          ...patch,
        };
        if ("color" in patch && patch.color === undefined) {
          delete updated.color;
        }
        peopleState[0] = { data: updated, etag: `${etag}-next` };
        return peopleState[0];
      },
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listPeople: mock(async () => [...peopleState]),
      updatePerson: updatePersonMock,
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/people"]}>
          <Routes>
            <Route path="/people" element={<PeopleScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const annaRow = (await screen.findByText("Anna Meyer")).closest(".person-row") as HTMLElement;
    expect(annaRow.querySelector(".av-purple")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(within(annaRow).getByRole("button", { name: "Edit" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit person" });
    const colorTrigger = within(editDialog).getByLabelText("Color");
    expect(colorTrigger.getAttribute("data-color-value")).toBe("purple");

    fireEvent.click(colorTrigger);
    fireEvent.click(
      within(within(editDialog).getByRole("dialog", { name: "Color palette" })).getByRole(
        "button",
        { name: "Teal" },
      ),
    );
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updatePersonMock.mock.calls.length).toBe(1);
    });
    expect(updatePersonMock.mock.calls[0]).toEqual([
      "anna",
      { name: "Anna Meyer", role: "Operations", color: "teal" },
      "p-anna",
    ]);

    await waitFor(() => {
      expect(annaRow.querySelector(".av-teal")).toBeTruthy();
    });
  });
});

describe("Person notes", () => {
  test("shows saved notes as rendered Markdown, and edits are saved through people.update", async () => {
    const peopleState: WithEtag<Person>[] = [
      { data: { ...ANNA_M, notes: "# Café\n\n- likes **email**" }, etag: "p-anna" },
    ];
    const updatePersonMock = mock(
      async (slug: string, patch: UpdatePersonPatch, etag: string): Promise<WithEtag<Person>> => {
        const updated: Person = { ...peopleState[0].data, slug, ...patch };
        if (patch.notes === undefined) delete updated.notes;
        peopleState[0] = { data: updated, etag: `${etag}-next` };
        return peopleState[0];
      },
    );
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listPeople: mock(async () => [...peopleState]),
      updatePerson: updatePersonMock,
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/people"]}>
          <Routes>
            <Route path="/people" element={<PeopleScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const annaRow = (await screen.findByText("Anna Meyer")).closest(".person-row") as HTMLElement;
    fireEvent.click(within(annaRow).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit person" });

    // Existing notes open in preview, rendered as Markdown.
    const preview = within(dialog).getByLabelText("Notes preview");
    expect(preview.querySelector("h1")?.textContent).toBe("Café");
    expect(preview.querySelector("strong")?.textContent).toBe("email");

    fireEvent.click(within(dialog).getByRole("button", { name: "Edit", pressed: false }));
    const box = within(dialog).getByLabelText("Notes") as HTMLTextAreaElement;
    expect(box.value).toBe("# Café\n\n- likes **email**");
    fireEvent.change(box, { target: { value: "Call after 10" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updatePersonMock.mock.calls.length).toBe(1);
    });
    expect(updatePersonMock.mock.calls[0][1]).toEqual({
      name: "Anna Meyer",
      role: "Operations",
      notes: "Call after 10",
    });
  });

  test("clearing the notes sends no notes value", async () => {
    const updatePersonMock = mock(
      async (slug: string, _patch: UpdatePersonPatch, etag: string): Promise<WithEtag<Person>> => ({
        data: { ...ANNA_M, slug },
        etag: `${etag}-next`,
      }),
    );
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listPeople: mock(async () => [{ data: { ...ANNA_M, notes: "old" }, etag: "p-anna" }]),
      updatePerson: updatePersonMock,
    });
    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/people"]}>
          <Routes>
            <Route path="/people" element={<PeopleScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const annaRow = (await screen.findByText("Anna Meyer")).closest(".person-row") as HTMLElement;
    fireEvent.click(within(annaRow).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit person" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit", pressed: false }));
    fireEvent.change(within(dialog).getByLabelText("Notes"), { target: { value: "  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(updatePersonMock.mock.calls.length).toBe(1);
    });
    expect("notes" in updatePersonMock.mock.calls[0][1] && updatePersonMock.mock.calls[0][1].notes !== undefined).toBe(false);
  });
});

describe("Projects creation and deletion", () => {
  test("creating a project from Layout sidebar and deleting a project from ProjectScreen with impact confirmation", async () => {
    const projectsState: WithEtag<Project>[] = [{ data: WEBSITE_PROJECT, etag: "proj-web" }];

    const listProjectsMock = mock(async () => [...projectsState]);
    const createProjectMock = mock(
      async (input: CreateProjectInput): Promise<WithEtag<Project>> => {
        const created: WithEtag<Project> = {
          data: {
            slug: input.slug,
            name: input.name,
            color: input.color ?? "blue",
            createdAt: "2026-11-25T10:00:00Z",
          },
          etag: "proj-new-etag",
        };
        projectsState.push(created);
        return created;
      },
    );
    const deleteImpactMock = mock(
      async (): Promise<DeleteImpact> => ({ tasks: 0, rules: 0 }),
    );
    const deleteProjectMock = mock(async (_slug: string) => {
      const idx = projectsState.findIndex((p) => p.data.slug === _slug);
      if (idx !== -1) projectsState.splice(idx, 1);
    });

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listTasks: mock(async (filter) =>
        filter?.project === "website" ? [{ data: OPEN_TASK, etag: "task-etag-1" }] : [],
      ),
      listProjects: listProjectsMock,
      createProject: createProjectMock,
      deleteProjectImpact: deleteImpactMock,
      deleteProject: deleteProjectMock,
    });

    const client = createAppQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/projects/website"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<div>My Day landing</div>} />
              <Route path="/projects/:slug" element={<ProjectScreen />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByRole("heading", { name: "Website" });

    // Create a project via Layout's "+" button
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = screen.getByRole("dialog", { name: "New project" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Q1 planning" } });
    expect((within(dialog).getByLabelText("Slug") as HTMLInputElement).value).toBe("q1-planning");
    fireEvent.click(within(dialog).getByLabelText("Color"));
    fireEvent.click(
      within(within(dialog).getByRole("dialog", { name: "Color palette" })).getByRole("button", {
        name: "Orange",
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));

    await waitFor(() => {
      expect(createProjectMock.mock.calls.length).toBe(1);
    });
    expect(createProjectMock.mock.calls[0][0]).toEqual({
      slug: "q1-planning",
      name: "Q1 planning",
      color: "orange",
    });

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Q1 planning" })).toBeTruthy();
    });

    // Delete Q1 planning directly from the header Delete button
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.getByText(/This project has no tasks\./)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(deleteProjectMock.mock.calls.length).toBe(1);
    });
    expect(deleteProjectMock.mock.calls[0][0]).toBe("q1-planning");
    await waitFor(() => {
      expect(screen.getByText("My Day landing")).toBeTruthy();
    });
  });
});
