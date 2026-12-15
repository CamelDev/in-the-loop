import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type {
  DayLogGetResult,
  Initiative,
  MetaInfo,
  Project,
  Task,
  WithEtag,
} from "../src/renderer/src/api/types";
import { TimelineScreen } from "../src/renderer/src/screens/TimelineScreen";

afterEach(() => {
  cleanup();
});

const META: MetaInfo = {
  dataPath: "/tmp/intheloop",
  today: "2026-11-25",
  problemCount: 0,
  blockedCount: 0,
  readOnly: false,
  config: {
    schemaVersion: 1,
    timezone: "UTC",
    displayName: "Alex",
  },
};

const ACTIVE_INIT: WithEtag<Initiative> = {
  data: {
    slug: "website-relaunch",
    name: "Website relaunch",
    active: true,
    color: "blue",
    due: "2026-12-05",
    createdAt: "2026-11-01T09:00:00Z",
  },
  etag: "i-web",
};

const PLANNING_INIT: WithEtag<Initiative> = {
  data: {
    slug: "q1-planning",
    name: "Q1 planning",
    active: false,
    color: "orange",
    createdAt: "2026-11-05T09:00:00Z",
  },
  etag: "i-q1",
};

const WEBSITE_PROJECT: WithEtag<Project> = {
  data: {
    slug: "website",
    name: "Website",
    color: "blue",
    initiative: "website-relaunch",
    createdAt: "2026-11-01T09:00:00Z",
  },
  etag: "p-web",
};

const TASKS: WithEtag<Task>[] = [
  {
    data: {
      id: "t-web001",
      title: "Fix rounding bug",
      status: "in_progress",
      priority: "high",
      risk: true,
      rank: "n",
      people: [],
      subtasks: [],
      createdAt: "2026-11-23T09:00:00Z",
      due: "2026-11-26",
      project: "website",
      initiative: "website-relaunch",
    },
    etag: "t1",
  },
  {
    data: {
      id: "t-rnd001",
      title: "Keep desk tidy",
      project: "website",
      status: "todo",
      priority: "later",
      risk: false,
      rank: "o",
      people: [],
      subtasks: [],
      createdAt: "2026-11-20T09:00:00Z",
    },
    etag: "t2",
  },
];

const DUMP_24: DayLogGetResult = {
  exists: true,
  date: "2026-11-24",
  etag: "bd-24",
  text: "# Day log – 2026-11-24\n\n## Loose thoughts\n- Book 1:1 with Anna\n",
};

function installMockApi(tasksOverride?: WithEtag<Task>[]) {
  const quickAddCommit = mock(async (text: string) => ({
    data: { ...TASKS[1].data, id: "t-new001", title: text },
    etag: "t-new",
  }));
  const tasksCreate = mock(async (input: any) => ({
    data: { ...TASKS[1].data, id: "t-new002", title: input.title },
    etag: "t-new2",
  }));

  (window as any).intheloop = {
    meta: {
      get: mock(async () => META),
      copyText: mock(async () => undefined),
    },
    initiatives: {
      list: mock(async () => [ACTIVE_INIT, PLANNING_INIT]),
    },
    projects: {
      list: mock(async () => [WEBSITE_PROJECT]),
    },
    tasks: {
      list: mock(async () => tasksOverride ?? TASKS),
      create: tasksCreate,
    },
    people: {
      list: mock(async () => []),
    },
    dayLog: {
      list: mock(async () => ["2026-11-24"]),
      get: mock(async () => DUMP_24),
      save: mock(async (_d: string, text: string) => ({ exists: true, text, etag: "bd-24-v2" })),
    },
    quickAdd: {
      commit: quickAddCommit,
    },
  };

  return { quickAddCommit, tasksCreate };
}

function renderTimeline() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/timeline"]}>
        <TimelineScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("TimelineScreen", () => {
  test("renders active initiatives checked, inactive unchecked by default, Random with ∞, and supports expand + filters", async () => {
    installMockApi();
    renderTimeline();

    // Active initiative is shown, Planning (inactive) initiative is hidden by default
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Collapse Website relaunch" })).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: /Q1 planning/ })).toBeNull();

    // Random group with ongoing undated task renders infinity icon
    expect(screen.getAllByText("Keep desk tidy").length > 0).toBe(true);
    expect(screen.getAllByLabelText("Ongoing").length > 0).toBe(true);

    // Expanded by default: project and task are visible; collapsing hides them
    expect(screen.getAllByText("Fix rounding bug").length > 0).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Website relaunch" }));
    expect(screen.queryByText("Fix rounding bug")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Website relaunch" }));

    // Check inactive initiative in Filters sidebar -> appears on Gantt
    const aside = screen.getByLabelText("Timeline filters");
    const q1Checkbox = within(aside).getByLabelText(/Q1 planning/i);
    expect((q1Checkbox as HTMLInputElement).checked).toBe(false);
    fireEvent.click(q1Checkbox);
    expect(screen.getByRole("button", { name: "Collapse Q1 planning" })).toBeTruthy();

    // Switch to Month view
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(screen.getByText(/November 2026/)).toBeTruthy();
  });

  test("day-header Notepad icon opens the Day log modal with no promote controls; there is no Standup icon", async () => {
    installMockApi();
    renderTimeline();

    // Day with a day log (2026-11-24) is marked saved; day without (2026-11-25) is marked missing
    const dump24 = await screen.findByRole("button", {
      name: "Day log for 2026-11-24 (saved)",
    });
    const dump25 = screen.getByRole("button", {
      name: "Day log for 2026-11-25 (missing)",
    });
    expect(dump24.className).toContain("has-dump");
    expect(dump25.className).toContain("missing");
    expect(screen.queryByRole("button", { name: /^Standup/ })).toBeNull();

    // Open Day log modal
    fireEvent.click(dump24);
    const dumpDialog = await screen.findByRole("dialog");
    expect(within(dumpDialog).getByText(/Day log · Tuesday 24 November/)).toBeTruthy();

    fireEvent.click(await within(dumpDialog).findByRole("button", { name: "Edit" }));
    await within(dumpDialog).findByLabelText("Day log markdown");
    expect(within(dumpDialog).queryByText(/Transform notes to tasks/i)).toBeNull();
    expect(within(dumpDialog).queryByRole("button", { name: /Promote/i })).toBeNull();
    expect(within(dumpDialog).queryByRole("button", { name: /Task candidate/i })).toBeNull();
  });

  test("Day log modal date picker: another date shows a red title and border and is preview-only", async () => {
    installMockApi();
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Day log for 2026-11-24 (saved)" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Edit" }));
    await within(dialog).findByLabelText("Day log markdown");

    const picker = within(dialog).getByLabelText("Day log date") as HTMLInputElement;
    expect(picker.value).toBe("2026-11-24");
    expect(dialog.className).not.toContain("day-event-modal-other");

    fireEvent.change(picker, { target: { value: "2026-11-20" } });
    expect(await within(dialog).findByText(/Day log · Friday 20 November/)).toBeTruthy();
    expect(dialog.className).toContain("day-event-modal-other");
    const editBtn = (await within(dialog).findByRole("button", { name: "Edit" })) as HTMLButtonElement;
    expect(editBtn.disabled).toBe(true);
    expect(within(dialog).queryByLabelText("Day log markdown")).toBeNull();

    fireEvent.change(picker, { target: { value: "2026-11-24" } });
    expect(dialog.className).not.toContain("day-event-modal-other");
    expect((await within(dialog).findByRole("button", { name: "Edit" }) as HTMLButtonElement).disabled).toBe(false);
  });

  test("shows initiative task count on the right, priority symbol on the left of tasks, and sorts by priority, due date, then title", async () => {
    const unsortedTasks: WithEtag<Task>[] = [
      {
        data: {
          id: "t-lat001",
          title: "Alpha later task",
          project: "website",
          status: "todo",
          priority: "later",
          risk: false,
          rank: "b",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          due: "2026-11-24",
          initiative: "website-relaunch",
        },
        etag: "e1",
      },
      {
        data: {
          id: "t-nor001",
          title: "Zebra normal undated",
          project: "website",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "c",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          initiative: "website-relaunch",
        },
        etag: "e2",
      },
      {
        data: {
          id: "t-nor002",
          title: "Beta normal due 27",
          project: "website",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "d",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          due: "2026-11-27",
          initiative: "website-relaunch",
        },
        etag: "e3",
      },
      {
        data: {
          id: "t-nor003",
          title: "Alpha normal due 27",
          project: "website",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "e",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          due: "2026-11-27",
          initiative: "website-relaunch",
        },
        etag: "e4",
      },
      {
        data: {
          id: "t-hig001",
          title: "Charlie high due 28",
          project: "website",
          status: "todo",
          priority: "high",
          risk: false,
          rank: "f",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          due: "2026-11-28",
          initiative: "website-relaunch",
        },
        etag: "e5",
      },
      {
        data: {
          id: "t-hig002",
          title: "Delta high due 25",
          project: "website",
          status: "todo",
          priority: "high",
          risk: false,
          rank: "g",
          people: [],
          subtasks: [],
          createdAt: "2026-11-20T09:00:00Z",
          due: "2026-11-25",
          initiative: "website-relaunch",
        },
        etag: "e6",
      },
    ];

    installMockApi(unsortedTasks);
    const { container } = renderTimeline();

    // Initiative header shows task count badge (6) on the right of initiative name
    const expandBtn = await screen.findByRole("button", { name: "Collapse Website relaunch" });
    const initRow = expandBtn.closest(".init-row")!;
    expect(within(initRow as HTMLElement).getByLabelText("6 tasks").textContent).toBe("6");

    // Initiatives start expanded: inspect task order + priority icons
    const taskRows = Array.from(container.querySelectorAll(".g-label.task-row"));
    const titles = taskRows.map((row) => row.querySelector("a.lbl-text")?.textContent);
    expect(titles).toEqual([
      "Delta high due 25",
      "Charlie high due 28",
      "Alpha normal due 27",
      "Beta normal due 27",
      "Zebra normal undated",
      "Alpha later task",
    ]);

    // Each task row has a PriorityIcon on the left (first child) with matching data-priority
    const priorities = taskRows.map((row) =>
      row.firstElementChild?.getAttribute("data-priority"),
    );
    expect(priorities).toEqual(["high", "high", "normal", "normal", "normal", "later"]);
  });

  test("hides task rows that have no bar in the current window and reveals them when navigating to their week", async () => {
    const tasksWithPastDue: WithEtag<Task>[] = [
      ...TASKS,
      {
        data: {
          id: "t-old001",
          title: "Past due before window",
          project: "website",
          status: "todo",
          priority: "high",
          risk: false,
          rank: "z",
          people: [],
          subtasks: [],
          createdAt: "2026-11-16T09:00:00Z",
          due: "2026-11-20",
          initiative: "website-relaunch",
        },
        etag: "t-old",
      },
    ];

    installMockApi(tasksWithPastDue);
    renderTimeline();

    // Current week is Mon 23 Nov – Sun 29 Nov: "Past due before window" (ended Nov 20) has no bar, so its row is hidden
    await screen.findByRole("button", { name: "Collapse Website relaunch" });
    expect(screen.queryByText("Past due before window")).toBeNull();

    // Navigate to previous week (Mon 16 Nov – Sun 22 Nov): the row and bar appear
    fireEvent.click(screen.getByRole("button", { name: "← Prev" }));
    expect((await screen.findAllByText("Past due before window")).length).toBeGreaterThan(0);
  });

  test("a task's bar starts no earlier than the end of the tasks it depends on (chained, derived)", async () => {
    const base = {
      status: "todo" as const,
      priority: "normal" as const,
      risk: false,
      people: [],
      subtasks: [],
      createdAt: "2026-11-23T09:00:00Z",
    };
    const depTasks: WithEtag<Task>[] = [
      { data: { ...base, id: "t-pre001", title: "Prereq A", rank: "b", due: "2026-11-25" }, etag: "a" },
      // Done prerequisite ends on its completion date
      {
        data: {
          ...base,
          id: "t-pre002",
          title: "Prereq B",
          rank: "c",
          status: "done",
          completedAt: "2026-11-24T15:00:00Z",
        },
        etag: "b",
      },
      // Starts after A (25th), ends 27th
      {
        data: { ...base, id: "t-mid001", title: "Middle", rank: "d", due: "2026-11-27", dependsOn: ["t-pre001", "t-pre002"] },
        etag: "c",
      },
      // Chained: starts after Middle (27th); no due, so ongoing
      { data: { ...base, id: "t-end001", title: "Final", rank: "e", dependsOn: ["t-mid001"] }, etag: "d" },
      // Prerequisite without an end date does not move the start
      { data: { ...base, id: "t-und001", title: "Undated prereq", rank: "f" }, etag: "e" },
      { data: { ...base, id: "t-fre001", title: "Free", rank: "g", due: "2026-11-26", dependsOn: ["t-und001"] }, etag: "f" },
    ];
    installMockApi(depTasks);
    const { container } = renderTimeline();
    await screen.findByRole("button", { name: "Collapse Random" });

    const leftOf = (title: string) =>
      Number.parseFloat(
        (container.querySelector(`a.gbar[title="${title}"]`) as HTMLElement).style.left,
      );
    // Week is Mon 23 – Sun 29: left is day index * 100 / 7
    const dayIndex = (title: string) => Math.round((leftOf(title) * 7) / 100);
    expect(dayIndex("Prereq A")).toBe(0);
    expect(dayIndex("Middle")).toBe(2);
    expect(dayIndex("Final")).toBe(4);
    expect(dayIndex("Free")).toBe(0);
  });

  test("3 months and 6 months ranges start at the current month, step by their length, and show far-off tasks", async () => {
    const tasksWithFarDue: WithEtag<Task>[] = [
      ...TASKS,
      {
        data: {
          id: "t-far001",
          title: "Starts in January",
          project: "website",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "y",
          people: [],
          subtasks: [],
          createdAt: "2027-01-10T09:00:00Z",
          due: "2027-01-20",
        },
        etag: "t-far",
      },
    ];
    installMockApi(tasksWithFarDue);
    const { container } = renderTimeline();
    await screen.findByRole("button", { name: "Collapse Website relaunch" });

    // Month view (November) does not reach January
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(screen.queryByText("Starts in January")).toBeNull();

    // 3 months: Nov 2026 – Jan 2027, 92 day columns, month labels in the header
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    expect(screen.getByText(/November 2026 – January 2027/)).toBeTruthy();
    // One header block (no per-day cells): a month row spanning each month's columns, and a week row
    expect(container.querySelectorAll(".g-day").length).toBe(0);
    const months = [...container.querySelectorAll(".gm-month")];
    expect(months.map((m) => (m as HTMLElement).style.gridColumn)).toEqual([
      "1 / span 30",
      "31 / span 31",
      "62 / span 31",
    ]);
    expect(months[0].textContent).toBe("November 2026");
    // Nov 2026 starts on a Sunday: the first Monday is the 2nd, at column 2
    expect((container.querySelector(".gm-week") as HTMLElement).style.gridColumn).toBe("2 / span 7");
    expect(container.querySelector(".gm-week")?.textContent).toBe("2");
    expect(screen.getAllByText("Starts in January").length).toBeGreaterThan(0);
    // No per-day Day log buttons in long ranges
    expect(screen.queryByRole("button", { name: /^Day log for/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    expect(screen.getByText(/February 2027 – April 2027/)).toBeTruthy();

    // 6 months: starts at the anchor's month and steps by 6
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    fireEvent.click(screen.getByRole("button", { name: "6 months" }));
    expect(screen.getByText(/November 2026 – April 2027/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "← Prev" }));
    expect(screen.getByText(/May 2026 – October 2026/)).toBeTruthy();
  });
});
