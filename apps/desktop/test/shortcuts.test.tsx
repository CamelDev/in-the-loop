import "./happy-dom-setup.ts";
import { afterEach, describe, expect, test } from "bun:test";
import type {
  ClockSnapshot,
  FocusSnapshot,
  MetaInfo,
  MyDayView,
  ShutdownStateResult,
  InTheLoopApi,
} from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { MemoryRouter, Route, Routes, useLocation } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { Layout } = await import("../src/renderer/src/components/Layout.tsx");

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-path">{loc.pathname}</div>;
}

function DummyMyDay() {
  return (
    <main>
      <h1>Good morning</h1>
      <LocationProbe />
    </main>
  );
}

function DummyRoute({ title }: { title: string }) {
  return (
    <main>
      <h1>{title}</h1>
      <input aria-label="Filter text" type="text" />
      <LocationProbe />
    </main>
  );
}

function installApi() {
  const meta: MetaInfo = {
    dataPath: "/tmp/intheloop-shortcuts",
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

  (window as unknown as { intheloop: InTheLoopApi }).intheloop = {
    meta: { get: async () => meta },
    day: { clock: async () => clock },
    focus: { state: async () => focus },
    shutdown: { state: async () => shutdown },
    views: { myDay: async () => myDay },
    projects: { list: async () => [] },
    initiatives: { list: async () => [] },
    rules: { list: async () => [] },
    events: { on: () => () => {} },
  } as unknown as InTheLoopApi;
}

afterEach(() => {
  cleanup();
});

describe("Layout global keyboard shortcuts", () => {
  test("Ctrl+1..5 navigate between sidebar routes, QuickAddBar stays visible everywhere, Ctrl+N focuses quick add in place, and Esc blurs focused inputs", async () => {
    installApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<DummyMyDay />} />
              <Route path="/timeline" element={<DummyRoute title="Timeline" />} />
              <Route path="/initiatives" element={<DummyRoute title="Initiatives" />} />
              <Route path="/recurring" element={<DummyRoute title="Recurring" />} />
              <Route path="/people" element={<DummyRoute title="People" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("location-path").textContent).toBe("/timeline");
    expect(screen.getByLabelText("Quick add a task")).toBeTruthy();

    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/initiatives");
    expect(screen.getByLabelText("Quick add a task")).toBeTruthy();

    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/recurring");

    fireEvent.keyDown(window, { key: "5", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/people");

    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/timeline");

    // Ctrl+N focuses #quick-add-input without navigating away from /timeline
    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("location-path").textContent).toBe("/timeline");
      expect(document.activeElement).toBe(screen.getByLabelText("Quick add a task"));
    });

    // Escape blurs the focused input when no modal is open
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.activeElement).not.toBe(screen.getByLabelText("Quick add a task"));

    // Ctrl+1 navigates to My Day and QuickAddBar remains mounted
    fireEvent.keyDown(window, { key: "5", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/people");
    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    expect(screen.getByTestId("location-path").textContent).toBe("/");
    expect(screen.getByLabelText("Quick add a task")).toBeTruthy();
  });

  test("sidebar navigation links render decorative SVG icons with accessible labels intact", () => {
    installApi();
    const qc = createAppQueryClient();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<DummyMyDay />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const mainNav = screen.getByRole("navigation", { name: "Main" });
    const expectedLabels = [
      "My Day",
      "Timeline",
      "Initiatives",
      "Recurring",
      "People",
      "Settings",
    ];

    for (const label of expectedLabels) {
      const link = Array.from(mainNav.querySelectorAll("a")).find((el) =>
        el.textContent?.includes(label),
      );
      expect(link).toBeTruthy();
      const svg = link?.querySelector("svg");
      expect(svg).toBeTruthy();
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
    }
  });
});
