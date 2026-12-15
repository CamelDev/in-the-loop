import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AI_OPS, executeAiOp, type AiOpsContext } from "../src/ai-ops.ts";
import { createCoreService } from "../src/service/index.ts";
import { DataStore } from "../src/store.ts";
import { validateObject } from "../src/validate.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withCtx(fn: (ctx: AiOpsContext) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "itl-pnotes-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const store = await DataStore.open(root);
  const clock = () => new Date("2026-11-25T10:00:00Z");
  const service = createCoreService({ getStore: () => store, clock });
  try {
    await fn({ service, getStore: () => store, clock });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  try {
    await p;
  } catch (err) {
    expect((err as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`expected rejection with code ${code}`);
}

const person = { slug: "zed", name: "Zed", createdAt: "2026-10-01T09:00:00Z" };

describe("person notes: validation", () => {
  test("accepts multi-line Markdown notes up to 20000 characters", () => {
    const ok = validateObject("person", { ...person, notes: "# Hi\n\n- a\n- b\n" }, "people/zed.json", "zed.json");
    expect(ok).toEqual([]);
    const max = validateObject("person", { ...person, notes: "x".repeat(20000) }, "people/zed.json", "zed.json");
    expect(max).toEqual([]);
  });

  test("rejects non-string and over-long notes", () => {
    const bad = validateObject("person", { ...person, notes: 5 }, "people/zed.json", "zed.json");
    expect(bad.some((p) => p.severity === "error")).toBe(true);
    const long = validateObject("person", { ...person, notes: "x".repeat(20001) }, "people/zed.json", "zed.json");
    expect(long.some((p) => p.severity === "error")).toBe(true);
  });

  test("notes is a known key (no unknown-key warning)", () => {
    const res = validateObject("person", { ...person, notes: "a" }, "people/zed.json", "zed.json");
    expect(res.some((p) => p.rule === "unknown-key")).toBe(false);
  });
});

describe("person notes: service and AI ops", () => {
  test("create, update, clear through the service", async () => {
    await withCtx(async ({ service }) => {
      const created = await service["people:create"]({ slug: "zed", name: "Zed", notes: "# One\n" });
      expect(created.data.notes).toBe("# One\n");
      const updated = await service["people:update"]("zed", { notes: "two" }, created.etag);
      expect(updated.data.notes).toBe("two");
      const cleared = await service["people:update"]("zed", { notes: undefined }, updated.etag);
      expect("notes" in cleared.data).toBe(false);
      const blank = await service["people:update"]("zed", { notes: "  \n" }, cleared.etag);
      expect("notes" in blank.data).toBe(false);
    });
  });

  test("get_person, update_person and append_person_notes are registered with REST routes", () => {
    const byName = new Map(AI_OPS.map((o) => [o.name, o]));
    expect(byName.get("get_person")?.access).toBe("read");
    expect(byName.get("get_person")?.rest).toEqual({ method: "GET", path: "/v1/people/:slug" });
    expect(byName.get("update_person")?.access).toBe("write");
    expect(byName.get("update_person")?.rest).toEqual({ method: "PATCH", path: "/v1/people/:slug" });
    expect(byName.get("append_person_notes")?.access).toBe("write");
    expect(byName.get("append_person_notes")?.rest).toEqual({
      method: "POST",
      path: "/v1/people/:slug/notes/append",
    });
    const props = (byName.get("create_person")?.inputSchema as { properties: Record<string, unknown> }).properties;
    expect("notes" in props).toBe(true);
  });

  test("ops read, update, append and clear notes", async () => {
    await withCtx(async (ctx) => {
      await executeAiOp(ctx, "create_person", { slug: "zed", name: "Zed", notes: "first" }, "read_write");
      const got = (await executeAiOp(ctx, "get_person", { slug: "zed" }, "read_only")) as { data: { notes?: string } };
      expect(got.data.notes).toBe("first");

      const appended = (await executeAiOp(ctx, "append_person_notes", { slug: "zed", markdown: "second" }, "read_write")) as {
        data: { notes?: string };
      };
      expect(appended.data.notes).toBe("first\n\nsecond\n");

      const replaced = (await executeAiOp(ctx, "update_person", { slug: "zed", notes: "only", role: "QA" }, "read_write")) as {
        data: { notes?: string; role?: string };
      };
      expect(replaced.data.notes).toBe("only");
      expect(replaced.data.role).toBe("QA");

      const cleared = (await executeAiOp(ctx, "update_person", { slug: "zed", notes: null }, "read_write")) as {
        data: Record<string, unknown>;
      };
      expect("notes" in cleared.data).toBe(false);
      expect(cleared.data.role).toBe("QA");
    });
  });

  test("read-only mode blocks person writes and unknown people are not_found", async () => {
    await withCtx(async (ctx) => {
      await expectCode(executeAiOp(ctx, "update_person", { slug: "sam", notes: "x" }, "read_only"), "readonly");
      await expectCode(executeAiOp(ctx, "get_person", { slug: "nobody" }, "read_only"), "not_found");
    });
  });

  test("update_person rejects a non-string notes value", async () => {
    await withCtx(async (ctx) => {
      await expectCode(executeAiOp(ctx, "update_person", { slug: "sam", notes: 3 }, "read_write"), "invalid");
    });
  });
});
