import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCoreService } from "../src/service/index.ts";
import { DataStore } from "../src/store.ts";
import { checkTree, summarize } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");
const fixedNow = new Date("2026-11-25T10:00:00Z");

async function withService(fn: (svc: ReturnType<typeof createCoreService>, store: DataStore, root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-projreq-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try {
    const store = await DataStore.open(root);
    await fn(createCoreService({ getStore: () => store, clock: () => fixedNow }), store, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("a task may have no project (Triage); a repeat rule and the project lifecycle still need one", () => {
  test("a task can change or clear its project without touching its initiative", async () => {
    await withService(async (svc, store) => {
      const t = store.getTask("t-k3j9x2")!;
      const moved = await svc["tasks:update"]("t-k3j9x2", { project: "personal" }, t.etag);
      expect(moved.data.project).toBe("personal");
      expect(moved.data.initiative).toBe("website-relaunch");
      const cleared = await svc["tasks:update"]("t-k3j9x2", { project: undefined }, moved.etag);
      expect(cleared.data.project).toBeUndefined();
      expect(cleared.data.initiative).toBe("website-relaunch");
    });
  });

  test("a task or quick-added task without a project is created, but a repeat rule without one is refused", async () => {
    await withService(async (svc, store) => {
      const before = store.listTasks().length;
      const bare = await svc["tasks:create"]({ title: "No home" });
      expect(bare.data.project).toBeUndefined();
      expect((await svc["tasks:list"]({ triage: true })).some((t) => t.data.id === bare.data.id)).toBe(true);
      const quick = await svc["quickAdd:commit"]("Call the bank tomorrow");
      expect(quick.data.project).toBeUndefined();
      await expect(
        svc["rules:create"]({ task: { title: "Water the plants" }, frequency: "daily", interval: 1, startDate: "2026-11-25" }),
      ).rejects.toThrow(/project is required/);
      expect(store.listTasks().length).toBe(before + 2);
      const ok = await svc["quickAdd:commit"]("Call the bank tomorrow #personal");
      expect(ok.data.project).toBe("personal");
    });
  });

  test("a project with open tasks or repeat rules cannot be deleted, while a project with only done tasks deletes them too", async () => {
    await withService(async (svc, store, root) => {
      await expect(svc["projects:delete"]("website")).rejects.toThrow(/still has/);
      expect(store.getProject("website")).toBeDefined();

      // Empty project can be deleted
      await svc["projects:create"]({ slug: "empty", name: "Empty" });
      await svc["projects:delete"]("empty");
      expect(store.getProject("empty")).toBeUndefined();

      // Project with only done tasks (plus a note and another task depending on it) can be deleted
      await svc["projects:create"]({ slug: "done-only", name: "Done only" });
      const created = await svc["tasks:create"]({ title: "Finished task", project: "done-only" });
      await svc["tasks:note:save"](created.data.id, "Completed notes");
      await svc["tasks:complete"](created.data.id);
      const dependent = await svc["tasks:create"]({
        title: "Follow-up elsewhere",
        project: "personal",
        dependsOn: [created.data.id],
      });

      await svc["projects:delete"]("done-only");
      expect(store.getProject("done-only")).toBeUndefined();
      expect(store.getTask(created.data.id)).toBeUndefined();
      expect(store.getTaskNote(created.data.id).exists).toBe(false);
      expect(store.getTask(dependent.data.id)?.data.dependsOn).toBeUndefined();
      expect(summarize(checkTree(root)).errors).toBe(0);
    });
  });

  test("a project can only be archived when it has no open tasks", async () => {
    await withService(async (svc, store) => {
      const website = store.getProject("website")!;
      await expect(
        svc["projects:update"]("website", { archived: true }, website.etag),
      ).rejects.toThrow(/open task/);
      expect(store.getProject("website")?.data.archived).toBeUndefined();

      // Project with only done tasks can be archived and unarchived
      const proj = await svc["projects:create"]({ slug: "finished", name: "Finished" });
      const task = await svc["tasks:create"]({ title: "All done", project: "finished" });
      await expect(
        svc["projects:update"]("finished", { archived: true }, proj.etag),
      ).rejects.toThrow(/open task/);

      await svc["tasks:complete"](task.data.id);
      const archived = await svc["projects:update"]("finished", { archived: true }, proj.etag);
      expect(archived.data.archived).toBe(true);

      const unarchived = await svc["projects:update"]("finished", { archived: false }, archived.etag);
      expect(unarchived.data.archived).toBe(false);
    });
  });
});
