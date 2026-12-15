import "./happy-dom-setup.ts";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { defaultSchedule } from "@intheloop/core";
import type { FolderInspection } from "@intheloop/core/ipc-contract";
import type {
  ClockSnapshot,
  EventMap,
  FocusSnapshot,
  MetaInfo,
  MyDayView,
  ShutdownStateResult,
  InTheLoopApi,
  WorkspaceMutationResult,
  WorkspacesState,
  WorkspaceSummary,
} from "../src/renderer/src/api/types.ts";

const { act, cleanup, fireEvent, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const { QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter, Route, Routes, useLocation } = await import("react-router-dom");
const { createAppQueryClient, queryClient } = await import(
  "../src/renderer/src/api/queryClient.ts"
);
const { App } = await import("../src/renderer/src/App.tsx");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");
const { SettingsScreen } = await import("../src/renderer/src/screens/SettingsScreen.tsx");

const TODAY = "2026-11-25";

function createTestHarness(opts?: {
  initialState?: WorkspacesState;
  noFolder?: boolean;
  onAddExisting?: () => Promise<WorkspaceMutationResult>;
  onCreate?: () => Promise<WorkspaceMutationResult>;
  onRepair?: () => Promise<{ changed: boolean; path?: string; created: string[] }>;
}) {
  const listeners = new Map<keyof EventMap, Set<(payload: unknown) => void>>();
  const emit = <K extends keyof EventMap>(name: K, payload: EventMap[K]) => {
    for (const fn of listeners.get(name) ?? []) {
      fn(payload);
    }
  };

  let workspacesState: WorkspacesState = opts?.initialState ?? {
    workspaces: [
      { id: "ws-work", name: "Work", path: "/data/work", exists: true, isActive: true },
      { id: "ws-home", name: "Personal", path: "/data/home", exists: true, isActive: false },
      { id: "ws-gone", name: "Old USB", path: "/data/gone", exists: false, isActive: false },
    ],
    activeId: "ws-work",
    currentPath: "/data/work",
  };

  let folderOpen = !opts?.noFolder;

  const currentMeta = (): MetaInfo => ({
    dataPath: workspacesState.currentPath ?? "/data/work",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
    config: { schemaVersion: 1, timezone: "UTC", displayName: "Alex" },
    configEtag: "cfg-1",
  });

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

  const switchMock = mock(async (id: string): Promise<WorkspacesState> => {
    const target = workspacesState.workspaces.find((w) => w.id === id);
    if (!target) throw new Error(`Unknown workspace: ${id}`);
    folderOpen = true;
    workspacesState = {
      workspaces: workspacesState.workspaces.map((w) => ({
        ...w,
        isActive: w.id === id,
      })),
      activeId: id,
      currentPath: target.path,
    };
    emit("dataFolderChanged", { path: target.path });
    emit("workspaces", workspacesState);
    return workspacesState;
  });

  const renameMock = mock(async (id: string, name: string): Promise<WorkspacesState> => {
    workspacesState = {
      ...workspacesState,
      workspaces: workspacesState.workspaces.map((w) =>
        w.id === id ? { ...w, name: name.trim() } : w,
      ),
    };
    emit("workspaces", workspacesState);
    return workspacesState;
  });

  const removeMock = mock(async (id: string): Promise<WorkspacesState> => {
    const wasActive = workspacesState.activeId === id;
    const remaining = workspacesState.workspaces.filter((w) => w.id !== id);
    if (wasActive) {
      const next = remaining.find((w) => w.exists);
      if (next) {
        workspacesState = {
          workspaces: remaining.map((w) => ({ ...w, isActive: w.id === next.id })),
          activeId: next.id,
          currentPath: next.path,
        };
        emit("dataFolderChanged", { path: next.path });
      } else {
        folderOpen = false;
        workspacesState = { workspaces: remaining, activeId: null, currentPath: null };
        emit("dataFolderChanged", { path: null });
      }
    } else {
      workspacesState = { ...workspacesState, workspaces: remaining };
    }
    emit("workspaces", workspacesState);
    return workspacesState;
  });

  const revealMock = mock(async () => undefined);

  const addExistingMock = mock(
    opts?.onAddExisting ??
      (async (): Promise<WorkspaceMutationResult> => ({
        changed: false,
        state: workspacesState,
      })),
  );

  const createMock = mock(
    opts?.onCreate ??
      (async (): Promise<WorkspaceMutationResult> => {
        const added: WorkspaceSummary = {
          id: "ws-new",
          name: "Studio",
          path: "/data/studio",
          exists: true,
          isActive: true,
        };
        folderOpen = true;
        workspacesState = {
          workspaces: [
            ...workspacesState.workspaces.map((w) => ({ ...w, isActive: false })),
            added,
          ],
          activeId: "ws-new",
          currentPath: "/data/studio",
        };
        emit("dataFolderChanged", { path: "/data/studio" });
        emit("workspaces", workspacesState);
        return { changed: true, state: workspacesState };
      }),
  );

  const repairMock = mock(
    opts?.onRepair ??
      (async () => ({
        changed: true,
        path: "/data/empty",
        created: ["config.json", "schedule.json", ".gitattributes", ".gitignore"],
      })),
  );

  const api = {
    meta: {
      get: mock(async () => {
        if (!folderOpen) {
          throw Object.assign(new Error("No data folder is open"), {
            name: "InTheLoopError",
            code: "not_found",
          });
        }
        return currentMeta();
      }),
      updateConfig: mock(async () => ({
        data: { schemaVersion: 1, timezone: "UTC" },
        etag: "cfg-2",
      })),
      problems: mock(async () => ({ problems: [], blockedIntents: [] })),
      fixFormat: mock(async () => undefined),
      assignProject: mock(async () => undefined),
      chooseDataFolder: mock(async () => ({ changed: false })),
      createDataFolder: mock(async () => ({ changed: false })),
      repairDataFolder: repairMock,
      reveal: mock(async () => undefined),
      validate: mock(async () => ({ filesChecked: 0, errors: 0, warnings: 0, problems: [] })),
      retryIntent: mock(async () => undefined),
      discardIntent: mock(async () => undefined),
      copyText: mock(async () => undefined),
      quit: mock(async () => undefined),
      answerClose: mock(async () => {}),
    },
    day: {
      clock: mock(async () => clock),
      get: mock(async () => null),
    },
    settings: {
      get: mock(async () => ({
        schedule: { data: defaultSchedule(), etag: "sched-1" },
        isDefault: false,
      })),
      save: mock(async (s) => ({ data: s, etag: "sched-2" })),
      testNotification: mock(async () => ({ sent: true })),
    },
    focus: {
      state: mock(async () => focus),
      start: mock(async () => focus),
      pause: mock(async () => focus),
      resume: mock(async () => focus),
      reset: mock(async () => focus),
      skip: mock(async () => focus),
    },
    shutdown: {
      state: mock(async () => shutdown),
      saveStep: mock(async () => shutdown),
      complete: mock(async () => shutdown),
      reopen: mock(async () => shutdown),
    },
    views: {
      myDay: mock(async () => myDay),
      wall: mock(async () => []),
      breadcrumbs: mock(async () => null),
      initiativeSummary: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    tasks: {
      list: mock(async () => []),
      get: mock(async () => {
        throw new Error("not implemented");
      }),
      note: { get: mock(async () => ({ text: "", exists: false })), save: mock(async () => ({ text: "", exists: true, etag: "n1" })) },
    },
    people: { list: mock(async () => []) },
    projects: { list: mock(async () => []) },
    initiatives: { list: mock(async () => []) },
    rules: { list: mock(async () => []), next: mock(async () => []) },
    dayLog: { list: mock(async () => [] as string[]) },
    theme: {
      get: mock(async () => ({ mode: "auto" as const, resolved: "day" as const })),
      set: mock(async (mode) => ({
        mode,
        resolved: mode === "night" ? ("night" as const) : ("day" as const),
      })),
    },
    workspaces: {
      list: mock(async () => workspacesState),
      switch: switchMock,
      addExisting: addExistingMock,
      create: createMock,
      rename: renameMock,
      remove: removeMock,
      reveal: revealMock,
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
        return () => set?.delete(wrapped);
      },
    },
  } as unknown as InTheLoopApi;

  Object.defineProperty(window, "intheloop", {
    value: api,
    configurable: true,
    writable: true,
  });

  return {
    switchMock,
    renameMock,
    removeMock,
    revealMock,
    addExistingMock,
    createMock,
    repairMock,
    emit,
  };
}

beforeEach(() => {
  queryClient.clear();
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  window.location.hash = "";
});

describe("Workspaces UI", () => {
  test("WorkspaceSwitcher displays active workspace, supports keyboard nav, Escape, switching, and external folder label", async () => {
    const h = createTestHarness();
    render(<App />);

    const trigger = await screen.findByRole("button", { name: "Workspace: Work" });
    fireEvent.click(trigger);

    const menu = screen.getByRole("menu", { name: "Workspaces" });
    expect(menu).toBeTruthy();

    const workItem = screen.getByRole("menuitemradio", { name: /Work/i });
    const homeItem = screen.getByRole("menuitemradio", { name: /Personal/i });
    const missingItem = screen.getByRole("menuitemradio", { name: /Old USB/i }) as HTMLButtonElement;
    expect(workItem.getAttribute("aria-checked")).toBe("true");
    expect(missingItem.disabled).toBe(true);

    // Escape closes and restores focus to trigger
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Workspaces" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Reopen and switch to Personal
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Personal/i }));
    await waitFor(() => expect(h.switchMock.mock.calls).toEqual([["ws-home"]]));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Workspace: Personal" })).toBeTruthy();
    });

    // Simulate external CLI folder event
    act(() => {
      h.emit("workspaces", {
        workspaces: [{ id: "ws-work", name: "Work", path: "/data/work", exists: true, isActive: false }],
        activeId: null,
        currentPath: "/tmp/cli-override",
      });
    });
    const extTrigger = await screen.findByRole("button", { name: "Workspace: cli-override" });
    fireEvent.click(extTrigger);
    expect(screen.getByText(/External folder:/i)).toBeTruthy();
    expect(homeItem).toBeTruthy();
  });

  test("WorkspaceSwitcher shows folder inspection modal when addExisting returns an empty folder and repairs it", async () => {
    const emptyInspection: FolderInspection = {
      path: "/data/empty",
      state: "empty",
      files: [
        { path: "config.json", status: "missing" },
        { path: "schedule.json", status: "missing" },
      ],
      counts: { people: 0, initiatives: 0, projects: 0, tasks: 0, rules: 0 },
      filesChecked: 0,
      errors: 0,
      warnings: 0,
      problems: [],
    };
    const h = createTestHarness({
      onAddExisting: async () => ({
        changed: false,
        state: {
          workspaces: [{ id: "ws-work", name: "Work", path: "/data/work", exists: true, isActive: true }],
          activeId: "ws-work",
          currentPath: "/data/work",
        },
        inspection: emptyInspection,
      }),
    });

    render(<App />);
    const trigger = await screen.findByRole("button", { name: "Workspace: Work" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Open existing folder/i }));

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Folder check" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Set up missing files" }));
    await waitFor(() => expect(h.repairMock.mock.calls.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("Layout navigates away from task detail route to My Day when workspace switches", async () => {
    const h = createTestHarness();
    const qc = createAppQueryClient();

    function LocationProbe() {
      const loc = useLocation();
      return <div data-testid="loc-path">{loc.pathname}</div>;
    }

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/tasks/t-123456"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<LocationProbe />} />
              <Route path="/tasks/:id" element={<LocationProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("loc-path").textContent).toBe("/tasks/t-123456");

    const trigger = await screen.findByRole("button", { name: "Workspace: Work" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Personal/i }));

    await waitFor(() => expect(h.switchMock.mock.calls.length).toBe(1));
    await waitFor(() => {
      expect(screen.getByTestId("loc-path").textContent).toBe("/");
    });
  });

  test("SettingsScreen Data folder tab manages workspaces: switch, inline rename, reveal, two-step remove, add, and create", async () => {
    const h = createTestHarness();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/settings/data"]}>
          <Routes>
            <Route path="/settings/:tab?" element={<SettingsScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Workspaces" })).toBeTruthy();
    expect(await screen.findByText("Active")).toBeTruthy();
    expect(screen.getByText("Missing")).toBeTruthy();

    // Reveal active workspace
    fireEvent.click(screen.getByRole("button", { name: "Reveal Work" }));
    await waitFor(() => expect(h.revealMock.mock.calls).toEqual([["ws-work"]]));

    // Inline rename
    fireEvent.click(screen.getByRole("button", { name: "Rename Personal" }));
    const renameInput = screen.getByLabelText("New name for Personal") as HTMLInputElement;
    fireEvent.change(renameInput, { target: { value: "Home Life" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace name" }));
    await waitFor(() => expect(h.renameMock.mock.calls).toEqual([["ws-home", "Home Life"]]));
    await waitFor(() => expect(screen.getByText("Home Life")).toBeTruthy());

    // Two-step remove on missing workspace
    fireEvent.click(screen.getByRole("button", { name: "Remove Old USB" }));
    expect(screen.getByText(/Removes from this list only/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
    await waitFor(() => expect(h.removeMock.mock.calls).toEqual([["ws-gone"]]));
    await waitFor(() => expect(screen.queryByText("Old USB")).toBeNull());

    // Switch to Home Life
    fireEvent.click(screen.getByRole("button", { name: "Switch to Home Life" }));
    await waitFor(() => expect(h.switchMock.mock.calls).toEqual([["ws-home"]]));

    // Create new workspace
    fireEvent.click(screen.getByRole("button", { name: "Create new workspace" }));
    await waitFor(() => expect(h.createMock.mock.calls.length).toBe(1));
    await waitFor(() => expect(screen.getByText("Studio")).toBeTruthy());
  });

  test("WelcomeScreen shows saved workspaces when registered and lets the user open or remove them", async () => {
    const h = createTestHarness({
      noFolder: true,
      initialState: {
        workspaces: [
          { id: "ws-work", name: "Work", path: "/data/work", exists: true, isActive: false },
          { id: "ws-gone", name: "Missing Dir", path: "/data/gone", exists: false, isActive: false },
        ],
        activeId: null,
        currentPath: null,
      },
    });

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Saved workspaces" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Work" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Missing Dir" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove Missing Dir" }));
    await waitFor(() => expect(h.removeMock.mock.calls).toEqual([["ws-gone"]]));

    fireEvent.click(screen.getByRole("button", { name: "Open Work" }));
    await waitFor(() => expect(h.switchMock.mock.calls).toEqual([["ws-work"]]));

    // Regression: dataFolderChanged must refetch active meta query and leave WelcomeScreen.
    expect(await screen.findByRole("button", { name: "Workspace: Work" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Choose a data folder" })).toBeNull();
  });

  test("WelcomeScreen transitions to main app after creating a data folder and returns to WelcomeScreen when last workspace is removed", async () => {
    const h = createTestHarness({
      noFolder: true,
      initialState: {
        workspaces: [],
        activeId: null,
        currentPath: null,
      },
    });

    // Wire meta.createDataFolder to behave like main process (creates folder, opens it, emits dataFolderChanged)
    window.intheloop.meta.createDataFolder = mock(async () => {
      await h.createMock();
      return { changed: true, path: "/data/studio" };
    });

    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Choose a data folder" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Create data folder" }));
    expect(await screen.findByRole("button", { name: "Workspace: Studio" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Choose a data folder" })).toBeNull();

    // Removing the only active workspace returns to WelcomeScreen
    await act(async () => {
      await window.intheloop.workspaces.remove("ws-new");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Choose a data folder" })).toBeTruthy();
  });

  test("switching workspaces refetches active queries for the new workspace and evicts inactive ones", async () => {
    const h = createTestHarness();
    let activeWorkspaceName = "Work";
    const myDayMock = mock(async (): Promise<MyDayView> => ({
      today: TODAY,
      sections: { overdue: [], today: [], inProgress: [], waiting: [], backlog: [] },
      orderedSections: [],
      openBlockers: [],
      summary: {
        totalOpen: activeWorkspaceName === "Work" ? 1 : 2,
        triage: 0,
        overdue: 0,
        today: 0,
        inProgress: 0,
        waiting: 0,
        backlog: 0,
        risks: 0,
        openBlockers: 0,
      },
    }));
    window.intheloop.views.myDay = myDayMock;

    // Seed an inactive data query from the previous workspace
    queryClient.setQueryData(["tasks", "detail", "t-stale1"], { data: { id: "t-stale1" }, etag: "e1" });

    render(<App />);

    const trigger = await screen.findByRole("button", { name: "Workspace: Work" });
    await waitFor(() => expect(myDayMock.mock.calls.length >= 1).toBe(true));
    const callsBeforeSwitch = myDayMock.mock.calls.length;

    activeWorkspaceName = "Personal";
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Personal/i }));

    await waitFor(() => expect(h.switchMock.mock.calls).toEqual([["ws-home"]]));
    await waitFor(() => expect(myDayMock.mock.calls.length > callsBeforeSwitch).toBe(true));
    expect(queryClient.getQueryData(["tasks", "detail", "t-stale1"])).toBeUndefined();
  });
});
