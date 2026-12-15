import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { InTheLoopError, type MarkdownDoc, type UpdateTaskPatch } from "@intheloop/core";
import type {
  ClockSnapshot,
  Initiative,
  MetaInfo,
  Person,
  Project,
  Task,
  InTheLoopApi,
  WithEtag,
} from "../src/renderer/src/api/types.ts";

// Import DOM/React modules after happy-dom globals are registered so react-dom binds to happy-dom.
const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { ProjectScreen } = await import("../src/renderer/src/screens/ProjectScreen.tsx");
const { TaskDetailScreen } = await import("../src/renderer/src/screens/TaskDetailScreen.tsx");
const { renderSafeMarkdown } = await import("../src/renderer/src/utils/markdown.ts");

const TODAY = "2026-11-25";
const TOMORROW = "2026-11-26";

const SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineering",
  createdAt: "2026-11-01T09:00:00Z",
};

const ANNA: Person = {
  slug: "anna-k",
  name: "Anna Kowalska",
  role: "Design",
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

const TASK_TODO_RISK: Task = {
  id: "t-risk01",
  title: "Fix rounding bug in applyCoupon",
  status: "todo",
  priority: "high",
  risk: true,
  rank: "a",
  people: ["sam"],
  subtasks: [{ title: "Write failing test", done: false }],
  createdAt: "2026-11-24T17:01:00Z",
  due: TODAY,
  project: "website",
  initiative: "checkout",
};

const TASK_IN_PROGRESS_LATER: Task = {
  id: "t-prog01",
  title: "Audit footer links",
  status: "in_progress",
  priority: "normal",
  risk: false,
  rank: "b",
  people: ["anna-k"],
  subtasks: [],
  createdAt: "2026-11-20T10:00:00Z",
  due: "2026-12-10",
  project: "website",
};

const TASK_DONE: Task = {
  id: "t-done01",
  title: "Set up staging DNS",
  status: "done",
  priority: "later",
  risk: false,
  rank: "c",
  people: [],
  subtasks: [],
  createdAt: "2026-11-18T10:00:00Z",
  completedAt: "2026-11-23T12:00:00Z",
  project: "website",
};

function createMockApi(overrides?: {
  listTasks?: InTheLoopApi["tasks"]["list"];
  getTask?: InTheLoopApi["tasks"]["get"];
  updateTask?: InTheLoopApi["tasks"]["update"];
  removeTask?: InTheLoopApi["tasks"]["remove"];
  moveTask?: InTheLoopApi["tasks"]["move"];
  getNote?: InTheLoopApi["tasks"]["note"]["get"];
  saveNote?: InTheLoopApi["tasks"]["note"]["save"];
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
      list:
        overrides?.listTasks ??
        mock(async () => [
          { data: TASK_TODO_RISK, etag: "etag-1" },
          { data: TASK_IN_PROGRESS_LATER, etag: "etag-2" },
          { data: TASK_DONE, etag: "etag-3" },
        ]),
      get:
        overrides?.getTask ??
        mock(async () => ({ data: structuredClone(TASK_TODO_RISK), etag: "etag-1" })),
      create: mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-new" })),
      update:
        overrides?.updateTask ??
        mock(async (_id, patch, etag) => ({
          data: { ...TASK_TODO_RISK, ...patch },
          etag: `${etag}-next`,
        })),
      remove: overrides?.removeTask ?? mock(async () => undefined),
      complete: mock(async () => ({
        data: { ...TASK_TODO_RISK, status: "done" as const, completedAt: "2026-11-25T10:00:00Z" },
        etag: "etag-done",
      })),
      reopen: mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-open" })),
      move: overrides?.moveTask ?? mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-move" })),
      quickMove: mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-qm" })),
      note: {
        get:
          overrides?.getNote ??
          mock(async (): Promise<MarkdownDoc> => ({
            text: "Initial notes",
            exists: true,
            etag: "note-etag-1",
          })),
        save:
          overrides?.saveNote ??
          mock(async (_id, text): Promise<MarkdownDoc> => ({
            text,
            exists: true,
            etag: "note-etag-2",
          })),
      },
    },
    people: {
      list: mock(async () => [
        { data: SAM, etag: "p1" },
        { data: ANNA, etag: "p2" },
      ]),
      create: mock(async () => ({ data: SAM, etag: "p1" })),
      update: mock(async () => ({ data: SAM, etag: "p1" })),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    initiatives: {
      list: mock(async () => [{ data: CHECKOUT_INITIATIVE, etag: "init-1" }]),
      create: mock(async () => ({ data: CHECKOUT_INITIATIVE, etag: "init-1" })),
      update: mock(async () => ({ data: CHECKOUT_INITIATIVE, etag: "init-1" })),
    },
    projects: {
      list: mock(async () => [{ data: WEBSITE_PROJECT, etag: "pr1" }]),
      create: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr1" })),
      update: mock(async () => ({ data: WEBSITE_PROJECT, etag: "pr1" })),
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

function renderProjectRoute(slug = "website") {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/projects/${slug}`]}>
        <Routes>
          <Route path="/projects/:slug" element={<ProjectScreen />} />
          <Route path="/tasks/:id" element={<div>Task target</div>} />
          <Route path="/" element={<div>My Day target</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderTaskRoute(taskId = "t-risk01") {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/tasks/${taskId}`]}>
        <Routes>
          <Route path="/tasks/:id" element={<TaskDetailScreen />} />
          <Route path="/projects/:slug" element={<div>Project landing</div>} />
          <Route path="/recurring" element={<div>Recurring landing</div>} />
          <Route path="/" element={<div>My Day landing</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("renderSafeMarkdown", () => {
  test("escapes raw HTML tags, neutralizes javascript: links, and allows https: links with target=_blank", () => {
    const html = renderSafeMarkdown(
      [
        `<script>alert(1)</script>`,
        `<img src=x onerror="alert(2)">`,
        `[bad](javascript:alert(3))`,
        `[insecure](http://example.com)`,
        `[good](https://example.com/docs)`,
      ].join("\n\n"),
    );

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain(`href="javascript:`);
    expect(html).not.toContain(`href="http://`);
    expect(html).toContain('<span class="md-unsafe-link">insecure</span>');
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});

describe("ProjectScreen", () => {
  test("renders 3 columns, switches to List view, filters by Risks only and Due this week, and invokes tasks.move on drag-and-drop", async () => {
    const moveMock = mock(
      async (
        _id: string,
        _input: Parameters<InTheLoopApi["tasks"]["move"]>[1],
      ): Promise<WithEtag<Task>> => ({
        data: { ...TASK_TODO_RISK, status: "in_progress" as const },
        etag: "etag-moved",
      }),
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listTasks: mock(async () => [
        { data: TASK_TODO_RISK, etag: "etag-1" },
        { data: TASK_IN_PROGRESS_LATER, etag: "etag-2" },
        { data: TASK_DONE, etag: "etag-3" },
      ]),
      moveTask: moveMock,
    });

    renderProjectRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Website relaunch" })).toBeTruthy();
      expect(screen.getByRole("region", { name: "To do" })).toBeTruthy();
      expect(screen.getByRole("region", { name: "In progress" })).toBeTruthy();
      expect(screen.getByRole("region", { name: "Done" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "In review" })).toBeNull();
      expect(screen.getByText("Fix rounding bug in applyCoupon")).toBeTruthy();
      expect(screen.getByText("Audit footer links")).toBeTruthy();
    });

    // Simulate drag-and-drop of TASK_TODO_RISK onto "In progress" column (which already has TASK_IN_PROGRESS_LATER)
    const draggedCard = screen.getByText("Fix rounding bug in applyCoupon").closest("article")!;
    const inProgressCol = screen.getByRole("region", { name: "In progress" });

    const transferData: Record<string, string> = {};
    const dataTransfer = {
      effectAllowed: "move",
      setData: (type: string, val: string) => {
        transferData[type] = val;
      },
      getData: (type: string) => transferData[type] ?? "",
    };

    fireEvent.dragStart(draggedCard, { dataTransfer });
    fireEvent.dragOver(inProgressCol, { dataTransfer });
    fireEvent.drop(inProgressCol, { dataTransfer });

    await waitFor(() => {
      expect(moveMock.mock.calls.length).toBe(1);
    });
    expect(moveMock.mock.calls[0][0]).toBe("t-risk01");
    expect(moveMock.mock.calls[0][1]).toEqual({
      status: "in_progress",
      beforeId: "t-prog01",
    });

    // Switch to List view
    const listBtn = screen.getByRole("button", { name: "List" });
    fireEvent.click(listBtn);
    await waitFor(() => {
      expect(listBtn.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("link", { name: "Fix rounding bug in applyCoupon" })).toBeTruthy();
    });

    // Filter by Risks only
    const risksBtn = screen.getByRole("button", { name: "Risks only" });
    fireEvent.click(risksBtn);
    await waitFor(() => {
      expect(risksBtn.getAttribute("aria-pressed")).toBe("true");
      expect(Boolean(screen.queryByText("Fix rounding bug in applyCoupon"))).toBe(true);
      expect(Boolean(screen.queryByText("Audit footer links"))).toBe(false);
    });

    // Reset Risks only, then filter by Due this week
    fireEvent.click(risksBtn);
    const dueWeekBtn = screen.getByRole("button", { name: "Due this week" });
    fireEvent.click(dueWeekBtn);
    await waitFor(() => {
      expect(dueWeekBtn.getAttribute("aria-pressed")).toBe("true");
      expect(Boolean(screen.queryByText("Fix rounding bug in applyCoupon"))).toBe(true);
      expect(Boolean(screen.queryByText("Audit footer links"))).toBe(false);
    });
  });

  test("filters by Initiatives dropdown (including project roll-up and No initiative) and supports archiving and Show archived", async () => {
    const ARCHIVED_DONE: Task = {
      ...TASK_DONE,
      id: "t-arch01",
      title: "Old archived website task",
      archived: true,
    };

    const updateTaskMock = mock(
      async (id: string, patch: UpdateTaskPatch, etag: string): Promise<WithEtag<Task>> => ({
        data: { ...TASK_DONE, id, ...patch },
        etag: `${etag}-next`,
      }),
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listTasks: mock(async () => [
        { data: TASK_TODO_RISK, etag: "etag-1" },
        { data: TASK_IN_PROGRESS_LATER, etag: "etag-2" },
        { data: TASK_DONE, etag: "etag-3" },
        { data: ARCHIVED_DONE, etag: "etag-arch" },
      ]),
      updateTask: updateTaskMock,
    });

    renderProjectRoute();

    await waitFor(() => {
      expect(screen.getByText("Fix rounding bug in applyCoupon")).toBeTruthy();
      expect(screen.getByText("Audit footer links")).toBeTruthy();
    });

    // Archived task is hidden by default
    expect(screen.queryByText("Old archived website task")).toBeNull();

    // Show archived reveals it with Unarchive button
    const showArchivedBtn = screen.getByRole("button", { name: "Show archived" });
    fireEvent.click(showArchivedBtn);
    await waitFor(() => {
      expect(showArchivedBtn.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByText("Old archived website task")).toBeTruthy();
    });

    // Unarchive archived task
    fireEvent.click(screen.getByRole("button", { name: "Unarchive: Old archived website task" }));
    await waitFor(() => {
      expect(updateTaskMock.mock.calls.length).toBe(1);
    });
    expect(updateTaskMock.mock.calls[0]).toEqual(["t-arch01", { archived: undefined }, "etag-arch"]);

    // Archive all done archives only unarchived done tasks
    fireEvent.click(screen.getByRole("button", { name: "Archive all done" }));
    await waitFor(() => {
      expect(updateTaskMock.mock.calls.length).toBe(2);
    });
    expect(updateTaskMock.mock.calls[1]).toEqual(["t-done01", { archived: true }, "etag-3"]);

    // Initiatives dropdown filter: TASK_TODO_RISK has initiative "checkout", TASK_IN_PROGRESS_LATER has none
    const initSelect = screen.getByLabelText("Initiatives") as HTMLSelectElement;
    fireEvent.change(initSelect, { target: { value: "checkout" } });
    await waitFor(() => {
      expect(screen.getByText("Fix rounding bug in applyCoupon")).toBeTruthy();
      expect(screen.queryByText("Audit footer links")).toBeNull();
    });

    // No initiative shows only tasks with no initiative
    fireEvent.change(initSelect, { target: { value: "__none__" } });
    await waitFor(() => {
      expect(screen.queryByText("Fix rounding bug in applyCoupon")).toBeNull();
      expect(screen.getByText("Audit footer links")).toBeTruthy();
    });
  });

  test("supports inline name edit, dot color picker auto-save, toolbar view toggle, and disables Archive/Delete when open tasks exist", async () => {
    const updateProjectMock = mock(
      async (_slug: string, patch: { name?: string; color?: string; archived?: boolean }, etag: string) => ({
        data: { ...WEBSITE_PROJECT, ...patch } as Project,
        etag: `${etag}-next`,
      }),
    );

    const api = createMockApi();
    api.projects.update = updateProjectMock;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    renderProjectRoute();

    await screen.findByRole("heading", { name: "Website relaunch" });

    // No Manage project button
    expect(screen.queryByRole("button", { name: "Manage project" })).toBeNull();

    // View mode toggle is in the toolbar row alongside filters
    const toolbar = screen.getByRole("group", { name: "Filters" }).closest(".project-toolbar");
    expect(toolbar).toBeTruthy();
    expect(toolbar?.querySelector('[aria-label="View"]')).toBeTruthy();

    // Archive and Delete are disabled because open tasks exist
    const archiveBtn = screen.getByRole("button", { name: "Archive" }) as HTMLButtonElement;
    const deleteBtn = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(archiveBtn.disabled).toBe(true);
    expect(deleteBtn.disabled).toBe(true);

    // Inline rename auto-saves on blur
    fireEvent.click(screen.getByRole("button", { name: "Rename project" }));
    const nameInput = screen.getByLabelText("Project name") as HTMLInputElement;
    expect(nameInput.value).toBe("Website relaunch");
    fireEvent.change(nameInput, { target: { value: "Website 2.0" } });
    fireEvent.blur(nameInput);

    await waitFor(() => {
      expect(updateProjectMock.mock.calls.length).toBe(1);
    });
    expect(updateProjectMock.mock.calls[0]).toEqual(["website", { name: "Website 2.0" }, "pr1"]);

    // Large color dot opens ColorPicker and auto-saves immediately on swatch selection
    fireEvent.click(screen.getByRole("button", { name: "Change project color" }));
    fireEvent.click(screen.getByRole("button", { name: "Green" }));

    await waitFor(() => {
      expect(updateProjectMock.mock.calls.length).toBe(2);
    });
    expect(updateProjectMock.mock.calls[1]).toEqual(["website", { color: "green" }, "pr1"]);
  });

  test("allows archiving and deleting a project that only has done tasks", async () => {
    const updateProjectMock = mock(
      async (_slug: string, patch: { name?: string; color?: string; archived?: boolean }, etag: string) => ({
        data: { ...WEBSITE_PROJECT, ...patch } as Project,
        etag: `${etag}-next`,
      }),
    );
    const deleteProjectMock = mock(async () => undefined);

    const api = createMockApi({
      listTasks: mock(async () => [{ data: TASK_DONE, etag: "etag-3" }]),
    });
    api.projects.update = updateProjectMock;
    api.projects.delete = deleteProjectMock;
    api.projects.deleteImpact = mock(async () => ({ tasks: 1, rules: 0 }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    renderProjectRoute();

    await screen.findByRole("heading", { name: "Website relaunch" });

    const archiveBtn = screen.getByRole("button", { name: "Archive" }) as HTMLButtonElement;
    const deleteBtn = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    expect(archiveBtn.disabled).toBe(false);
    expect(deleteBtn.disabled).toBe(false);

    // Archive project
    fireEvent.click(archiveBtn);
    await waitFor(() => {
      expect(updateProjectMock.mock.calls.length).toBe(1);
    });
    expect(updateProjectMock.mock.calls[0]).toEqual(["website", { archived: true }, "pr1"]);

    // Delete project with confirmation showing done task count
    fireEvent.click(deleteBtn);
    expect(
      screen.getByText(/This will also permanently delete 1 done task and their notes\./),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(deleteProjectMock.mock.calls.length).toBe(1);
    });
    expect(deleteProjectMock.mock.calls[0]).toEqual(["website"]);
    await waitFor(() => {
      expect(screen.getByText("My Day target")).toBeTruthy();
    });
  });
});

describe("TaskDetailScreen", () => {
  test("task with no project shows the placeholder, not the first project, and adding a person sends only people", async () => {
    const noProject: Task = { ...TASK_TODO_RISK, project: undefined, initiative: undefined, people: [] };
    delete (noProject as { project?: string }).project;
    const updateMock = mock(async (_id: string, patch: UpdateTaskPatch, etag: string) => ({
      data: { ...noProject, ...patch } as Task,
      etag: `${etag}-next`,
    }));
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      getTask: mock(async () => ({ data: structuredClone(noProject), etag: "etag-1" })),
      updateTask: updateMock,
    });

    renderTaskRoute();

    const projectSelect = (await screen.findByLabelText("Project")) as HTMLSelectElement;
    expect(projectSelect.value).toBe("");
    expect(projectSelect.selectedOptions[0]?.textContent).toBe("Choose a project…");

    fireEvent.change(screen.getByLabelText("Add person"), { target: { value: "sam" } });

    await waitFor(() => expect(updateMock.mock.calls.length).toBe(1));
    expect(updateMock.mock.calls[0][1]).toEqual({ people: ["sam"] });
  });

  test("handles title conflict: keeps user draft, Reload restores disk title, and Keep mine retries with current.etag", async () => {
    const diskTask: Task = {
      ...TASK_TODO_RISK,
      title: "Disk updated title",
    };

    let taskState: WithEtag<Task> = { data: structuredClone(TASK_TODO_RISK), etag: "etag-1" };
    const getMock = mock(async () => structuredClone(taskState));

    let failFirstUpdate = true;
    const updateMock = mock(async (_id: string, patch: { title?: string }, etag: string) => {
      if (failFirstUpdate) {
        failFirstUpdate = false;
        taskState = { data: diskTask, etag: "etag-disk-2" };
        throw new InTheLoopError("conflict", "tasks/t-risk01.json changed on disk", {
          path: "tasks/t-risk01.json",
          current: taskState,
        });
      }
      const next: WithEtag<Task> = {
        data: { ...taskState.data, ...patch },
        etag: `${etag}-saved`,
      };
      taskState = next;
      return next;
    });

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      getTask: getMock,
      updateTask: updateMock,
    });

    renderTaskRoute();

    const titleInput = (await screen.findByLabelText("Task title")) as HTMLInputElement;
    expect(titleInput.value).toBe("Fix rounding bug in applyCoupon");

    // Edit title and commit via Enter -> triggers conflict
    fireEvent.change(titleInput, { target: { value: "My edited title" } });
    fireEvent.keyDown(titleInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByText("This changed on disk.")).toBeTruthy();
    });
    // Keeps user's draft in input
    expect(titleInput.value).toBe("My edited title");

    // Click Keep mine -> Confirm overwrite -> retries with current.etag ("etag-disk-2")
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() => {
      expect(updateMock.mock.calls.length).toBe(2);
    });
    expect(updateMock.mock.calls[1][0]).toBe("t-risk01");
    expect(updateMock.mock.calls[1][1]).toEqual({ title: "My edited title" });
    expect(updateMock.mock.calls[1][2]).toBe("etag-disk-2");
    await waitFor(() => {
      expect(screen.queryByText("This changed on disk.")).toBeNull();
    });

    // Trigger another conflict and verify Reload restores disk title
    failFirstUpdate = true;
    fireEvent.change(titleInput, { target: { value: "Another conflicting edit" } });
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(screen.getByText("This changed on disk.")).toBeTruthy();
    });
    expect(titleInput.value).toBe("Another conflicting edit");

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));

    await waitFor(() => {
      expect(screen.queryByText("This changed on disk.")).toBeNull();
      expect(titleInput.value).toBe("Disk updated title");
    });
  });

  test("handles note conflict with Reload, Keep mine, Copy my text, and renders sanitized Markdown in Preview", async () => {
    const diskDoc: MarkdownDoc = {
      text: "Disk note content",
      exists: true,
      etag: "note-disk-2",
    };

    const writeTextMock = mock(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    let failSave = true;
    const saveNoteMock = mock(
      async (_id: string, text: string, _etag?: string): Promise<MarkdownDoc> => {
        if (failSave) {
          failSave = false;
          throw new InTheLoopError("conflict", "tasks/t-risk01.md changed on disk", {
            path: "tasks/t-risk01.md",
            current: diskDoc,
          });
        }
        return { text, exists: true, etag: "note-saved-3" };
      },
    );

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      saveNote: saveNoteMock,
    });

    renderTaskRoute();

    // Preview is the default and shows no Markdown hint; Edit shows it.
    expect(screen.queryByText(/Line breaks are kept/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByText(/Line breaks are kept/)).toBeTruthy();
    const textarea = (await screen.findByLabelText("Task notes")) as HTMLTextAreaElement;
    expect(textarea.value).toBe("Initial notes");

    const draftMarkdown = "# Summary\n\n<script>alert(1)</script>\n\n[Docs](https://example.com)";
    fireEvent.change(textarea, { target: { value: draftMarkdown } });
    fireEvent.keyDown(textarea, { key: "s", ctrlKey: true });

    await waitFor(() => {
      expect(screen.getByText("Conflict")).toBeTruthy();
      expect(screen.getByText("This changed on disk.")).toBeTruthy();
    });
    expect(textarea.value).toBe(draftMarkdown);
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy my text" })).toBeTruthy();

    // Copy my text
    fireEvent.click(screen.getByRole("button", { name: "Copy my text" }));
    expect(writeTextMock.mock.calls.length).toBe(1);
    expect(writeTextMock.mock.calls[0][0]).toBe(draftMarkdown);

    // Switch to Preview -> renders sanitized Markdown from draft
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await waitFor(() => {
      const preview = document.querySelector(".md-preview")!;
      expect(preview).toBeTruthy();
      expect(preview.innerHTML).not.toContain("<script>");
      expect(preview.innerHTML).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      const link = preview.querySelector("a");
      expect(link?.getAttribute("href")).toBe("https://example.com");
    });

    // Switch back to Edit and test Keep mine
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() => {
      expect(saveNoteMock.mock.calls.length).toBe(2);
    });
    expect(saveNoteMock.mock.calls[1]).toEqual(["t-risk01", draftMarkdown, "note-disk-2"]);
    await waitFor(() => {
      expect(screen.getByText("Saved")).toBeTruthy();
    });
  });

  test("handles Today/Tomorrow/Clear buttons, Risk switch, subtasks, and confirmed Delete task", async () => {
    let currentTask = structuredClone(TASK_TODO_RISK);
    let etagCounter = 1;

    const getMock = mock(async () => ({
      data: structuredClone(currentTask),
      etag: `etag-${etagCounter}`,
    }));

    const updateMock = mock(
      async (_id: string, patch: UpdateTaskPatch, _etag: string): Promise<WithEtag<Task>> => {
        const next = structuredClone(currentTask);
        for (const [key, val] of Object.entries(patch as Record<string, unknown>)) {
          if (val === undefined) {
            delete (next as Record<string, unknown>)[key];
          } else {
            (next as Record<string, unknown>)[key] = val;
          }
        }
        currentTask = next;
        etagCounter++;
        return {
          data: structuredClone(currentTask),
          etag: `etag-${etagCounter}`,
        };
      },
    );

    const removeMock = mock(async (_id: string, _etag: string) => undefined);

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      getTask: getMock,
      updateTask: updateMock,
      removeTask: removeMock,
    });

    renderTaskRoute();

    await screen.findByLabelText("Task title");

    // Today / Tomorrow / Clear buttons
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => {
      expect(updateMock.mock.calls.some((c) => c[1].due === TOMORROW)).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => {
      expect(updateMock.mock.calls.some((c) => c[1].due === TODAY)).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(updateMock.mock.calls.some((c) => "due" in c[1] && c[1].due === undefined)).toBe(true);
    });

    // Risk switch
    const riskSwitch = screen.getByRole("button", { name: "Risk" });
    expect(riskSwitch.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(riskSwitch);
    await waitFor(() => {
      expect(riskSwitch.getAttribute("aria-pressed")).toBe("false");
    });

    // Status buttons (TODO, IN PROGRESS, DONE) replace tickbox and status dropdown
    expect(screen.queryByLabelText("Mark done")).toBeNull();
    expect(screen.queryByLabelText("Reopen task")).toBeNull();
    const statusGroup = screen.getByRole("group", { name: "Status" });
    const todoBtn = screen.getByRole("button", { name: "TODO" });
    const inProgressBtn = screen.getByRole("button", { name: "IN PROGRESS" });
    const doneBtn = screen.getByRole("button", { name: "DONE" });
    expect(statusGroup.contains(todoBtn)).toBe(true);
    expect(todoBtn.getAttribute("aria-pressed")).toBe("true");
    expect(inProgressBtn.getAttribute("aria-pressed")).toBe("false");
    expect(doneBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(inProgressBtn);
    await waitFor(() => {
      expect(inProgressBtn.getAttribute("aria-pressed")).toBe("true");
      expect(updateMock.mock.calls.some((c) => c[1].status === "in_progress")).toBe(true);
    });

    fireEvent.click(doneBtn);
    await waitFor(() => {
      expect(doneBtn.getAttribute("aria-pressed")).toBe("true");
      expect(updateMock.mock.calls.some((c) => c[1].status === "done")).toBe(true);
    });

    // Archive and Unarchive button appears for done tasks
    const archiveTaskBtn = await screen.findByRole("button", { name: "Archive task" });
    fireEvent.click(archiveTaskBtn);
    await waitFor(() => {
      expect(updateMock.mock.calls.some((c) => c[1].archived === true)).toBe(true);
      expect(screen.getByRole("button", { name: "Unarchive task" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Unarchive task" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Archive task" })).toBeTruthy();
    });

    const blockedSwitch = screen.getByRole("button", { name: "Blocked" });
    expect(blockedSwitch.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(blockedSwitch);
    await waitFor(() => {
      expect(blockedSwitch.getAttribute("aria-pressed")).toBe("true");
      expect(updateMock.mock.calls.some((c) => c[1].blocked === true)).toBe(true);
    });

    fireEvent.click(screen.getByRole("tab", { name: /subtasks, dependencies/i }));
    // Add subtask
    fireEvent.click(screen.getByRole("button", { name: "Add a subtask" }));
    const subtaskInput = screen.getByLabelText("New subtask title");
    fireEvent.change(subtaskInput, { target: { value: "Verify coupon edge case" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(screen.getByText("Verify coupon edge case")).toBeTruthy();
      expect(screen.getByText("0 of 2")).toBeTruthy();
    });

    // Toggle first subtask
    fireEvent.click(screen.getByLabelText("Mark subtask done: Write failing test"));
    await waitFor(() => {
      expect(screen.getByText("1 of 2")).toBeTruthy();
    });

    // Confirmed Delete task
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    expect(screen.getByText("Permanently delete this task?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(removeMock.mock.calls.length).toBe(1);
    });
    expect(removeMock.mock.calls[0][0]).toBe("t-risk01");
    expect(removeMock.mock.calls[0][1]).toBe(`etag-${etagCounter}`);
    await waitFor(() => {
      expect(screen.getByText("Project landing")).toBeTruthy();
    });
  });

  test("shows derived Triage chip when an open task has no project, even with a person", async () => {
    const unassignedTask: Task = {
      id: "t-unassigned",
      title: "Unassigned inbox item",
      project: undefined as unknown as string, // an unassigned task (legacy shape the Triage UI still handles)
      status: "todo",
      priority: "normal",
      risk: false,
      rank: "a",
      people: ["sam"],
      subtasks: [],
      createdAt: "2026-11-25T09:00:00Z",
    };
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      getTask: mock(async () => ({ data: unassignedTask, etag: "etag-unassigned" })),
    });

    renderTaskRoute("t-unassigned");
    await screen.findByLabelText("Task title");
    expect(screen.getByText("Triage")).toBeTruthy();
  });

  test("manages task dependencies: shows Depends on and Blocks, prevents cycles in picker, adds and removes", async () => {
    let currentTask: Task = {
      ...TASK_TODO_RISK,
      dependsOn: [TASK_IN_PROGRESS_LATER.id],
    };
    const dependentTask: Task = {
      id: "t-depe01",
      title: "Launch campaign page",
      project: "website",
      status: "todo",
      priority: "normal",
      risk: false,
      rank: "d",
      people: [],
      subtasks: [],
      createdAt: "2026-11-24T18:00:00Z",
      dependsOn: [TASK_TODO_RISK.id],
    };
    let etagCounter = 1;

    const updateMock = mock(async (_id: string, patch: UpdateTaskPatch) => {
      etagCounter++;
      currentTask = {
        ...currentTask,
        ...patch,
      };
      if (currentTask.dependsOn && currentTask.dependsOn.length === 0) {
        delete currentTask.dependsOn;
      }
      return { data: currentTask, etag: `etag-${etagCounter}` };
    });

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = createMockApi({
      listTasks: mock(async () => [
        { data: currentTask, etag: `etag-${etagCounter}` },
        { data: TASK_IN_PROGRESS_LATER, etag: "etag-prog" },
        { data: TASK_DONE, etag: "etag-done" },
        { data: dependentTask, etag: "etag-dep" },
      ]),
      getTask: mock(async () => ({ data: currentTask, etag: `etag-${etagCounter}` })),
      updateTask: updateMock,
    });

    renderTaskRoute(TASK_TODO_RISK.id);
    await screen.findByLabelText("Task title");

    // Shows header badge, Depends on link, and derived Blocks link
    expect(screen.getByLabelText("Depends on 1 open task")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /subtasks, dependencies/i }));
    expect(screen.getByRole("link", { name: TASK_IN_PROGRESS_LATER.title })).toBeTruthy();
    expect(screen.getByRole("link", { name: dependentTask.title })).toBeTruthy();

    // Picker offers TASK_DONE, but excludes self, already-added TASK_IN_PROGRESS_LATER, and cycle-forming dependentTask
    const depSelect = screen.getByLabelText("Add dependency") as HTMLSelectElement;
    const optionValues = Array.from(depSelect.options).map((o) => o.value);
    expect(optionValues).toContain(TASK_DONE.id);
    expect(optionValues).not.toContain(TASK_TODO_RISK.id);
    expect(optionValues).not.toContain(TASK_IN_PROGRESS_LATER.id);
    expect(optionValues).not.toContain(dependentTask.id);

    // Add TASK_DONE as a second dependency
    fireEvent.change(depSelect, { target: { value: TASK_DONE.id } });
    await waitFor(() => {
      expect(
        updateMock.mock.calls.some(
          (c) =>
            Array.isArray(c[1].dependsOn) &&
            c[1].dependsOn.includes(TASK_IN_PROGRESS_LATER.id) &&
            c[1].dependsOn.includes(TASK_DONE.id),
        ),
      ).toBe(true);
    });

    // Remove TASK_IN_PROGRESS_LATER dependency
    const removeBtn = await screen.findByRole("button", {
      name: `Remove dependency ${TASK_IN_PROGRESS_LATER.title}`,
    });
    fireEvent.click(removeBtn);
    await waitFor(() => {
      expect(
        updateMock.mock.calls.some(
          (c) =>
            Array.isArray(c[1].dependsOn) &&
            c[1].dependsOn.length === 1 &&
            c[1].dependsOn[0] === TASK_DONE.id,
        ),
      ).toBe(true);
    });
  });
});

describe("ProjectScreen inline add uses quick-add parsing", () => {
  const parsed = (over: Record<string, unknown>) => ({
    valid: true,
    title: "Call Sam Chen",
    people: ["sam"],
    risk: true,
    blocked: false,
    priority: "high",
    choicesNeeded: [],
    warnings: [],
    tokens: [],
    ...over,
  });

  async function openAddForm() {
    renderProjectRoute();
    await waitFor(() => expect(screen.getByRole("region", { name: "To do" })).toBeTruthy());
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add a task" })[0],
    );
    return screen.getByLabelText("New task in To do") as HTMLInputElement;
  }

  test("parses @person, #risk and !priority and creates the task in this project and column", async () => {
    const api = createMockApi();
    const create = mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-new" }));
    const parse = mock(async () => parsed({}));
    (api.tasks as unknown as { create: unknown }).create = create;
    (api.quickAdd as unknown as { parse: unknown }).parse = parse;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    const input = await openAddForm();
    fireEvent.change(input, { target: { value: "Call @sam #risk !high" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => expect(create.mock.calls.length).toBe(1));
    expect(parse.mock.calls[0]).toEqual(["Call @sam #risk !high"]);
    const arg = (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(arg.title).toBe("Call Sam Chen");
    expect(arg.project).toBe("website");
    expect(arg.status).toBe("todo");
    expect(arg.priority).toBe("high");
    expect(arg.risk).toBe(true);
    expect(arg.people).toEqual(["sam"]);
  });

  test("does not create the task and shows the message when a required choice is open", async () => {
    const api = createMockApi();
    const create = mock(async () => ({ data: TASK_TODO_RISK, etag: "etag-new" }));
    const parse = mock(async () =>
      parsed({
        choicesNeeded: [
          {
            key: "@anna",
            token: "@anna",
            target: "person",
            reason: "ambiguous_person",
            required: true,
            message: "@anna matches multiple people. Choose one.",
            options: [],
          },
        ],
      }),
    );
    (api.tasks as unknown as { create: unknown }).create = create;
    (api.quickAdd as unknown as { parse: unknown }).parse = parse;
    (window as unknown as { intheloop: InTheLoopApi }).intheloop = api;

    const input = await openAddForm();
    fireEvent.change(input, { target: { value: "Ping @anna" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() =>
      expect(screen.getByText("@anna matches multiple people. Choose one.")).toBeTruthy(),
    );
    expect(create.mock.calls.length).toBe(0);
  });
});
