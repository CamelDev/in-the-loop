import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, journalDir } from "../src/common.ts";
import { DataStore } from "../src/store.ts";
import {
  InTheLoopError,
  type IntentStep,
  type MarkdownDoc,
  type Task,
  type InTheLoopErrorCode,
  type WithEtag,
} from "../src/types.ts";
import { checkTree, summarize } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

function makeTempCopy(): string {
  const root = mkdtempSync(join(tmpdir(), "um2-store-"));
  cpSync(EXAMPLE, root, { recursive: true });
  return root;
}

async function withTempCopy(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = makeTempCopy();
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function sha256(absPath: string): string {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
}

async function expectInTheLoopError(
  promise: Promise<unknown>,
  code: InTheLoopErrorCode,
): Promise<InTheLoopError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof InTheLoopError).toBe(true);
  const err = caught as InTheLoopError;
  expect(err.code).toBe(code);
  return err;
}

async function expectRejectsMessage(promise: Promise<unknown>, substr: string): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof Error).toBe(true);
  expect((caught as Error).message).toContain(substr);
}

describe("DataStore loading and indexing", () => {
  test("opens temp copy of data.example with 0 problems, valid SHA-256 etags, and secondary indexes", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      expect(store.getRoot()).toBe(root);
      expect(store.isReadOnly()).toBe(false);
      expect(store.getProblems()).toEqual([]);
      expect(store.getBlockedIntents()).toEqual([]);

      expect(store.listPeople().length).toBe(7);
      expect(store.listInitiatives().length).toBe(3);
      expect(store.listProjects().length).toBe(4);
      expect(store.listTasks().length).toBe(20);
      expect(store.listRules().length).toBe(4);

      const etagRe = /^[0-9a-f]{64}$/;
      const cfg = store.getConfig();
      expect(cfg).toBeDefined();
      expect(etagRe.test(cfg!.etag)).toBe(true);
      expect(cfg!.etag).toBe(sha256(join(root, "config.json")));

      const sched = store.getSchedule();
      expect(sched).toBeDefined();
      expect(sched!.etag).toBe(sha256(join(root, "schedule.json")));

      for (const t of store.listTasks()) {
        expect(etagRe.test(t.etag)).toBe(true);
        expect(t.etag).toBe(sha256(join(root, `tasks/${t.data.id}.json`)));
      }

      const taskNote = store.getTaskNote("t-k3j9x2");
      expect(taskNote.exists).toBe(true);
      expect(taskNote.etag).toBe(sha256(join(root, "tasks/t-k3j9x2.md")));

      const missingTaskNote = store.getTaskNote("t-000000");
      expect(missingTaskNote).toEqual({ text: "", exists: false });

      const bd = store.getDayLog("2026-11-24");
      expect(bd.exists).toBe(true);
      expect(bd.etag).toBe(sha256(join(root, "journal/2026/11/24/day-log.md")));

      // Secondary index lookups
      const byProj = store.byProject("website");
      expect(byProj.tasks.length).toBeGreaterThanOrEqual(1);
      expect(byProj.tasks.every((t) => t.project === "website")).toBe(true);

      const byInit = store.byInitiative("website-relaunch");
      expect(byInit.tasks.every((t) => t.initiative === "website-relaunch")).toBe(true);

      // byPerson includes both people array and waitingOn without duplicating
      const tasks = store.listTasks().map((x) => x.data);
      const expectedMayaTaskIds = new Set(
        tasks.filter((t) => t.people.includes("maya") || t.waitingOn === "maya").map((t) => t.id),
      );
      const byMaya = store.byPerson("maya");
      expect(new Set(byMaya.tasks.map((t) => t.id))).toEqual(expectedMayaTaskIds);
      expect(byMaya.tasks.length).toBe(expectedMayaTaskIds.size);

      const waitingOnlyTask = tasks.find((t) => t.waitingOn && !t.people.includes(t.waitingOn));
      if (waitingOnlyTask && waitingOnlyTask.waitingOn) {
        const byWaiter = store.byPerson(waitingOnlyTask.waitingOn);
        expect(byWaiter.tasks.some((t) => t.id === waitingOnlyTask.id)).toBe(true);
      }

      const todos = store.byStatus("todo");
      expect(todos.length).toBe(tasks.filter((t) => t.status === "todo").length);
      expect(todos.every((t) => t.status === "todo")).toBe(true);

      const due25 = store.byDue("2026-11-25");
      expect(due25.length).toBe(tasks.filter((t) => t.due === "2026-11-25").length);
      expect(due25.every((t) => t.due === "2026-11-25")).toBe(true);

      const rec = store.byRecurringId("r-s7d3nq");
      expect(rec.length).toBe(tasks.filter((t) => t.recurringId === "r-s7d3nq").length);
      expect(rec.every((t) => t.recurringId === "r-s7d3nq")).toBe(true);

      // Getters return clones
      const fetched = store.getTask("t-k3j9x2")!;
      const origTitle = fetched.data.title;
      fetched.data.title = "Mutated";
      expect(store.getTask("t-k3j9x2")!.data.title).toBe(origTitle);

      // getIndex returns populated maps
      const idx = store.getIndex();
      expect(idx.tasks.size).toBe(20);
      expect(idx.etags.get("config.json")).toBe(cfg!.etag);
    });
  });

  test("a leftover journal.json from the removed Journal feature raises no problem on open or on reloadPath", async () => {
    await withTempCopy(async (root) => {
      const rel = "journal/2026/11/24/journal.json";
      const legacy = canonicalJson({ date: "2026-11-24", done: [], plan: [], blockers: [], createdAt: "2026-11-24T09:00:00Z", updatedAt: "2026-11-24T09:00:00Z" });
      writeFileSync(join(root, rel), legacy, "utf8");

      const store = await DataStore.open(root);
      expect(store.getProblems()).toEqual([]);

      writeFileSync(join(root, rel), legacy.replace("09:00:00Z", "10:00:00Z"), "utf8");
      await store.reloadPath(rel);
      expect(store.getProblems()).toEqual([]);
    });
  });
});

describe("DataStore writes and validation", () => {
  test("creating and updating every item kind passes checkTree with 0 errors and 0 warnings", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const now = "2026-11-25T10:00:00Z";

      const cfg = store.getConfig()!;
      await store.saveConfig({ ...cfg.data, displayName: "InTheLoop.pro" }, cfg.etag);

      const sched = store.getSchedule()!;
      await store.saveSchedule(
        {
          ...sched.data,
          workdays: ["mon", "tue", "wed", "thu", "fri"],
        },
        sched.etag,
      );

      const createdPerson = await store.createPerson({
        slug: "elena",
        name: "Elena Vance",
        role: "Design lead",
        createdAt: now,
      });
      await store.updatePerson(
        "elena",
        { ...createdPerson.data, role: "Principal designer" },
        createdPerson.etag,
      );

      const createdInit = await store.createInitiative({
        slug: "mobile-v2",
        name: "Mobile v2",
        active: true,
        description: "New mobile architecture",
        due: "2027-03-01",
        createdAt: now,
      });
      await store.updateInitiative(
        "mobile-v2",
        { ...createdInit.data, description: "Updated description", due: "2027-03-15" },
        createdInit.etag,
      );

      const createdProj = await store.createProject({
        slug: "ios-app",
        name: "iOS App",
        color: "teal",
        createdAt: now,
      });
      await store.updateProject(
        "ios-app",
        { ...createdProj.data, name: "iOS App v2" },
        createdProj.etag,
      );

      const createdTask = await store.createTask({
        title: "Ship store layer",
        status: "todo",
        priority: "high",
        risk: true,
        rank: "z",
        people: ["elena"],
        subtasks: [{ title: "Write tests", done: true }],
        project: "ios-app",
        initiative: "mobile-v2",
        due: "2026-11-26",
        createdAt: now,
      });
      expect(/^t-[a-z0-9]{6}$/.test(createdTask.data.id)).toBe(true);
      await store.updateTask(
        createdTask.data.id,
        { ...createdTask.data, status: "in_progress", blocked: true },
        createdTask.etag,
      );

      const savedTaskNote = await store.saveTaskNote(createdTask.data.id, "# Notes\n- Line 1\n");
      expect(savedTaskNote.exists).toBe(true);
      await store.saveTaskNote(createdTask.data.id, "# Notes\n- Line 2\n", savedTaskNote.etag);

      const createdRule = await store.createRule({
        task: {
          title: "Weekly mobile sync",
          priority: "normal",
          risk: false,
          people: ["elena"],
          project: "ios-app",
          initiative: "mobile-v2",
        },
        frequency: "weekly",
        interval: 1,
        weekdays: ["wed"],
        startDate: "2026-11-25",
        paused: false,
        createdAt: now,
      });
      expect(/^r-[a-z0-9]{6}$/.test(createdRule.data.id)).toBe(true);
      await store.updateRule(
        createdRule.data.id,
        { ...createdRule.data, paused: true },
        createdRule.etag,
      );

      const savedDayState = await store.saveDayState("2026-11-28", {
        date: "2026-11-28",
        focus: { completed: 2 },
        shutdown: {
          checklist: {
            reviewRisks: true,
            dayLog: false,
            breadcrumbs: false,
          },
          step: 2,
        },
        updatedAt: now,
      });
      await store.saveDayState(
        "2026-11-28",
        { ...savedDayState.data, focus: { completed: 3 } },
        savedDayState.etag,
      );

      const savedBd = await store.saveDayLog("2026-11-28", "# Day log – 2026-11-28\n");
      await store.saveDayLog("2026-11-28", "# Day log – 2026-11-28\n- Thought\n", savedBd.etag);

      const tree = checkTree(root);
      expect(summarize(tree)).toEqual({ errors: 0, warnings: 0 });
      expect(tree.problems).toEqual([]);
    });
  });

  test("rejects invalid paths, slugs, ids, dates, and schema/reference errors with code invalid", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const now = "2026-11-25T10:00:00Z";

      await expectInTheLoopError(
        store.createPerson({ slug: "risk", name: "Risk", createdAt: now }),
        "invalid",
      );

      await expectInTheLoopError(
        store.createPerson({ slug: "../escape", name: "Evil", createdAt: now }),
        "invalid",
      );

      await expectInTheLoopError(store.saveTaskNote("../escape", "hi"), "invalid");

      await expectInTheLoopError(store.saveDayLog("2026-02-30", "bad date"), "invalid");

      await expectInTheLoopError(
        store.createTask({
          title: "Missing project ref",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "n",
          people: [],
          subtasks: [],
          project: "non-existent-project",
          createdAt: now,
        }),
        "invalid",
      );

      await expectInTheLoopError(
        store.createTask({
          title: "Done without completedAt",
          status: "done",
          priority: "normal",
          risk: false,
          rank: "n",
          people: [],
          subtasks: [],
          createdAt: now,
        }),
        "invalid",
      );
    });
  });
});

describe("DataStore concurrency, unknown keys, problems, read-only, line endings", () => {
  test("stale etag on JSON update rejects with conflict carrying current { data, etag }", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const original = store.getTask("t-k3j9x2")!;

      const updated = await store.updateTask(
        "t-k3j9x2",
        { ...original.data, title: "First update" },
        original.etag,
      );

      const err = await expectInTheLoopError(
        store.updateTask(
          "t-k3j9x2",
          { ...original.data, title: "Stale update" },
          original.etag,
        ),
        "conflict",
      );
      const current = err.current as WithEtag<Task>;
      expect(current.etag).toBe(updated.etag);
      expect(current.data.title).toBe("First update");
    });
  });

  test("external disk edit triggers conflict even before reloadPath", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const original = store.getTask("t-k3j9x2")!;

      const diskPath = join(root, "tasks/t-k3j9x2.json");
      const externalObj = { ...original.data, title: "Edited by Claude" };
      writeFileSync(diskPath, canonicalJson(externalObj), "utf8");
      const externalEtag = sha256(diskPath);

      const err = await expectInTheLoopError(
        store.updateTask(
          "t-k3j9x2",
          { ...original.data, title: "App edit" },
          original.etag,
        ),
        "conflict",
      );
      const current = err.current as WithEtag<Task>;
      expect(current.etag).toBe(externalEtag);
      expect(current.data.title).toBe("Edited by Claude");
    });
  });

  test("Markdown optimistic concurrency checks etag and exists", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const existing = store.getTaskNote("t-k3j9x2");
      expect(existing.exists).toBe(true);

      // Missing etag when file exists -> conflict with current MarkdownDoc
      const err1 = await expectInTheLoopError(
        store.saveTaskNote("t-k3j9x2", "Overwrite without etag"),
        "conflict",
      );
      expect(err1.current).toEqual({
        text: existing.text,
        exists: true,
        etag: existing.etag,
      } satisfies MarkdownDoc);

      // Providing an etag when file does not exist -> conflict with exists: false
      const err2 = await expectInTheLoopError(
        store.saveTaskNote("t-p0q7ze", "New note", "deadbeef".repeat(8)),
        "conflict",
      );
      expect(err2.current).toEqual({
        text: "",
        exists: false,
      } satisfies MarkdownDoc);
    });
  });

  test("preserves unknown JSON keys on update while allowing known optional keys to be cleared", async () => {
    await withTempCopy(async (root) => {
      const taskPath = join(root, "tasks/t-k3j9x2.json");
      const raw = JSON.parse(readFileSync(taskPath, "utf8"));
      raw.estimate = 5;
      raw.externalMeta = { synced: true };
      writeFileSync(taskPath, canonicalJson(raw), "utf8");

      const store = await DataStore.open(root);
      const loaded = store.getTask("t-k3j9x2")!;
      expect(loaded.data.estimate).toBe(5);

      // Caller passes standard fields without unknown keys and omits optional `due`
      const { estimate: _e, externalMeta: _m, due: _d, ...standardFields } = loaded.data;
      const updated = await store.updateTask(
        "t-k3j9x2",
        { ...(standardFields as Task), title: "Updated title" },
        loaded.etag,
      );

      expect(updated.data.title).toBe("Updated title");
      expect(updated.data.due).toBeUndefined();
      expect(updated.data.estimate).toBe(5);
      expect(updated.data.externalMeta).toEqual({ synced: true });

      const diskObj = JSON.parse(readFileSync(taskPath, "utf8"));
      expect(diskObj.estimate).toBe(5);
      expect(diskObj.externalMeta).toEqual({ synced: true });
      expect("due" in diskObj).toBe(false);
    });
  });

  test("corrupt or schema-invalid files land in getProblems() and are omitted from index without crashing", async () => {
    await withTempCopy(async (root) => {
      writeFileSync(join(root, "tasks/t-p0q7ze.json"), "{ broken json", "utf8");
      const badRulePath = join(root, "rules/r-s7d3nq.json");
      const badRule = JSON.parse(readFileSync(badRulePath, "utf8"));
      badRule.frequency = "hourly"; // invalid frequency
      writeFileSync(badRulePath, canonicalJson(badRule), "utf8");

      const store = await DataStore.open(root);
      const problems = store.getProblems();
      expect(problems.some((p) => p.path === "tasks/t-p0q7ze.json" && p.severity === "error")).toBe(true);
      expect(problems.some((p) => p.path === "rules/r-s7d3nq.json" && p.severity === "error")).toBe(true);

      expect(store.getTask("t-p0q7ze")).toBeUndefined();
      expect(store.listTasks().length).toBe(19);
      expect(store.getRule("r-s7d3nq")).toBeUndefined();
      expect(store.listRules().length).toBe(3);
    });
  });

  test("newer schemaVersion opens read-only and rejects every write with readonly", async () => {
    await withTempCopy(async (root) => {
      const cfgPath = join(root, "config.json");
      const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      cfg.schemaVersion = 2;
      writeFileSync(cfgPath, canonicalJson(cfg), "utf8");

      const store = await DataStore.open(root);
      expect(store.isReadOnly()).toBe(true);
      expect(store.getProblems().some((p) => p.rule === "schema-newer")).toBe(true);

      await expectInTheLoopError(
        store.saveConfig({ schemaVersion: 1, timezone: "UTC" }),
        "readonly",
      );
      await expectInTheLoopError(
        store.saveSchedule(store.getSchedule()!.data, store.getSchedule()!.etag),
        "readonly",
      );
      await expectInTheLoopError(
        store.createPerson({ slug: "bob", name: "Bob", createdAt: "2026-11-25T10:00:00Z" }),
        "readonly",
      );
      const p = store.getPerson("maya")!;
      await expectInTheLoopError(
        store.updatePerson("maya", { ...p.data, name: "Maya 2" }, p.etag),
        "readonly",
      );
      await expectInTheLoopError(
        store.createTask({
          title: "Nope",
          status: "todo",
          priority: "normal",
          risk: false,
          rank: "n",
          people: [],
          subtasks: [],
          createdAt: "2026-11-25T10:00:00Z",
        }),
        "readonly",
      );
      await expectInTheLoopError(store.saveTaskNote("t-k3j9x2", "hi", "x"), "readonly");
      await expectInTheLoopError(store.saveDayLog("2026-11-25", "hi"), "readonly");
      await expectInTheLoopError(store.fixFormat("schedule.json"), "readonly");
      await expectInTheLoopError(store.runIntent("noop", []), "readonly");
      await expectInTheLoopError(store.retryIntent("tx-missing"), "readonly");
      await expectInTheLoopError(store.discardIntent("tx-missing"), "readonly");
    });
  });

  test("Markdown preserves CRLF on existing CRLF files and writes LF on new files", async () => {
    await withTempCopy(async (root) => {
      const bdRel = `${journalDir("2026-11-24")}/day-log.md`;
      const bdPath = join(root, bdRel);
      const orig = readFileSync(bdPath, "utf8");
      writeFileSync(bdPath, orig.replace(/\n/g, "\r\n"), "utf8");

      const store = await DataStore.open(root);
      const loaded = store.getDayLog("2026-11-24");
      expect(loaded.exists).toBe(true);

      await store.saveDayLog("2026-11-24", "# Updated\n- Item 1\n", loaded.etag);
      const afterCrlf = readFileSync(bdPath, "utf8");
      expect(afterCrlf).toBe("# Updated\r\n- Item 1\r\n");

      // New markdown file always writes LF even if input had CRLF
      await store.saveDayLog("2026-11-29", "# New Day\r\n- Fresh line\r\n");
      const newBdPath = join(root, journalDir("2026-11-29"), "day-log.md");
      const afterLf = readFileSync(newBdPath, "utf8");
      expect(afterLf).toBe("# New Day\n- Fresh line\n");
    });
  });

  test("fixFormat rewrites CRLF/unformatted JSON into canonical LF and clears formatting problem", async () => {
    await withTempCopy(async (root) => {
      const taskPath = join(root, "tasks/t-k3j9x2.json");
      const raw = JSON.parse(readFileSync(taskPath, "utf8"));
      writeFileSync(taskPath, JSON.stringify(raw).replace(/\n/g, "\r\n"), "utf8");

      const store = await DataStore.open(root);
      expect(
        store.getProblems().some((p) => p.path === "tasks/t-k3j9x2.json" && p.rule === "format"),
      ).toBe(true);

      await store.fixFormat("tasks/t-k3j9x2.json");
      expect(
        store.getProblems().some((p) => p.path === "tasks/t-k3j9x2.json" && p.rule === "format"),
      ).toBe(false);

      const diskText = readFileSync(taskPath, "utf8");
      expect(diskText).toBe(canonicalJson(raw));
      expect(store.getTask("t-k3j9x2")!.etag).toBe(sha256(taskPath));
    });
  });

  test("reloadPath handles external add, modify, and delete and updates index, etag, and problems", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);

      // 1. Modify existing task
      const tPath = join(root, "tasks/t-k3j9x2.json");
      const tObj = JSON.parse(readFileSync(tPath, "utf8"));
      tObj.title = "Externally modified";
      writeFileSync(tPath, canonicalJson(tObj), "utf8");
      await store.reloadPath("tasks/t-k3j9x2.json");
      expect(store.getTask("t-k3j9x2")!.data.title).toBe("Externally modified");
      expect(store.getTask("t-k3j9x2")!.etag).toBe(sha256(tPath));

      // 2. Add new task
      const newTask: Task = {
        id: "t-abc123",
        title: "Externally added",
        status: "todo",
        priority: "later",
        risk: false,
        rank: "z",
        people: [],
        subtasks: [],
        project: "website",
        createdAt: "2026-11-25T12:00:00Z",
      };
      const newTaskPath = join(root, "tasks/t-abc123.json");
      writeFileSync(newTaskPath, canonicalJson(newTask), "utf8");
      await store.reloadPath("tasks/t-abc123.json");
      expect(store.getTask("t-abc123")?.data.title).toBe("Externally added");
      expect(store.byStatus("todo").some((t) => t.id === "t-abc123")).toBe(true);

      // 3. Delete existing person -> tasks referencing maya become invalid & omitted until restored
      const mayaPath = join(root, "people/maya.json");
      const mayaBytes = readFileSync(mayaPath);
      rmSync(mayaPath);
      await store.reloadPath("people/maya.json");
      expect(store.getPerson("maya")).toBeUndefined();
      expect(store.getProblems().some((p) => p.rule === "reference" && p.message.includes("maya"))).toBe(true);

      // Restore maya
      writeFileSync(mayaPath, mayaBytes);
      await store.reloadPath("people/maya.json");
      expect(store.getPerson("maya")).toBeDefined();
      expect(store.getProblems().some((p) => p.rule === "reference" && p.message.includes("maya"))).toBe(false);
    });
  });

  test("concurrent updates on the same path serialize cleanly via path lock", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const orig = store.getTask("t-k3j9x2")!;
      const p1 = store.updateTask("t-k3j9x2", { ...orig.data, title: "Concurrent 1" }, orig.etag);
      const p2 = store.updateTask("t-k3j9x2", { ...orig.data, title: "Concurrent 2" }, orig.etag);
      const results = await Promise.allSettled([p1, p2]);
      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect((rejected[0] as PromiseRejectedResult).reason.code).toBe("conflict");
    });
  });
});

describe("DataStore intent log recovery and conflict blocking", () => {
  function buildThreeStepIntent(store: DataStore): {
    steps: IntentStep[];
    newTaskId: string;
    updatedTaskId: string;
    bdDate: string;
  } {
    const newTaskId = "t-int001";
    const newTask: Task = {
      id: newTaskId,
      title: "Intent created task",
      status: "todo",
      priority: "normal",
      risk: false,
      rank: "zz",
      people: [],
      subtasks: [],
      project: "website",
      createdAt: "2026-11-25T12:00:00Z",
    };

    const existingTask = store.getTask("t-k3j9x2")!;
    const updatedTask: Task = {
      ...existingTask.data,
      title: "Updated via intent",
    };

    const bdDate = "2026-11-24";
    const bd = store.getDayLog(bdDate);

    const steps: IntentStep[] = [
      {
        path: `tasks/${newTaskId}.json`,
        beforeEtag: "absent",
        afterContent: canonicalJson(newTask),
      },
      {
        path: "tasks/t-k3j9x2.json",
        beforeEtag: existingTask.etag,
        afterContent: canonicalJson(updatedTask),
      },
      {
        path: `${journalDir(bdDate)}/day-log.md`,
        beforeEtag: bd.etag!,
        afterContent: bd.text + `- [x] Intent created task <!-- ${newTaskId} -->\n`,
      },
    ];
    return { steps, newTaskId, updatedTaskId: "t-k3j9x2", bdDate };
  }

  test("recovers intent interrupted after step 0 without duplicates", async () => {
    await withTempCopy(async (root) => {
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (stepIndex) => {
          if (stepIndex === 0) throw new Error("Simulated crash after step 0");
        },
      });

      const { steps, newTaskId, updatedTaskId, bdDate } = buildThreeStepIntent(store1);
      await expectRejectsMessage(
        store1.runIntent("promote", steps),
        "Simulated crash after step 0",
      );

      const txDir = join(root, ".intheloop/tx");
      expect(existsSync(txDir)).toBe(true);
      expect(readdirSync(txDir).length).toBe(1);
      // Step 0 ran, steps 1 & 2 did not
      expect(existsSync(join(root, `tasks/${newTaskId}.json`))).toBe(true);

      // Reopen replays remaining steps and deletes intent file
      const store2 = await DataStore.open(root);
      expect(readdirSync(txDir).length).toBe(0);
      expect(store2.getBlockedIntents()).toEqual([]);
      expect(store2.getTask(newTaskId)?.data.title).toBe("Intent created task");
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("Updated via intent");
      expect(store2.getDayLog(bdDate).text).toContain(`<!-- ${newTaskId} -->`);
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("recovers intent interrupted after step 1 without duplicates", async () => {
    await withTempCopy(async (root) => {
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (stepIndex) => {
          if (stepIndex === 1) throw new Error("Simulated crash after step 1");
        },
      });

      const { steps, newTaskId, updatedTaskId, bdDate } = buildThreeStepIntent(store1);
      await expectRejectsMessage(
        store1.runIntent("promote", steps),
        "Simulated crash after step 1",
      );

      const txDir = join(root, ".intheloop/tx");
      expect(readdirSync(txDir).length).toBe(1);

      const store2 = await DataStore.open(root);
      expect(readdirSync(txDir).length).toBe(0);
      expect(store2.getBlockedIntents()).toEqual([]);
      expect(store2.getTask(newTaskId)?.data.title).toBe("Intent created task");
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("Updated via intent");
      expect(store2.getDayLog(bdDate).text).toContain(`<!-- ${newTaskId} -->`);
      expect(summarize(checkTree(root))).toEqual({ errors: 0, warnings: 0 });
    });
  });

  test("blocks intent when external edit modifies a pending file, and supports retryIntent", async () => {
    await withTempCopy(async (root) => {
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (stepIndex) => {
          if (stepIndex === 0) throw new Error("Crash after step 0");
        },
      });

      const { steps, newTaskId, updatedTaskId, bdDate } = buildThreeStepIntent(store1);
      const originalTaskBytes = readFileSync(join(root, "tasks/t-k3j9x2.json"));
      await expectRejectsMessage(store1.runIntent("promote", steps), "Crash after step 0");

      // External edit modifies step 1's file before reopen
      const tObj = JSON.parse(originalTaskBytes.toString("utf8"));
      tObj.title = "External conflicting edit";
      writeFileSync(join(root, "tasks/t-k3j9x2.json"), canonicalJson(tObj), "utf8");

      const store2 = await DataStore.open(root);
      const blocked = store2.getBlockedIntents();
      expect(blocked.length).toBe(1);
      expect(blocked[0].conflictingPath).toBe("tasks/t-k3j9x2.json");
      expect(blocked[0].currentContent).toContain("External conflicting edit");
      expect(blocked[0].record.steps[1].afterContent).toContain("Updated via intent");

      // Writes to any path in the blocked intent fail with code "blocked"
      const currentTask = store2.getTask(updatedTaskId)!;
      await expectInTheLoopError(
        store2.updateTask(updatedTaskId, { ...currentTask.data, title: "Should fail" }, currentTask.etag),
        "blocked",
      );

      const bd = store2.getDayLog(bdDate);
      await expectInTheLoopError(store2.saveDayLog(bdDate, "Should fail", bd.etag), "blocked");

      // Retrying without resolving still fails with "blocked"
      await expectInTheLoopError(store2.retryIntent(blocked[0].record.id), "blocked");

      // Restore conflicting file to beforeEtag state and retryIntent
      writeFileSync(join(root, "tasks/t-k3j9x2.json"), originalTaskBytes);
      await store2.retryIntent(blocked[0].record.id);

      expect(store2.getBlockedIntents()).toEqual([]);
      expect(readdirSync(join(root, ".intheloop/tx")).length).toBe(0);
      expect(store2.getTask(newTaskId)?.data.title).toBe("Intent created task");
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("Updated via intent");
      expect(store2.getDayLog(bdDate).text).toContain(`<!-- ${newTaskId} -->`);

      // Writes are unblocked again
      const latest = store2.getTask(updatedTaskId)!;
      await store2.updateTask(updatedTaskId, { ...latest.data, title: "Now unblocked" }, latest.etag);
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("Now unblocked");
    });
  });

  test("retryIntent also succeeds when conflicting file on disk is updated to match afterContent", async () => {
    await withTempCopy(async (root) => {
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (stepIndex) => {
          if (stepIndex === 0) throw new Error("Crash after step 0");
        },
      });

      const { steps, updatedTaskId, bdDate } = buildThreeStepIntent(store1);
      await expectRejectsMessage(store1.runIntent("promote", steps), "Crash after step 0");

      const tPath = join(root, "tasks/t-k3j9x2.json");
      const tObj = JSON.parse(readFileSync(tPath, "utf8"));
      tObj.title = "External conflict";
      writeFileSync(tPath, canonicalJson(tObj), "utf8");

      const store2 = await DataStore.open(root);
      const blocked = store2.getBlockedIntents();
      expect(blocked.length).toBe(1);

      // Accept intent's afterContent on disk, then retryIntent completes remaining steps
      writeFileSync(tPath, blocked[0].record.steps[1].afterContent, "utf8");
      await store2.retryIntent(blocked[0].record.id);

      expect(store2.getBlockedIntents()).toEqual([]);
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("Updated via intent");
      expect(store2.getDayLog(bdDate).text).toContain("<!-- t-int001 -->");
    });
  });

  test("discardIntent clears blocked intent, removes tx file, and unblocks paths", async () => {
    await withTempCopy(async (root) => {
      const store1 = await DataStore.open(root, {
        onAfterIntentStep: (stepIndex) => {
          if (stepIndex === 0) throw new Error("Crash after step 0");
        },
      });

      const { steps, updatedTaskId } = buildThreeStepIntent(store1);
      await expectRejectsMessage(store1.runIntent("promote", steps), "Crash after step 0");

      const tPath = join(root, "tasks/t-k3j9x2.json");
      const tObj = JSON.parse(readFileSync(tPath, "utf8"));
      tObj.title = "External edit kept";
      writeFileSync(tPath, canonicalJson(tObj), "utf8");

      const store2 = await DataStore.open(root);
      const blocked = store2.getBlockedIntents();
      expect(blocked.length).toBe(1);

      await store2.discardIntent(blocked[0].record.id);
      expect(store2.getBlockedIntents()).toEqual([]);
      expect(readdirSync(join(root, ".intheloop/tx")).length).toBe(0);

      // Now writes to previously blocked paths succeed
      const latest = store2.getTask(updatedTaskId)!;
      expect(latest.data.title).toBe("External edit kept");
      await store2.updateTask(updatedTaskId, { ...latest.data, title: "After discard" }, latest.etag);
      expect(store2.getTask(updatedTaskId)?.data.title).toBe("After discard");
    });
  });
});
