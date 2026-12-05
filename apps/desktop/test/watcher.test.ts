import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  DataStore,
  type CoreChangedEvent,
  type CoreProblemsEvent,
  type Task,
} from "@intheloop/core";
import { DataWatcher, isIgnoredRelPath } from "../src/main/watcher.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withWatcher(
  fn: (ctx: {
    root: string;
    store: DataStore;
    watcher: DataWatcher;
    events: CoreChangedEvent[];
    problemsEvents: CoreProblemsEvent[];
    waitForEvent: (
      predicate: (ev: CoreChangedEvent) => boolean,
      timeoutMs?: number,
    ) => Promise<CoreChangedEvent>;
  }) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-watcher-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const store = await DataStore.open(root);
  const events: CoreChangedEvent[] = [];
  const problemsEvents: CoreProblemsEvent[] = [];
  const waiters: Array<{
    predicate: (ev: CoreChangedEvent) => boolean;
    resolve: (ev: CoreChangedEvent) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  const watcher = new DataWatcher({
    store,
    onChanged: (ev) => {
      events.push(ev);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (w.predicate(ev)) {
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(ev);
        }
      }
    },
    onProblems: (ev) => {
      problemsEvents.push(ev);
    },
  });

  const waitForEvent = (
    predicate: (ev: CoreChangedEvent) => boolean,
    timeoutMs = 500,
  ): Promise<CoreChangedEvent> => {
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise<CoreChangedEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for watcher event`));
      }, timeoutMs);
      waiters.push({ predicate, resolve, reject, timer });
    });
  };

  try {
    await watcher.ready();
    await fn({ root, store, watcher, events, problemsEvents, waitForEvent });
  } finally {
    await watcher.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe("DataWatcher", () => {
  test("isIgnoredRelPath filters .git, .intheloop, *.tmp, and dotfiles", () => {
    expect(isIgnoredRelPath("")).toBe(false);
    expect(isIgnoredRelPath("tasks/t-k3j9x2.json")).toBe(false);
    expect(isIgnoredRelPath(".git/HEAD")).toBe(true);
    expect(isIgnoredRelPath(".intheloop/tx/1.json")).toBe(true);
    expect(isIgnoredRelPath("tasks/t-k3j9x2.json.tmp")).toBe(true);
    expect(isIgnoredRelPath("tasks/.DS_Store")).toBe(true);
    expect(isIgnoredRelPath(".gitignore")).toBe(true);
  });

  test("hand-editing a task JSON emits changed within 500 ms and updates store.getTask", async () => {
    await withWatcher(async ({ root, store, waitForEvent }) => {
      const taskPath = join(root, "tasks", "t-k3j9x2.json");
      const task = JSON.parse(readFileSync(taskPath, "utf8")) as Task;
      task.title = "Edited externally on disk";

      const started = Date.now();
      writeFileSync(taskPath, canonicalJson(task), "utf8");

      const ev = await waitForEvent((e) => e.path === "tasks/t-k3j9x2.json" && !e.removed, 500);
      expect(Date.now() - started).toBeLessThanOrEqual(500);
      expect(ev).toEqual({
        kind: "task",
        idOrDate: "t-k3j9x2",
        path: "tasks/t-k3j9x2.json",
        removed: false,
      });
      expect(store.getTask("t-k3j9x2")?.data.title).toBe("Edited externally on disk");
    });
  });

  test("hand-editing a task Markdown note emits changed within 500 ms and updates store.getTaskNote", async () => {
    await withWatcher(async ({ root, store, waitForEvent }) => {
      const notePath = join(root, "tasks", "t-k3j9x2.md");
      writeFileSync(notePath, "# Updated note\n\nWatcher picked this up.\n", "utf8");

      const started = Date.now();
      const ev = await waitForEvent((e) => e.path === "tasks/t-k3j9x2.md" && !e.removed, 500);
      expect(Date.now() - started).toBeLessThanOrEqual(500);
      expect(ev).toEqual({
        kind: "task-note",
        idOrDate: "t-k3j9x2",
        path: "tasks/t-k3j9x2.md",
        removed: false,
      });
      expect(store.getTaskNote("t-k3j9x2").text).toBe("# Updated note\n\nWatcher picked this up.\n");
    });
  });

  test("deleting a file emits changed with removed: true and removes it from store", async () => {
    await withWatcher(async ({ root, store, waitForEvent }) => {
      expect(store.getTask("t-k3j9x2")).toBeDefined();
      rmSync(join(root, "tasks", "t-k3j9x2.json"));

      const ev = await waitForEvent((e) => e.path === "tasks/t-k3j9x2.json" && e.removed, 500);
      expect(ev).toEqual({
        kind: "task",
        idOrDate: "t-k3j9x2",
        path: "tasks/t-k3j9x2.json",
        removed: true,
      });
      expect(store.getTask("t-k3j9x2")).toBeUndefined();
    });
  });

  test("ignores files under .intheloop/, *.tmp, and dotfiles", async () => {
    await withWatcher(async ({ root, events, waitForEvent }) => {
      mkdirSync(join(root, ".intheloop", "tx"), { recursive: true });
      writeFileSync(join(root, ".intheloop", "tx", "tx-1.json"), "{}\n", "utf8");
      writeFileSync(join(root, "tasks", "scratch.tmp"), "temp\n", "utf8");
      writeFileSync(join(root, "tasks", ".hidden.json"), "{}\n", "utf8");

      // Trigger a real tracked edit and wait for it; ignored writes must not emit events.
      const taskPath = join(root, "tasks", "t-k3j9x2.json");
      const task = JSON.parse(readFileSync(taskPath, "utf8")) as Task;
      task.title = "Check ignored paths";
      writeFileSync(taskPath, canonicalJson(task), "utf8");

      await waitForEvent((e) => e.path === "tasks/t-k3j9x2.json" && !e.removed, 500);

      expect(events.some((e) => e.path.startsWith(".intheloop"))).toBe(false);
      expect(events.some((e) => e.path.endsWith(".tmp"))).toBe(false);
      expect(events.some((e) => e.path.includes(".hidden"))).toBe(false);
    });
  });
});
