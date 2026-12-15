import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  ClockSnapshot,
  FocusSnapshot,
  Initiative,
  MetaInfo,
  MyDayView,
  Person,
  Project,
  QuickAddParseResult,
  ShutdownStateResult,
  Task,
  InTheLoopApi,
  UpdateTaskPatch,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

// Import DOM/React modules after happy-dom globals are registered so react-dom binds to happy-dom.
const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { MyDayScreen } = await import("../src/renderer/src/screens/MyDayScreen.tsx");

const TODAY = "2026-11-25";
const TOMORROW = "2026-11-26";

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
  initiative: "website-relaunch",
  createdAt: "2026-11-01T09:00:00Z",
};

const CHECKOUT_INITIATIVE: Initiative = {
  slug: "website-relaunch",
  name: "Website relaunch",
  active: true,
  createdAt: "2026-11-01T09:00:00Z",
};

const TRIAGE_TASK_1: Task = {
  id: "t-tri001",
  title: "Review onboarding checklist",
  project: undefined as unknown as string, // an unassigned task (legacy shape the Triage UI still handles)
  status: "todo",
  priority: "normal",
  risk: false,
  rank: "a",
  people: [],
  subtasks: [],
  createdAt: "2026-11-25T09:00:00Z",
};

const TRIAGE_TASK_2: Task = {
  id: "t-tri002",
  title: "Check vendor invoice",
  project: undefined as unknown as string, // an unassigned task (legacy shape the Triage UI still handles)
  status: "todo",
  priority: "high",
  risk: true,
  blocked: true,
  rank: "b",
  people: [],
  subtasks: [],
  source: { kind: "day_log", date: "2026-11-25" },
  createdAt: "2026-11-25T09:10:00Z",
};

function createMockApi(overrides?: {
  triageTasks?: WithEtag<Task>[];
  triageCount?: number;
  updateTask?: InTheLoopApi["tasks"]["update"];
  moveTask?: InTheLoopApi["tasks"]["move"];
  removeTask?: InTheLoopApi["tasks"]["remove"];
  noteGet?: InTheLoopApi["tasks"]["note"]["get"];
  noteSave?: InTheLoopApi["tasks"]["note"]["save"];
  quickAddParse?: InTheLoopApi["quickAdd"]["parse"];
  quickAddCommit?: InTheLoopApi["quickAdd"]["commit"];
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

  const defaultFocus: FocusSnapshot = {
    date: TODAY,
    phase: null,
    status: "idle",
    completed: 0,
    remainingSeconds: 1500,
    sessionNumber: 1,
    longBreakAfter: 4,
  };

  const defaultShutdown: ShutdownStateResult = {
    date: TODAY,
    dayState: {
      schemaVersion: 1,
      date: TODAY,
      updatedAt: "2026-11-25T09:00:00Z",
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
      nextWorkdayDate: TOMORROW,
    },
    riskTasks: [],
    shutdownBlock: null,
    isLateBannerDue: false,
  };

  const tasksList = overrides?.triageTasks ?? [
    { data: TRIAGE_TASK_1, etag: "etag-tri-1" },
    { data: TRIAGE_TASK_2, etag: "etag-tri-2" },
  ];

  const myDay: MyDayView = {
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
      totalOpen: 5,
      triage: overrides?.triageCount ?? tasksList.length,
      overdue: 2,
      today: 3,
      inProgress: 0,
      waiting: 0,
      backlog: 0,
      risks: 0,
      openBlockers: 0,
    },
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
      list: mock(async () => tasksList),
      get: mock(async () => tasksList[0] ?? { data: TRIAGE_TASK_1, etag: "etag-tri-1" }),
      create: mock(async () => ({ data: TRIAGE_TASK_1, etag: "etag-tri-1" })),
      update:
        overrides?.updateTask ??
        mock(async (id: string, patch: UpdateTaskPatch, etag: string) => ({
          data: { ...(tasksList.find((t) => t.data.id === id)?.data ?? TRIAGE_TASK_1), ...patch },
          etag: `${etag}-next`,
        })),
      remove: overrides?.removeTask ?? mock(async () => undefined),
      complete: mock(async () => ({ data: TRIAGE_TASK_1, etag: "etag-done" })),
      reopen: mock(async () => ({ data: TRIAGE_TASK_1, etag: "etag-open" })),
      move:
        overrides?.moveTask ??
        mock(async (id: string, input) => ({
          data: {
            ...(tasksList.find((t) => t.data.id === id)?.data ?? TRIAGE_TASK_1),
            status: input.status,
          },
          etag: "etag-moved",
        })),
      quickMove: mock(async () => ({ data: TRIAGE_TASK_1, etag: "etag-qm" })),
      note: {
        get: overrides?.noteGet ?? mock(async () => ({ text: "", exists: false })),
        save:
          overrides?.noteSave ??
          mock(async (_id: string, text: string) => ({ text, exists: true, etag: "md-1" })),
      },
    },
    people: {
      list: mock(async () => [{ data: SAM, etag: "p-sam" }]),
      create: mock(async () => ({ data: SAM, etag: "p-sam" })),
      update: mock(async () => ({ data: SAM, etag: "p-sam" })),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    initiatives: {
      list: mock(async () => [{ data: CHECKOUT_INITIATIVE, etag: "init-1" }]),
      create: mock(async () => ({ data: CHECKOUT_INITIATIVE, etag: "init-1" })),
      update: mock(async () => ({ data: CHECKOUT_INITIATIVE, etag: "init-1" })),
    },
    projects: {
      list: mock(async () => [{ data: WEBSITE_PROJECT, etag: "pr-1" }]),
      create: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr-1" })),
      update: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr-1" })),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    quickAdd: {
      parse:
        overrides?.quickAddParse ??
        mock(
          async (text: string): Promise<QuickAddParseResult> => ({
            valid: true,
            title: text,
            priority: "normal",
            risk: false,
            blocked: false,
            people: [],
            choicesNeeded: [],
            warnings: [],
            tokens: [],
          }),
        ),
      commit:
        overrides?.quickAddCommit ??
        mock(async (text: string): Promise<WithEtag<Task>> => ({
          data: {
            ...TRIAGE_TASK_1,
            id: "t-tri003",
            title: text,
          },
          etag: "etag-tri-3",
        })),
    },
    views: {
      myDay: mock(async () => myDay),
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
            workdays: ["mon", "tue", "wed", "thu", "fri"] as (
              | "mon"
              | "tue"
              | "wed"
              | "thu"
              | "fri"
              | "sat"
              | "sun"
            )[],
          },
          etag: "sched-1",
        },
        isDefault: false,
      })),
      save: mock(async (next) => ({ data: next, etag: "sched-2" })),
      testNotification: mock(async () => ({ sent: true })),
    },
    theme: {
      get: mock(async () => ({ mode: "auto" as const, resolved: "day" as const })),
      set: mock(async (mode) => ({
        mode,
        resolved: mode === "night" ? ("night" as const) : ("day" as const),
      })),
    },
    workspaces: {
      list: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      switch: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      addExisting: mock(async () => ({
        changed: false,
        state: { workspaces: [], activeId: null, currentPath: "/mock/data" },
      })),
      remove: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      create: mock(async () => ({
        changed: false,
        state: { workspaces: [], activeId: null, currentPath: "/mock/data" },
      })),
      rename: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      reveal: mock(async () => undefined),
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
    schedule: { run: mock(async () => ({ today: TODAY, created: [], marked: [] })) },
    dayLog: {
      list: mock(async () => [] as string[]),
      get: mock(async () => {
        throw new Error("not implemented");
      }),
      save: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    focus: {
      state: mock(async () => defaultFocus),
      start: mock(async () => defaultFocus),
      pause: mock(async () => defaultFocus),
      resume: mock(async () => defaultFocus),
      reset: mock(async () => defaultFocus),
      skip: mock(async () => defaultFocus),
    },
    shutdown: {
      state: mock(async () => defaultShutdown),
      saveStep: mock(async () => defaultShutdown),
      complete: mock(async () => defaultShutdown),
      reopen: mock(async () => defaultShutdown),
    },
    events: { on: () => () => {} },
  };
}

function renderMyDayRoute() {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<MyDayScreen />} />
            <Route path="/tasks/:id" element={<div>Task detail target</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("My Day Triage container & sidebar badge", () => {
  test("removes Triage menu item, shows orange triage count on My Day link, and renders/hides Triage container", async () => {
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi();
    renderMyDayRoute();

    await screen.findByText("Review onboarding checklist");
    expect(screen.getByText("Check vendor invoice")).toBeTruthy();

    const triageRegion = screen.getByRole("region", { name: "Triage" });
    expect(triageRegion.className).not.toContain("collapsed");
    expect(within(triageRegion).getByText("Day log")).toBeTruthy();
    const vendorCard = within(triageRegion).getByText("Check vendor invoice").closest("article")!;
    expect(within(vendorCard).getAllByText("Blocked").length).toBeGreaterThanOrEqual(2);

    // Collapse Triage into solid orange bar with title and queue count
    const collapseBtn = within(triageRegion).getByRole("button", { name: "Collapse Triage" });
    expect(collapseBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapseBtn);

    expect(triageRegion.className).toContain("collapsed");
    expect(within(triageRegion).getByText("Triage")).toBeTruthy();
    expect(within(triageRegion).getByText("2").className).toContain("triage-count-badge");
    expect(within(triageRegion).queryByText("Review onboarding checklist")).toBeNull();
    expect(within(triageRegion).queryByText("Check vendor invoice")).toBeNull();
    expect(
      within(triageRegion).queryByText("Assign a project to dispatch"),
    ).toBeNull();

    // Expand Triage back via the top-right arrow button
    const expandBtn = within(triageRegion).getByRole("button", { name: "Expand Triage" });
    expect(expandBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expandBtn);

    expect(triageRegion.className).not.toContain("collapsed");
    expect(within(triageRegion).getByText("Review onboarding checklist")).toBeTruthy();
    expect(within(triageRegion).getByText("Check vendor invoice")).toBeTruthy();

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: /Triage/ })).toBeNull();
    const myDayLink = within(nav).getByRole("link", { name: /My Day/ });
    const badge = within(myDayLink).getByText("2");
    expect(badge.className).toContain("nav-badge-triage");

    // Empty triage state: Triage container hidden and My Day badge hidden (even when today/overdue > 0)
    cleanup();
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      triageTasks: [],
      triageCount: 0,
    });
    renderMyDayRoute();

    await screen.findByText("No tasks due today.");
    expect(screen.queryByRole("region", { name: "Triage" })).toBeNull();
    const navEmpty = screen.getByRole("navigation", { name: "Main" });
    const myDayLinkEmpty = within(navEmpty).getByRole("link", { name: "My Day" });
    expect(myDayLinkEmpty.querySelector("small")).toBeNull();
  });

  test("QuickAdd bar, inline note, unassigned save, draft assignment, dispatch, and delete work inside My Day", async () => {
    const updateMock = mock(async (_id: string, patch: UpdateTaskPatch, etag: string) => ({
      data: { ...TRIAGE_TASK_1, ...patch },
      etag: `${etag}-next`,
    }));
    const removeMock = mock(async (_id: string, _etag: string) => undefined);
    const noteGetMock = mock(async (_id: string) => ({
      text: "Existing note body",
      exists: true,
      etag: "note-etag-1",
    }));
    const noteSaveMock = mock(async (_id: string, text: string) => ({
      text,
      exists: true,
      etag: "note-etag-2",
    }));
    const commitMock = mock(async (text: string): Promise<WithEtag<Task>> => ({
      data: { ...TRIAGE_TASK_1, id: "t-tri003", title: text },
      etag: "etag-tri-3",
    }));

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      triageTasks: [{ data: TRIAGE_TASK_1, etag: "etag-tri-1" }],
      updateTask: updateMock as unknown as InTheLoopApi["tasks"]["update"],
      removeTask: removeMock,
      noteGet: noteGetMock,
      noteSave: noteSaveMock,
      quickAddCommit: commitMock,
    });

    renderMyDayRoute();
    await screen.findByText("Review onboarding checklist");

    // Quick Add on MyDayScreen
    const qaInput = screen.getByLabelText("Quick add a task");
    fireEvent.change(qaInput, { target: { value: "Follow up on billing" } });
    const addBtn = screen.getByRole("button", { name: "Add" }) as HTMLButtonElement;
    await waitFor(() => expect(addBtn.disabled).toBe(false));
    fireEvent.click(addBtn);
    await waitFor(() => {
      expect(commitMock.mock.calls.length).toBe(1);
    });
    expect(commitMock.mock.calls[0][0]).toBe("Follow up on billing");

    // Initially unassigned -> dispatch buttons disabled
    const toDoBtn = screen.getByLabelText("Move Review onboarding checklist to To do") as HTMLButtonElement;
    const startBtn = screen.getByLabelText("Start Review onboarding checklist") as HTMLButtonElement;
    expect(toDoBtn.disabled).toBe(true);
    expect(startBtn.disabled).toBe(true);
    expect(screen.getByText("Assign a project to dispatch")).toBeTruthy();

    // Editing Priority while unassigned reveals Save without dispatching
    fireEvent.change(screen.getByLabelText("Priority for Review onboarding checklist"), {
      target: { value: "high" },
    });
    const saveDraftBtn = screen.getByLabelText("Save changes for Review onboarding checklist");
    fireEvent.click(saveDraftBtn);
    await waitFor(() => {
      expect(updateMock.mock.calls.some((c) => c[0] === "t-tri001" && c[1].priority === "high" && !("status" in c[1]))).toBe(true);
    });

    // Inline Note button loads and saves tasks/<id>.md
    fireEvent.click(screen.getByRole("button", { name: "Notes for Review onboarding checklist" }));
    const noteArea = (await screen.findByRole("textbox", {
      name: "Notes for Review onboarding checklist",
    })) as HTMLTextAreaElement;
    await waitFor(() => expect(noteArea.value).toBe("Existing note body"));
    fireEvent.change(noteArea, { target: { value: "Updated note body" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => {
      expect(noteSaveMock.mock.calls.length).toBe(1);
    });
    expect(noteSaveMock.mock.calls[0]).toEqual(["t-tri001", "Updated note body", "note-etag-1"]);

    // Selecting Project, Initiative, People chip, Today, Risk, Blocked stays in draft until dispatched
    const callsBeforeDraft = updateMock.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Project for Review onboarding checklist"), {
      target: { value: "website" },
    });
    fireEvent.change(screen.getByLabelText("Initiative for Review onboarding checklist"), {
      target: { value: "website-relaunch" },
    });
    const peopleGroup = screen.getByRole("group", { name: "People for Review onboarding checklist" });
    fireEvent.click(within(peopleGroup).getByRole("button", { name: "Sam Chen" }));
    const triageRegion = screen.getByRole("region", { name: "Triage" });
    fireEvent.click(within(triageRegion).getByRole("button", { name: "Today" }));
    fireEvent.click(screen.getByLabelText("Risk for Review onboarding checklist"));
    fireEvent.click(screen.getByLabelText("Blocked for Review onboarding checklist"));
    expect(updateMock.mock.calls.length).toBe(callsBeforeDraft);

    expect(toDoBtn.disabled).toBe(false);
    expect(startBtn.disabled).toBe(false);

    // Dispatch via To do sends all draft fields + status: "todo"
    fireEvent.click(toDoBtn);
    await waitFor(() => {
      expect(
        updateMock.mock.calls.some(
          (c) =>
            c[0] === "t-tri001" &&
            c[1].project === "website" &&
            c[1].initiative === "website-relaunch" &&
            Array.isArray(c[1].people) &&
            c[1].people.includes("sam") &&
            c[1].due === TODAY &&
            c[1].risk === true &&
            c[1].blocked === true &&
            c[1].status === "todo",
        ),
      ).toBe(true);
    });

    // Wait for draft to reset after first dispatch, then assign project + person and dispatch via Start -> status: "in_progress"
    await waitFor(() => expect(startBtn.disabled).toBe(true));
    fireEvent.change(screen.getByLabelText("Project for Review onboarding checklist"), {
      target: { value: "website" },
    });
    fireEvent.click(within(peopleGroup).getByRole("button", { name: "Sam Chen" }));
    fireEvent.click(startBtn);
    await waitFor(() => {
      expect(
        updateMock.mock.calls.some(
          (c) =>
            c[0] === "t-tri001" &&
            c[1].project === "website" &&
            Array.isArray(c[1].people) &&
            c[1].people.includes("sam") &&
            c[1].status === "in_progress",
        ),
      ).toBe(true);
    });

    // Confirmed delete
    fireEvent.click(screen.getByLabelText("Delete Review onboarding checklist"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(removeMock.mock.calls.length).toBe(1);
    });
    expect(removeMock.mock.calls[0]).toEqual(["t-tri001", "etag-tri-1"]);
  });

  test("a person or initiative alone does not dispatch a task: only a project does", async () => {
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      triageTasks: [{ data: TRIAGE_TASK_1, etag: "etag-tri-1" }],
    });
    renderMyDayRoute();
    await screen.findByText("Review onboarding checklist");

    const toDoBtn = screen.getByLabelText("Move Review onboarding checklist to To do") as HTMLButtonElement;
    const startBtn = screen.getByLabelText("Start Review onboarding checklist") as HTMLButtonElement;

    fireEvent.change(screen.getByLabelText("Initiative for Review onboarding checklist"), {
      target: { value: "website-relaunch" },
    });
    const peopleGroup = screen.getByRole("group", { name: "People for Review onboarding checklist" });
    fireEvent.click(within(peopleGroup).getByRole("button", { name: "Sam Chen" }));
    expect(toDoBtn.disabled).toBe(true);
    expect(startBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Project for Review onboarding checklist"), {
      target: { value: "website" },
    });
    expect(toDoBtn.disabled).toBe(false);
    expect(startBtn.disabled).toBe(false);
  });

  test("an unassigned task shows Project as None, not the first project", async () => {
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      triageTasks: [{ data: TRIAGE_TASK_1, etag: "etag-tri-1" }],
    });
    renderMyDayRoute();
    await screen.findByText("Review onboarding checklist");

    const projectSelect = screen.getByLabelText(
      "Project for Review onboarding checklist",
    ) as HTMLSelectElement;
    expect(projectSelect.value).toBe("");
    expect(projectSelect.selectedOptions[0]?.textContent).toBe("None");
    expect(
      (screen.getByLabelText("Move Review onboarding checklist to To do") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
