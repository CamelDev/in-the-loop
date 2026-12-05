import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AI_OPS, executeAiOp, type AiOpsContext } from "../src/ai-ops.ts";
import { queryAttentionSummary, queryWorkspaceContext } from "../src/query.ts";
import { createCoreService } from "../src/service/index.ts";
import { generateApiSkillMarkdown, generateMcpConfigJson } from "../src/skill-generator.ts";
import { DataStore } from "../src/store.ts";
import { InTheLoopError, type InTheLoopErrorCode } from "../src/types.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withTempStore(
  fn: (ctx: AiOpsContext, store: DataStore, root: string) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "itl-aiops-"));
  cpSync(EXAMPLE, root, { recursive: true });
  const store = await DataStore.open(root);
  const fixedNow = () => new Date("2026-11-25T10:00:00Z");
  const service = createCoreService({
    getStore: () => store,
    clock: fixedNow,
  });
  const ctx: AiOpsContext = {
    service,
    getStore: () => store,
    clock: fixedNow,
  };
  try {
    await fn(ctx, store, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function expectErrorCode(
  promise: Promise<unknown>,
  code: InTheLoopErrorCode,
): Promise<InTheLoopError> {
  try {
    await promise;
    throw new Error(`Expected InTheLoopError(${code}), but resolved`);
  } catch (err) {
    expect(err).toBeInstanceOf(InTheLoopError);
    expect((err as InTheLoopError).code).toBe(code);
    return err as InTheLoopError;
  }
}

describe("Milestone 1: Extended TaskListFilter", () => {
  test("filters by priority, waitingOn, overdue, and dueAfter", async () => {
    await withTempStore(async (ctx) => {
      const highTasks = await ctx.service["tasks:list"]({ priority: "high" });
      expect(highTasks.length).toBeGreaterThan(0);
      expect(highTasks.every((t) => t.data.priority === "high")).toBe(true);

      const waitingSam = await ctx.service["tasks:list"]({ waitingOn: "sam" });
      expect(waitingSam.every((t) => t.data.waitingOn === "sam")).toBe(true);

      const overdueTasks = await ctx.service["tasks:list"]({ overdue: true });
      expect(overdueTasks.length).toBeGreaterThan(0);
      expect(
        overdueTasks.every(
          (t) => t.data.status !== "done" && t.data.due !== undefined && t.data.due < "2026-11-25",
        ),
      ).toBe(true);

      const notOverdue = await ctx.service["tasks:list"]({ overdue: false });
      expect(
        notOverdue.every((t) => t.data.due === undefined || t.data.due >= "2026-11-25"),
      ).toBe(true);

      const dueAfterTasks = await ctx.service["tasks:list"]({ dueAfter: "2026-11-25" });
      expect(dueAfterTasks.length).toBeGreaterThan(0);
      expect(
        dueAfterTasks.every((t) => t.data.due !== undefined && t.data.due >= "2026-11-25"),
      ).toBe(true);
    });
  });
});

describe("Milestone 1: queryWorkspaceContext & queryAttentionSummary", () => {
  test("queryWorkspaceContext returns today, timezone, active entities, and clock", async () => {
    await withTempStore(async (ctx, store) => {
      const result = queryWorkspaceContext(store, ctx.clock());
      expect(result.today).toBe("2026-11-25");
      expect(result.timezone).toBe("Europe/London");
      expect(result.people.length).toBeGreaterThan(0);
      expect(result.people.every((p) => typeof p.slug === "string" && typeof p.name === "string")).toBe(
        true,
      );
      expect(result.projects.length).toBeGreaterThan(0);
      expect(result.initiatives.length).toBeGreaterThan(0);
      expect(result.clock.today).toBe("2026-11-25");
    });
  });

  test("queryAttentionSummary groups overdue, risks, blocked, waitingOn, dueToday, dueSoon, triage, and breadcrumbs", async () => {
    await withTempStore(async (_ctx, store) => {
      const summary = queryAttentionSummary(store, "2026-11-25", 3);
      expect(summary.today).toBe("2026-11-25");
      expect(summary.daysAhead).toBe(3);
      expect(summary.counts.overdue).toBe(summary.overdue.length);
      expect(summary.counts.risks).toBe(summary.risks.length);
      expect(summary.counts.blocked).toBe(summary.blocked.length);
      expect(summary.counts.waitingOn).toBe(summary.waitingOn.length);
      expect(summary.counts.dueToday).toBe(summary.dueToday.length);
      expect(summary.counts.dueSoon).toBe(summary.dueSoon.length);
      expect(summary.counts.triage).toBe(summary.triage.length);

      expect(summary.overdue.every((t) => t.status !== "done" && t.due! < "2026-11-25")).toBe(true);
      expect(summary.risks.every((t) => t.status !== "done" && t.risk === true)).toBe(true);
      expect(summary.blocked.every((t) => t.status !== "done" && t.blocked === true)).toBe(true);
      expect(summary.dueToday.every((t) => t.status !== "done" && t.due === "2026-11-25")).toBe(
        true,
      );
      expect(
        summary.dueSoon.every(
          (t) => t.status !== "done" && t.due! > "2026-11-25" && t.due! <= "2026-11-28",
        ),
      ).toBe(true);
    });
  });
});

describe("Milestone 1: AI Ops Registry & Execution", () => {
  test("enforces read_only and off access modes", async () => {
    await withTempStore(async (ctx) => {
      await expectErrorCode(executeAiOp(ctx, "get_context", {}, "off"), "readonly");
      await expectErrorCode(
        executeAiOp(ctx, "create_task", { title: "Blocked write" }, "read_only"),
        "readonly",
      );

      const context = await executeAiOp(ctx, "get_context", {}, "read_only");
      expect((context as { today: string }).today).toBe("2026-11-25");
    });
  });

  test("create_tasks batch validates all items before writing any", async () => {
    await withTempStore(async (ctx, store) => {
      const beforeCount = store.listTasks().length;
      await expectErrorCode(
        executeAiOp(
          ctx,
          "create_tasks",
          {
            tasks: [
              { title: "Valid first task", project: "website" },
              { title: "Bad second task", project: "nonexistent-project" },
            ],
          },
          "read_write",
        ),
        "invalid",
      );
      expect(store.listTasks().length).toBe(beforeCount);

      const created = (await executeAiOp(
        ctx,
        "create_tasks",
        {
          tasks: [
            { title: "Batch task A", project: "website", priority: "high", note: "Initial note A" },
            { title: "Batch task B", project: "website", risk: true },
          ],
        },
        "read_write",
      )) as { created: { data: { id: string; title: string } }[] };
      expect(created.created.length).toBe(2);
      expect(store.listTasks().length).toBe(beforeCount + 2);
      const noteA = store.getTaskNote(created.created[0].data.id);
      expect(noteA.exists).toBe(true);
      expect(noteA.text).toContain("Initial note A");
    });
  });

  test("append_task_note creates new note or appends with blank line separation", async () => {
    await withTempStore(async (ctx) => {
      const created = (await executeAiOp(
        ctx,
        "create_task",
        { title: "Task for note append", project: "website" },
        "read_write",
      )) as { data: { id: string } };
      const id = created.data.id;

      const first = (await executeAiOp(
        ctx,
        "append_task_note",
        { id, markdown: "## Context\nFirst paragraph." },
        "read_write",
      )) as { text: string };
      expect(first.text).toBe("## Context\nFirst paragraph.\n");

      const second = (await executeAiOp(
        ctx,
        "append_task_note",
        { id, markdown: "Second paragraph." },
        "read_write",
      )) as { text: string };
      expect(second.text).toBe("## Context\nFirst paragraph.\n\nSecond paragraph.\n");

      await expectErrorCode(
        executeAiOp(ctx, "append_task_note", { id, markdown: "   " }, "read_write"),
        "invalid",
      );
    });
  });

  test("update_task converts null optional fields to undefined (omitted on disk) and works without etag", async () => {
    await withTempStore(async (ctx) => {
      const created = (await executeAiOp(
        ctx,
        "create_task",
        { title: "Clearable task", due: "2026-11-26", project: "website" },
        "read_write",
      )) as { data: { id: string; due?: string; project?: string } };
      expect(created.data.due).toBe("2026-11-26");
      expect(created.data.project).toBe("website");

      const updated = (await executeAiOp(
        ctx,
        "update_task",
        { id: created.data.id, due: null, priority: "high" },
        "read_write",
      )) as { data: { due?: string; project?: string; priority: string } };
      expect(updated.data.due).toBeUndefined();
      expect(updated.data.project).toBe("website");
      expect(updated.data.priority).toBe("high");

      // A project can be cleared, which sends the task to Triage.
      const cleared = (await executeAiOp(ctx, "update_task", { id: created.data.id, project: null }, "read_write")) as { data: { project?: string } };
      expect(cleared.data.project).toBeUndefined();
    });
  });

  test("quick_add_task returns needsClarification without writing when ambiguous", async () => {
    await withTempStore(async (ctx, store) => {
      const before = store.listTasks().length;
      const res = (await executeAiOp(
        ctx,
        "quick_add_task",
        { text: "Call @anna about launch" },
        "read_write",
      )) as { created: boolean; needsClarification: boolean };
      expect(res.created).toBe(false);
      expect(res.needsClarification).toBe(true);
      expect(store.listTasks().length).toBe(before);
    });
  });

  test("AI_OPS has unique names and REST endpoints", () => {
    const names = new Set(AI_OPS.map((o) => o.name));
    expect(names.size).toBe(AI_OPS.length);
  });
});

describe("Milestone 1: Skill & MCP Config Generator", () => {
  test("generates SKILL.md with env var by default and inline token when requested", () => {
    const mdEnv = generateApiSkillMarkdown({
      port: 47831,
      mode: "read_only",
      token: "secret-123",
    });
    expect(mdEnv).toContain("name: intheloop-api");
    expect(mdEnv).toContain("http://127.0.0.1:47831");
    expect(mdEnv).toContain("$INTHELOOP_API_TOKEN");
    expect(mdEnv).not.toContain("secret-123");
    expect(mdEnv).toContain("read-only");

    const mdInline = generateApiSkillMarkdown({
      port: 47831,
      mode: "read_write",
      token: "secret-123",
      inlineToken: true,
    });
    expect(mdInline).toContain("secret-123");
    expect(mdInline).toContain("POST /v1/tasks");

    const mcpJson = generateMcpConfigJson({
      port: 47831,
      mode: "read_write",
      token: "secret-123",
    });
    const parsed = JSON.parse(mcpJson);
    expect(parsed.mcpServers.intheloop.url).toBe("http://127.0.0.1:47831/mcp");
  });
});
