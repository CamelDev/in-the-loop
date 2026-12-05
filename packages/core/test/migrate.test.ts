import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planProjectMigration } from "../src/migrate.ts";
import { DataStore } from "../src/store.ts";
import { checkTree } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

const task = (extra: Record<string, unknown>) => ({
  createdAt: "2026-11-10T09:00:00Z", id: "t-aaaaaa", people: [], priority: "normal", rank: "m", risk: false, status: "todo", subtasks: [], title: "x", ...extra,
});

describe("planProjectMigration", () => {
  test("pushes a project's initiative down to its tasks and rule templates, keeps a task's own, and drops the project key", () => {
    const writes = planProjectMigration([
      { path: "projects/web.json", obj: { slug: "web", name: "Web", createdAt: "2026-10-01T09:00:00Z", initiative: "relaunch" } },
      { path: "tasks/t-aaaaaa.json", obj: task({ project: "web" }) },
      { path: "tasks/t-bbbbbb.json", obj: task({ id: "t-bbbbbb", project: "web", initiative: "other" }) },
      { path: "rules/r-aaaaaa.json", obj: { id: "r-aaaaaa", task: { title: "x", priority: "normal", risk: false, people: [], project: "web" } } },
    ]);
    const byPath = Object.fromEntries(writes.map((w) => [w.path, JSON.parse(w.content)]));
    expect(byPath["projects/web.json"].initiative).toBeUndefined();
    expect(byPath["tasks/t-aaaaaa.json"].initiative).toBe("relaunch");
    expect(byPath["tasks/t-bbbbbb.json"]).toBeUndefined();
    expect(byPath["rules/r-aaaaaa.json"].task.initiative).toBe("relaunch");
  });

  test("never invents a project for an orphaned task", () => {
    expect(planProjectMigration([{ path: "tasks/t-aaaaaa.json", obj: task({}) }])).toEqual([]);
  });

  test("is a no-op on migrated data", () => {
    expect(planProjectMigration([
      { path: "projects/web.json", obj: { slug: "web", name: "Web", createdAt: "2026-10-01T09:00:00Z" } },
      { path: "tasks/t-aaaaaa.json", obj: task({ project: "web", initiative: "relaunch" }) },
    ])).toEqual([]);
  });
});

describe("DataStore.open", () => {
  test("migrates project initiatives, and loads a task with no project as-is (Triage) without moving it", async () => {
    const root = mkdtempSync(join(tmpdir(), "um2-migrate-"));
    try {
      cpSync(EXAMPLE, root, { recursive: true });
      writeFileSync(join(root, "projects/website.json"), JSON.stringify({ slug: "website", name: "Website relaunch", color: "blue", createdAt: "2026-10-01T09:00:00Z", initiative: "website-relaunch" }, null, 2) + "\n");
      const inherits = JSON.parse(readFileSync(join(root, "tasks/t-d6r2kb.json"), "utf8"));
      delete inherits.initiative;
      writeFileSync(join(root, "tasks/t-d6r2kb.json"), JSON.stringify(inherits, null, 2) + "\n");
      const orphan = JSON.parse(readFileSync(join(root, "tasks/t-a5k8wi.json"), "utf8"));
      delete orphan.project;
      writeFileSync(join(root, "tasks/t-a5k8wi.json"), JSON.stringify(orphan, null, 2) + "\n");

      const store = await DataStore.open(root);
      expect(store.getProject("website")!.data.initiative).toBeUndefined();
      expect(store.getTask("t-d6r2kb")!.data.initiative).toBe("website-relaunch");
      // A task with no project is valid: it loads, is not rewritten, and is not a problem
      expect(store.getTask("t-a5k8wi")).toBeDefined();
      expect(JSON.parse(readFileSync(join(root, "tasks/t-a5k8wi.json"), "utf8")).project).toBeUndefined();
      expect(store.getProblems().some((p) => p.rule === "no-project")).toBe(false);
      expect(checkTree(root).problems.some((p) => p.rule === "no-project")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("assignProject only touches an orphan, needs an existing project, and rejects other paths", async () => {
    const root = mkdtempSync(join(tmpdir(), "um2-assign-"));
    try {
      cpSync(EXAMPLE, root, { recursive: true });
      const rule = JSON.parse(readFileSync(join(root, "rules/r-s7d3nq.json"), "utf8"));
      delete rule.task.project;
      writeFileSync(join(root, "rules/r-s7d3nq.json"), JSON.stringify(rule, null, 2) + "\n");
      const store = await DataStore.open(root);
      await expect(store.assignProject("tasks/t-k3j9x2.json", "personal")).rejects.toThrow(/already has a project/);
      await expect(store.assignProject("rules/r-s7d3nq.json", "nope")).rejects.toThrow(/no project/);
      await expect(store.assignProject("people/maya.json", "personal")).rejects.toThrow(/task or repeat rule/);
      await store.assignProject("rules/r-s7d3nq.json", "q1");
      expect(store.getRule("r-s7d3nq")!.data.task.project).toBe("q1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
