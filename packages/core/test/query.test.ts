import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { journalDir } from "../src/common.ts";
import {
  blockerAgeDays,
  extractBreadcrumbs,
  queryBreadcrumbs,
  queryInitiativeSummary,
  queryMyDay,
  queryWall,
} from "../src/query.ts";
import { DataStore } from "../src/store.ts";
import { InTheLoopError } from "../src/types.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withTempCopy(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-query-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("queryMyDay", () => {
  test("assigns tasks exclusively to sections in display order and excludes done", async () => {
    const store = await DataStore.open(EXAMPLE);
    const view = queryMyDay(store, "2026-11-25");

    expect(view.today).toBe("2026-11-25");
    expect(view.orderedSections.map((s) => s.key)).toEqual([
      "overdue",
      "today",
      "inProgress",
      "waiting",
      "backlog",
    ]);

    // Overdue: t-p0q7ze (high, 2026-11-22), t-r5n1vd (medium, 2026-11-24, rank w), t-b4x6qa (medium, 2026-11-24, rank y), t-w2e9lk (low, 2026-11-23)
    expect(view.sections.overdue.map((t) => t.id)).toEqual([
      "t-p0q7ze",
      "t-r5n1vd",
      "t-b4x6qa",
      "t-w2e9lk",
    ]);

    // Today: t-h8c2mw (risk, todo, due 2026-11-25)
    expect(view.sections.today.map((t) => t.id)).toEqual(["t-h8c2mw"]);

    // In progress: t-k3j9x2 (risk, critical, in_progress), t-y6u0tg (high, in_progress), t-f3g8sj (medium, in_progress, blocked, due 2026-11-25)
    expect(view.sections.inProgress.map((t) => t.id)).toEqual([
      "t-k3j9x2",
      "t-y6u0tg",
      "t-f3g8sj",
    ]);

    // Waiting: t-q2l5yx (risk, high, waitingOn leo), t-m1z4ro (medium, due 2026-11-27, waitingOn priya), t-c9v7hb (medium, no due, waitingOn leo)
    expect(view.sections.waiting.map((t) => t.id)).toEqual([
      "t-q2l5yx",
      "t-m1z4ro",
      "t-c9v7hb",
    ]);

    // Backlog: t-n6t2pe (medium, 2026-11-27), t-a5k8wi (medium, 2026-12-01), t-e7o3fu (medium, no due), t-j4s9dn (low, no due)
    expect(view.sections.backlog.map((t) => t.id)).toEqual([
      "t-n6t2pe",
      "t-a5k8wi",
      "t-e7o3fu",
      "t-j4s9dn",
    ]);

    // Done tasks excluded (15 open tasks out of 20 total)
    const allIds = view.orderedSections.flatMap((s) => s.tasks.map((t) => t.id));
    expect(allIds.length).toBe(15);
    for (const doneId of ["t-d6r2kb", "t-g0h5mv", "t-i9p4ah", "t-u8i1zc", "t-v1w7xn"]) {
      expect(allIds).not.toContain(doneId);
    }

    // Open blockers: t-f3g8sj (blocked: true)
    expect(view.openBlockers.length).toBe(1);
    expect(view.openBlockers[0].task.id).toBe("t-f3g8sj");
    expect(view.openBlockers[0].ageDays).toBe(15);

    // Summary counts
    expect(view.summary).toEqual({
      totalOpen: 15,
      triage: 0,
      overdue: 4,
      today: 1,
      inProgress: 3,
      waiting: 3,
      backlog: 4,
      risks: 3,
      openBlockers: 1,
    });
  });

  test("summary.triage is 0: every task has a project, so none is unassigned", async () => {
    const store = await DataStore.open(EXAMPLE);
    expect(queryMyDay(store, "2026-11-25").summary.triage).toBe(0);
  });

  test("prioritizes waitingOn over overdue and inProgress, and overdue over inProgress", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      // Task that is overdue, in_progress, AND waitingOn -> must go to waiting
      await store.createTask({
        title: "Waiting overdue in progress",
        project: "website",
        status: "in_progress",
        priority: "normal",
        risk: false,
        rank: "b",
        people: [],
        subtasks: [],
        createdAt: "2026-11-20T09:00:00Z",
        due: "2026-11-20",
        waitingOn: "sam",
      });
      // Task that is overdue AND in_progress (not waitingOn, assigned to sam) -> must go to overdue
      const overdueInProg = await store.createTask({
        title: "Overdue in progress",
        project: "website",
        status: "in_progress",
        priority: "normal",
        risk: false,
        rank: "c",
        people: ["sam"],
        subtasks: [],
        createdAt: "2026-11-20T09:00:00Z",
        due: "2026-11-20",
      });

      const view = queryMyDay(store, "2026-11-25");
      expect(view.sections.waiting.some((t) => t.title === "Waiting overdue in progress")).toBe(true);
      expect(view.sections.overdue.some((t) => t.id === overdueInProg.data.id)).toBe(true);
      expect(view.sections.inProgress.some((t) => t.id === overdueInProg.data.id)).toBe(false);
    });
  });

  test("sorts within a section by risk, then priority, then due, then rank", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      // Add two assigned tasks due 2026-11-25 (Today section alongside t-h8c2mw which is risk: true, medium)
      const critNoRisk = await store.createTask({
        title: "Critical no risk",
        project: "website",
        status: "todo",
        priority: "high",
        risk: false,
        rank: "b",
        people: ["sam"],
        subtasks: [],
        createdAt: "2026-11-25T09:00:00Z",
        due: "2026-11-25",
      });
      const riskLow = await store.createTask({
        title: "Risk low",
        project: "website",
        status: "todo",
        priority: "later",
        risk: true,
        rank: "z",
        people: ["sam"],
        subtasks: [],
        createdAt: "2026-11-25T09:00:00Z",
        due: "2026-11-25",
      });

      const view = queryMyDay(store, "2026-11-25");
      expect(view.sections.today.map((t) => t.id)).toEqual([
        "t-h8c2mw", // risk: true, medium
        riskLow.data.id, // risk: true, low
        critNoRisk.data.id, // risk: false, critical
      ]);
    });
  });

  test("filters by risksOnly and person (people or waitingOn) combined with AND", async () => {
    const store = await DataStore.open(EXAMPLE);

    const risksOnly = queryMyDay(store, "2026-11-25", { risksOnly: true });
    expect(risksOnly.summary.totalOpen).toBe(3);
    expect(risksOnly.sections.today.map((t) => t.id)).toEqual(["t-h8c2mw"]);
    expect(risksOnly.sections.inProgress.map((t) => t.id)).toEqual(["t-k3j9x2"]);
    expect(risksOnly.sections.waiting.map((t) => t.id)).toEqual(["t-q2l5yx"]);

    // Person "leo" appears in people (t-h8c2mw) and waitingOn (t-c9v7hb, t-q2l5yx)
    const leoOnly = queryMyDay(store, "2026-11-25", { person: "leo" });
    expect(leoOnly.summary.totalOpen).toBe(3);
    expect(leoOnly.sections.today.map((t) => t.id)).toEqual(["t-h8c2mw"]);
    expect(leoOnly.sections.waiting.map((t) => t.id)).toEqual(["t-q2l5yx", "t-c9v7hb"]);

    // Combined AND: risksOnly + person: "leo" -> t-h8c2mw and t-q2l5yx
    const leoRisks = queryMyDay(store, "2026-11-25", { risksOnly: true, person: "leo" });
    expect(leoRisks.summary.totalOpen).toBe(2);
    expect(leoRisks.sections.today.map((t) => t.id)).toEqual(["t-h8c2mw"]);
    expect(leoRisks.sections.waiting.map((t) => t.id)).toEqual(["t-q2l5yx"]);
  });
});

describe("extractBreadcrumbs & queryBreadcrumbs", () => {
  test("extracts non-empty bullet items under ## Breadcrumbs and ignores template blank bullets", () => {
    const template = [
      "# Day log – 2026-11-24",
      "",
      "## Breadcrumbs for tomorrow",
      "- ",
      "",
      "## Loose thoughts",
      "- Note",
      "",
    ].join("\n");
    expect(extractBreadcrumbs(template)).toEqual([]);

    const md = [
      "# Day log – 2026-11-24",
      "",
      "## Breadcrumbs for tomorrow",
      "- Start in checkout.spec.ts",
      "- ",
      "* Check PR #412",
      "",
      "## Loose thoughts",
      "- Something else",
    ].join("\n");
    expect(extractBreadcrumbs(md)).toEqual(["Start in checkout.spec.ts", "Check PR #412"]);
  });

  test("finds 2026-11-24 breadcrumbs and shutdownCompletedAt on 2026-11-25 in data.example", async () => {
    const store = await DataStore.open(EXAMPLE);
    const res = queryBreadcrumbs(store, "2026-11-25");
    expect(res).toEqual({
      date: "2026-11-24",
      items: [
        "Start in checkout.spec.ts: applyCoupon() fails on rounding",
        "PR #412 needs one more review from @sam",
      ],
      shutdownCompletedAt: "2026-11-24T17:04:00Z",
    });
  });

  test("skips days with empty breadcrumbs and enforces 14-day lookback limit", async () => {
    await withTempCopy(async (root) => {
      // On 2026-11-26, 2026-11-25 has only a blank template, so should skip to 2026-11-24
      const d25 = join(root, journalDir("2026-11-25"));
      mkdirSync(d25, { recursive: true });
      writeFileSync(
        join(d25, "day-log.md"),
        "# Day log – 2026-11-25\n\n## Breadcrumbs for tomorrow\n- \n\n## Loose thoughts\n- \n",
        "utf8",
      );

      const store = await DataStore.open(root);
      const res = queryBreadcrumbs(store, "2026-11-26");
      expect(res?.date).toBe("2026-11-24");
      expect(res?.items.length).toBe(2);

      // Exactly 14 days after 2026-11-24 is 2026-12-08 -> found
      expect(queryBreadcrumbs(store, "2026-12-08")?.date).toBe("2026-11-24");

      // 15 days after 2026-11-24 is 2026-12-09 -> outside 14-day window -> null
      expect(queryBreadcrumbs(store, "2026-12-09")).toBeNull();
    });
  });
});

describe("blockerAgeDays", () => {
  test("computes age in days using local calendar date of createdAt in timezone", () => {
    expect(blockerAgeDays("2026-11-23T10:00:00Z", "2026-11-25", "Europe/London")).toBe(2);

    // 2026-11-23T23:30:00Z is already 2026-11-24 00:30 in Europe/Warsaw (UTC+1)
    expect(blockerAgeDays("2026-11-23T23:30:00Z", "2026-11-25", "Europe/Warsaw")).toBe(1);
    expect(blockerAgeDays("2026-11-23T23:30:00Z", "2026-11-25", "UTC")).toBe(2);

    // 2026-11-25T02:00:00Z is still 2026-11-24 21:00 in America/New_York
    expect(blockerAgeDays("2026-11-25T02:00:00Z", "2026-11-25", "America/New_York")).toBe(1);
  });
});

describe("queryWall", () => {
  test("returns open blockers and open tasks in order and hides done and triage tasks", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);

      // Add an older blocked task so we test blocker ordering by ageDays desc
      const olderBlocker = await store.createTask({
        title: "Old blocked task",
        project: "website",
        status: "todo",
        priority: "normal",
        risk: false,
        blocked: true,
        rank: "zb",
        people: ["priya"],
        subtasks: [],
        initiative: "website-relaunch",
        createdAt: "2026-11-05T08:00:00Z",
      });

      const items = queryWall(store, "2026-11-25");

      // Blockers first (olderBlocker age 20 before t-f3g8sj age 15)
      const blockers = items.filter((i) => i.type === "blocker");
      expect(blockers.map((b) => b.task.id)).toEqual([olderBlocker.data.id, "t-f3g8sj"]);
      expect(blockers[0].ageDays).toBe(20);
      expect(blockers[1].ageDays).toBe(15);

      // Tasks next (14 open non-blocked tasks, sorted risk -> priority -> due -> rank)
      const tasks = items.filter((i) => i.type === "task");
      expect(tasks.length).toBe(14);
      expect(tasks.slice(0, 3).map((t) => t.task.id)).toEqual([
        "t-k3j9x2", // risk, critical
        "t-q2l5yx", // risk, high
        "t-h8c2mw", // risk, medium
      ]);

      // Overall order: all blockers, then all tasks
      const typeSequence = items.map((i) => i.type);
      const firstTaskIdx = typeSequence.indexOf("task");
      const lastBlockerIdx = typeSequence.lastIndexOf("blocker");
      expect(lastBlockerIdx >= 0 && lastBlockerIdx < firstTaskIdx).toBe(true);
      expect(items.some((i) => i.type === "archived")).toBe(false);

      // Explicit types: ["archived"] returns archived done tasks
      const archivedOnly = queryWall(store, "2026-11-25", { types: ["archived"] });
      expect(archivedOnly.map((i) => i.task.id)).toEqual(["t-d6r2kb"]);
      expect(archivedOnly[0].type).toBe("archived");
    });
  });

  test("combines initiative, person, and types filters with AND; initiative comes only from the task's own label", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);

      // Initiative only (tasks carrying that initiative label)
      const website = queryWall(store, "2026-11-25", { initiative: "website-relaunch" });
      expect(website.map((i) => i.task.id)).toEqual([
        "t-f3g8sj", // blocked task
        "t-k3j9x2", // risk, critical
        "t-h8c2mw", // risk, medium
        "t-p0q7ze", // high, due 11-22
        "t-r5n1vd", // medium, due 11-24
        "t-m1z4ro", // medium, due 11-27, rank zn
        "t-n6t2pe", // medium, due 11-27, rank zw
        "t-a5k8wi", // medium, due 12-01
      ]);

      // A task labelled with the initiative appears under it
      const looseInitTask = await store.createTask({
        title: "Loose website initiative milestone",
        project: "website",
        status: "todo",
        priority: "later",
        risk: false,
        rank: "zd",
        people: ["priya"],
        subtasks: [],
        initiative: "website-relaunch",
        createdAt: "2026-11-25T09:00:00Z",
      });
      // A task in project "website" WITHOUT an initiative label does not belong to "website-relaunch": projects carry no initiative
      const projectOnlyTask = await store.createTask({
        title: "Project task without an initiative label",
        status: "todo",
        priority: "later",
        risk: false,
        rank: "ze",
        people: [],
        subtasks: [],
        project: "website",
        createdAt: "2026-11-25T09:00:00Z",
      });

      const websiteWithVirtual = queryWall(store, "2026-11-25", {
        initiative: "website-relaunch",
      });
      const virtualIds = websiteWithVirtual.map((i) => i.task.id);
      expect(virtualIds).toContain(looseInitTask.data.id);
      expect(virtualIds).not.toContain(projectOnlyTask.data.id);

      // Person matches people OR waitingOn on tasks
      const priyaWebsite = queryWall(store, "2026-11-25", {
        initiative: "website-relaunch",
        person: "priya",
      });
      expect(priyaWebsite.map((i) => i.task.id)).toEqual([
        "t-f3g8sj",
        "t-m1z4ro",
        looseInitTask.data.id,
      ]);

      // Types subset
      const priyaBlockers = queryWall(store, "2026-11-25", {
        initiative: "website-relaunch",
        person: "priya",
        types: ["blocker"],
      });
      expect(priyaBlockers.map((i) => i.task.id)).toEqual(["t-f3g8sj"]);

      // Empty types returns []
      expect(queryWall(store, "2026-11-25", { types: [] })).toEqual([]);

      // Leo waitingOn task in harbour-cafe
      const leoHarbour = queryWall(store, "2026-11-25", {
        initiative: "harbour-cafe",
        person: "leo",
        types: ["task"],
      });
      expect(leoHarbour.map((i) => i.task.id)).toEqual(["t-q2l5yx", "t-c9v7hb"]);
    });
  });

  test("filters by search query (3+ chars) across task title and task notes", async () => {
    const store = await DataStore.open(EXAMPLE);
    const baseline = queryWall(store, "2026-11-25");

    // Fewer than 3 trimmed characters does not filter
    expect(queryWall(store, "2026-11-25", { search: "" }).length).toBe(baseline.length);
    expect(queryWall(store, "2026-11-25", { search: "PR" }).length).toBe(baseline.length);
    expect(queryWall(store, "2026-11-25", { search: "  ab  " }).length).toBe(baseline.length);

    // Case-insensitive title match (3+ chars)
    const byTitle = queryWall(store, "2026-11-25", { search: "applycoupon" });
    expect(byTitle.map((i) => i.task.id)).toEqual(["t-k3j9x2"]);

    // Case-insensitive note content match (tasks/t-k3j9x2.md contains "PR #398" and "banker's rounding")
    const byNote = queryWall(store, "2026-11-25", { search: "pr #398" });
    expect(byNote.map((i) => i.task.id)).toEqual(["t-k3j9x2"]);

    // Combines with initiative filter via AND
    const wrongInit = queryWall(store, "2026-11-25", {
      initiative: "harbour-cafe",
      search: "banker's",
    });
    expect(wrongInit).toEqual([]);

    const rightInit = queryWall(store, "2026-11-25", {
      initiative: "website-relaunch",
      search: "banker's",
    });
    expect(rightInit.map((i) => i.task.id)).toEqual(["t-k3j9x2"]);
  });
});

describe("queryMyDay search", () => {
  test("requires at least 3 trimmed characters and matches task title and notes", async () => {
    const store = await DataStore.open(EXAMPLE);
    const baseline = queryMyDay(store, "2026-11-25");

    // Fewer than 3 trimmed characters does not filter
    expect(queryMyDay(store, "2026-11-25", { search: "a" }).summary.totalOpen).toBe(
      baseline.summary.totalOpen,
    );
    expect(queryMyDay(store, "2026-11-25", { search: "  pr " }).summary.totalOpen).toBe(
      baseline.summary.totalOpen,
    );

    // Matches by title (case-insensitive)
    const byTitle = queryMyDay(store, "2026-11-25", { search: "APPLYCOUPON" });
    expect(byTitle.sections.inProgress.map((t) => t.id)).toEqual(["t-k3j9x2"]);
    expect(byTitle.summary.totalOpen).toBe(1);

    // Matches by task Markdown note (tasks/t-k3j9x2.md)
    const byNote = queryMyDay(store, "2026-11-25", { search: "currency library" });
    expect(byNote.sections.inProgress.map((t) => t.id)).toEqual(["t-k3j9x2"]);
    expect(byNote.summary.totalOpen).toBe(1);

    // Combines with person filter using AND
    const wrongPerson = queryMyDay(store, "2026-11-25", {
      person: "leo",
      search: "currency library",
    });
    expect(wrongPerson.summary.totalOpen).toBe(0);
  });
});

describe("queryInitiativeSummary", () => {
  test("computes openTasks, overdue, openBlockers, and people counts on data.example", async () => {
    const store = await DataStore.open(EXAMPLE);

    const website = queryInitiativeSummary(store, "website-relaunch", "2026-11-25");
    expect(website).toEqual({
      slug: "website-relaunch",
      name: "Website relaunch",
      description: "New site live before the January campaign.",
      due: "2027-01-15",
      openTasks: 8,
      overdue: 2,
      openBlockers: 1,
      people: [
        { slug: "maya", name: "Maya Chen", taskCount: 2, blockerCount: 0, total: 2 },
        { slug: "priya", name: "Priya Shah", taskCount: 1, blockerCount: 1, total: 2 },
        { slug: "sam", name: "Sam Ortiz", taskCount: 2, blockerCount: 0, total: 2 },
        { slug: "leo", name: "Leo Martin", taskCount: 1, blockerCount: 0, total: 1 },
      ],
    });

    const harbour = queryInitiativeSummary(store, "harbour-cafe", "2026-11-25");
    expect(harbour).toEqual({
      slug: "harbour-cafe",
      name: "Harbour Café",
      description: "Client account.",
      openTasks: 3,
      overdue: 1,
      openBlockers: 0,
      people: [
        { slug: "leo", name: "Leo Martin", taskCount: 2, blockerCount: 0, total: 2 },
        { slug: "anna-m", name: "Anna Meyer", taskCount: 1, blockerCount: 0, total: 1 },
      ],
    });

    const q1 = queryInitiativeSummary(store, "q1-planning", "2026-11-25");
    expect(q1).toEqual({
      slug: "q1-planning",
      name: "Q1 planning",
      openTasks: 3,
      overdue: 1,
      openBlockers: 0,
      people: [
        { slug: "anna-k", name: "Anna Kowalska", taskCount: 2, blockerCount: 0, total: 2 },
      ],
    });
  });

  test("throws not_found for an unknown slug", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      expect(() => queryInitiativeSummary(store, "missing-init", "2026-11-25")).toThrow(
        InTheLoopError,
      );
      try {
        queryInitiativeSummary(store, "missing-init", "2026-11-25");
      } catch (err) {
        expect((err as InTheLoopError).code).toBe("not_found");
      }
    });
  });
});
