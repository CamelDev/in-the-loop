import "./happy-dom-setup.ts";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  ClockSnapshot,
  FocusSnapshot,
  Initiative,
  MarkdownDoc,
  MetaInfo,
  MyDayView,
  Person,
  Project,
  ShutdownStateResult,
  Task,
  InTheLoopApi,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const { Link, MemoryRouter, Route, Routes, useLocation } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { AppRoutes } = await import("../src/renderer/src/App.tsx");
const { BackLink, NavigationHistoryProvider } = await import(
  "../src/renderer/src/components/NavigationHistory.tsx"
);
const { TaskDetailScreen } = await import("../src/renderer/src/screens/TaskDetailScreen.tsx");

const TODAY = "2026-11-25";

const SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineering",
  createdAt: "2026-11-01T09:00:00Z",
};

const WEBSITE_PROJECT: Project = {
  slug: "website",
  name: "Website relaunch",
  color: "blue",
  createdAt: "2026-11-01T09:00:00Z",
};

const CHECKOUT_INITIATIVE: Initiative = {
  slug: "checkout",
  name: "Checkout reliability",
  active: true,
  createdAt: "2026-11-01T09:00:00Z",
};

const TASK_A: Task = {
  id: "t-nav001",
  title: "Review timeline milestones",
  status: "todo",
  priority: "high",
  risk: false,
  rank: "a",
  people: ["sam"],
  subtasks: [],
  createdAt: "2026-11-24T09:00:00Z",
  due: TODAY,
  project: "website",
  initiative: "checkout",
};

function installMockApi(taskOverrides?: Partial<Task>) {
  const savedNotes: Array<[string, string, string | undefined]> = [];
  const removedTasks: Array<[string, string]> = [];
  const updatedPatches: Array<Partial<Task>> = [];
  let currentTask: Task = { ...structuredClone(TASK_A), ...taskOverrides };
  let currentEtag = "etag-1";
  const meta: MetaInfo = {
    config: { schemaVersion: 1, timezone: "UTC", displayName: "Alex" },
    configEtag: "etag-cfg",
    dataPath: "/mock/data",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
  };
  const clock: ClockSnapshot = {
    today: TODAY,
    time: "10:00",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: null,
    nextBlock: null,
  };
  const focus: FocusSnapshot = {
    date: TODAY,
    phase: null,
    status: "idle",
    completed: 0,
    remainingSeconds: 1500,
    sessionNumber: 1,
    longBreakAfter: 4,
  };
  const shutdown: ShutdownStateResult = {
    date: TODAY,
    dayState: {
      schemaVersion: 1,
      date: TODAY,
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
      risks: 0,
      openBlockers: 0,
    },
  };

  const saveNoteMock: InTheLoopApi["tasks"]["note"]["save"] = async (
    id: string,
    text: string,
    etag?: string,
  ): Promise<MarkdownDoc> => {
    savedNotes.push([id, text, etag]);
    return {
      text,
      exists: true,
      etag: "note-etag-2",
    };
  };

  const removeTaskMock: InTheLoopApi["tasks"]["remove"] = async (id: string, etag: string) => {
    removedTasks.push([id, etag]);
  };

  (window as unknown as { intheloop: InTheLoopApi }).intheloop = {
    meta: {
      get: async () => meta,
      problems: async () => ({ problems: [], blockedIntents: [] }),
    },
    tasks: {
      list: async () => [{ data: structuredClone(currentTask), etag: currentEtag }],
      get: async () => ({ data: structuredClone(currentTask), etag: currentEtag }),
      update: async (_id: string, patch: Partial<Task>, etag: string) => {
        updatedPatches.push(patch);
        currentTask = { ...currentTask, ...patch };
        currentEtag = `${etag}-next`;
        return {
          data: structuredClone(currentTask),
          etag: currentEtag,
        };
      },
      remove: removeTaskMock,
      note: {
        get: async () => ({ text: "Existing notes", exists: true, etag: "note-etag-1" }),
        save: saveNoteMock,
      },
    },
    people: { list: async () => [{ data: SAM, etag: "p1" }] },
    initiatives: { list: async () => [{ data: CHECKOUT_INITIATIVE, etag: "i1" }] },
    projects: { list: async () => [{ data: WEBSITE_PROJECT, etag: "pr1" }] },
    rules: { list: async () => [] },
    dayLog: { list: async () => [] },
    views: {
      myDay: async () => myDay,
      wall: async () => [],
      breadcrumbs: async () => null,
    },
    day: {
      get: async () => null,
      clock: async () => clock,
    },
    focus: { state: async () => focus },
    shutdown: { state: async () => shutdown },
    theme: {
      get: async () => ({ mode: "auto" as const, resolved: "day" as const }),
      set: async (mode: "auto" | "day" | "night") => ({
        mode,
        resolved: mode === "night" ? ("night" as const) : ("day" as const),
      }),
    },
    workspaces: {
      list: async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" }),
    },
    events: { on: () => () => {} },
  } as unknown as InTheLoopApi;

  return { savedNotes, removedTasks, updatedPatches };
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>;
}

afterEach(() => {
  cleanup();
});

describe("Smart universal BackLink", () => {
  test("returns to the actual previous view (Timeline, Project, Initiatives with query) and falls back to My Day", async () => {
    installMockApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <NavigationHistoryProvider>
            <LocationProbe />
            <Routes>
              <Route path="/" element={<div>My Day View</div>} />
              <Route
                path="/timeline"
                element={
                  <div>
                    <Link to="/problems">Open Problems</Link>
                    <Link to="/projects/website">Open Website</Link>
                  </div>
                }
              />
              <Route
                path="/projects/:slug"
                element={
                  <div>
                    <Link to="/problems">Open Problems From Project</Link>
                  </div>
                }
              />
              <Route
                path="/initiatives"
                element={
                  <div>
                    <Link to="/tasks/t-nav001">Open Standalone Task</Link>
                  </div>
                }
              />
              <Route
                path="/problems"
                element={
                  <div>
                    <BackLink className="btn" />
                    <Link to="/initiatives?person=sam">Go Initiatives</Link>
                  </div>
                }
              />
              <Route path="/tasks/:id" element={<TaskDetailScreen />} />
            </Routes>
          </NavigationHistoryProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Timeline -> Problems should show "Back to Timeline"
    fireEvent.click(screen.getByText("Open Problems"));
    const backTimeline = await screen.findByRole("link", { name: "Back to Timeline" });
    fireEvent.click(backTimeline);
    expect(screen.getByTestId("loc").textContent).toBe("/timeline");

    // Project -> Problems should show "Back to Website relaunch"
    fireEvent.click(screen.getByText("Open Website"));
    fireEvent.click(await screen.findByText("Open Problems From Project"));
    const backProject = await screen.findByRole("link", { name: "Back to Website relaunch" });
    expect(backProject.getAttribute("href")).toBe("/projects/website");

    // Initiatives?person=sam -> Standalone TaskDetailScreen should show "Back to Initiatives" and preserve query
    fireEvent.click(screen.getByText("Go Initiatives"));
    fireEvent.click(await screen.findByText("Open Standalone Task"));
    const backInit = await screen.findByRole("link", { name: "Back to Initiatives" });
    expect(backInit.getAttribute("href")).toBe("/initiatives?person=sam");
  });

  test("falls back to Back to My Day when there is no prior history", async () => {
    installMockApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/problems"]}>
          <NavigationHistoryProvider>
            <BackLink className="btn" />
          </NavigationHistoryProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const link = await screen.findByRole("link", { name: "Back to My Day" });
    expect(link.getAttribute("href")).toBe("/");
  });
});

describe("Task detail modal dialog over background screen", () => {
  test("clicking a task on Timeline opens a modal over Timeline, handles Esc cleanly, and flushes pending note edits", async () => {
    const { savedNotes } = installMockApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <NavigationHistoryProvider>
            <AppRoutes />
          </NavigationHistoryProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Expand initiative on Timeline to reveal the task link
    await screen.findByRole("button", { name: "Collapse Checkout reliability" });

    const taskLinks = await screen.findAllByRole("link", { name: "Review timeline milestones" });
    fireEvent.click(taskLinks[0]);

    // Modal dialog opens while Timeline remains mounted in background
    const dialog = await screen.findByRole("dialog", { name: "Review timeline milestones" });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Timeline" })).toBeTruthy();

    // Pressing Esc while editing the title reverts title without closing the dialog
    const titleInput = screen.getByLabelText("Task title") as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Temporary title" } });
    fireEvent.keyDown(titleInput, { key: "Escape" });
    expect(titleInput.value).toBe("Review timeline milestones");
    expect(screen.getByRole("dialog", { name: "Review timeline milestones" })).toBeTruthy();

    // Pressing Esc while confirming delete cancels confirmation without closing the dialog
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    expect(screen.getByText("Permanently delete this task?")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Permanently delete this task?")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Review timeline milestones" })).toBeTruthy();

    // Editing notes and pressing Esc immediately flushes the save and closes the modal
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const noteArea = screen.getByLabelText("Task notes") as HTMLTextAreaElement;
    fireEvent.change(noteArea, { target: { value: "Updated notes before Esc" } });
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog") === null).toBe(true);
    });
    expect(savedNotes).toEqual([["t-nav001", "Updated notes before Esc", "note-etag-1"]]);
    // Timeline remained mounted with expanded state intact
    expect(screen.getByRole("heading", { name: "Timeline" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse Checkout reliability" })).toBeTruthy();
  });

  test("deleting a task inside the modal closes the modal back to the background screen", async () => {
    const { removedTasks } = installMockApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <NavigationHistoryProvider>
            <AppRoutes />
          </NavigationHistoryProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "Collapse Checkout reliability" });

    const taskLinks = await screen.findAllByRole("link", { name: "Review timeline milestones" });
    fireEvent.click(taskLinks[0]);

    await screen.findByRole("dialog", { name: "Review timeline milestones" });
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(removedTasks).toEqual([["t-nav001", "etag-1"]]);
      expect(screen.queryByRole("dialog") === null).toBe(true);
    });
    expect(screen.getByRole("heading", { name: "Timeline" })).toBeTruthy();
  });

  test("archiving a done task inside the modal closes the modal back to the background screen", async () => {
    const { updatedPatches } = installMockApi({
      status: "done",
      completedAt: "2026-11-25T10:00:00Z",
    });
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <NavigationHistoryProvider>
            <AppRoutes />
          </NavigationHistoryProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "Collapse Checkout reliability" });

    const taskLinks = await screen.findAllByRole("link", { name: "Review timeline milestones" });
    fireEvent.click(taskLinks[0]);

    const dialog = await screen.findByRole("dialog", { name: "Review timeline milestones" });
    const archiveBtn = within(dialog).getByRole("button", { name: "Archive task" });
    fireEvent.click(archiveBtn);

    await waitFor(() => {
      expect(updatedPatches).toEqual([{ archived: true }]);
      expect(screen.queryByRole("dialog") === null).toBe(true);
    });
    expect(screen.getByRole("heading", { name: "Timeline" })).toBeTruthy();
  });
});
