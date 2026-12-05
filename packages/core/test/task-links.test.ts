import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  DataStore,
  createCoreService,
  executeAiOp,
  generateApiSkillMarkdown,
  isValidHttpsUrl,
  validateChannelArgs,
  validateObject,
} from "../src/index.ts";

const DATA_EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

function makeBaseTask(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "t-abc123",
    title: "Test task",
    status: "todo",
    priority: "normal",
    risk: false,
    rank: "n",
    people: [],
    subtasks: [],
    project: "website",
    createdAt: "2026-11-24T17:01:00Z",
    ...extra,
  };
}

describe("external ticket & reference links validation", () => {
  test("isValidHttpsUrl accepts https: URLs and rejects http:, javascript:, and whitespace", () => {
    expect(isValidHttpsUrl("https://example.atlassian.net/browse/WEB-142")).toBe(true);
    expect(isValidHttpsUrl("https://github.com/org/repo/issues/42")).toBe(true);
    expect(isValidHttpsUrl("http://example.com")).toBe(false);
    expect(isValidHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpsUrl("https://example.com/with space")).toBe(false);
    expect(isValidHttpsUrl("")).toBe(false);
  });

  test("validateObject accepts valid external and links on a task", () => {
    const task = makeBaseTask({
      external: {
        provider: "jira",
        key: "WEB-142",
        url: "https://example.atlassian.net/browse/WEB-142",
      },
      links: [
        { url: "https://example.atlassian.net/wiki/spaces/ENG/pages/1042", label: "Spec" },
        { url: "https://github.com/org/repo/pull/99" },
      ],
    });
    const problems = validateObject("task", task, "tasks/t-abc123.json", "t-abc123.json");
    expect(problems).toEqual([]);
  });

  test("validateObject rejects invalid external provider, missing key, or non-https URL", () => {
    const badProvider = validateObject(
      "task",
      makeBaseTask({
        external: {
          provider: "JIRA_BAD",
          key: "WEB-142",
          url: "https://example.atlassian.net/browse/WEB-142",
        },
      }),
      "tasks/t-abc123.json",
      "t-abc123.json",
    );
    expect(badProvider.some((p) => p.rule === "external")).toBe(true);

    const badUrl = validateObject(
      "task",
      makeBaseTask({
        external: {
          provider: "jira",
          key: "WEB-142",
          url: "http://example.atlassian.net/browse/WEB-142",
        },
      }),
      "tasks/t-abc123.json",
      "t-abc123.json",
    );
    expect(badUrl.some((p) => p.rule === "external")).toBe(true);
  });

  test("validateObject rejects invalid links, duplicate URLs, and null labels", () => {
    const dupLinks = validateObject(
      "task",
      makeBaseTask({
        links: [
          { url: "https://example.com/doc", label: "Doc" },
          { url: "https://example.com/doc", label: "Doc again" },
        ],
      }),
      "tasks/t-abc123.json",
      "t-abc123.json",
    );
    expect(dupLinks.some((p) => p.rule === "duplicate")).toBe(true);

    const badLink = validateObject(
      "task",
      makeBaseTask({
        links: [{ url: "javascript:alert(1)" }],
      }),
      "tasks/t-abc123.json",
      "t-abc123.json",
    );
    expect(badLink.some((p) => p.rule === "links")).toBe(true);

    const nullLabel = validateObject(
      "task",
      makeBaseTask({
        links: [{ url: "https://example.com/doc", label: null }],
      }),
      "tasks/t-abc123.json",
      "t-abc123.json",
    );
    expect(nullLabel.some((p) => p.rule === "no-null" || p.rule === "links")).toBe(true);
  });

  test("validateChannelArgs accepts external, links, and externalKey/externalProvider filters", () => {
    expect(() =>
      validateChannelArgs("tasks:list", [{ externalProvider: "jira", externalKey: "WEB-142" }]),
    ).not.toThrow();
    expect(() =>
      validateChannelArgs("tasks:create", [
        {
          title: "Linked task",
          external: {
            provider: "jira",
            key: "WEB-200",
            url: "https://example.atlassian.net/browse/WEB-200",
          },
          links: [{ url: "https://example.com/spec", label: "Spec" }],
        },
      ]),
    ).not.toThrow();
    expect(() =>
      validateChannelArgs("tasks:update", ["t-abc123", { external: null, links: [] }, "etag-1"]),
    ).not.toThrow();
  });
});

describe("core service and AI ops support for external tickets and links", () => {
  test("creates, filters by externalKey/externalProvider, updates, and clears external & links", async () => {
    const tmpBase = join(import.meta.dir, "..", ".tmp-test-");
    const root = mkdtempSync(tmpBase);
    try {
      cpSync(DATA_EXAMPLE, root, { recursive: true });
      const store = await DataStore.open(root);
      const clock = () => new Date("2026-11-25T10:00:00Z");
      const service = createCoreService({ getStore: () => store, clock });
      const aiCtx = { service, getStore: () => store, clock };

      // 1. Seed dataset task t-k3j9x2 is discoverable via externalKey (case-insensitive)
      const seedMatches = (await executeAiOp(
        aiCtx,
        "list_tasks",
        { externalProvider: "jira", externalKey: "web-142" },
        "read_only",
      )) as Array<{ data: { id: string; external?: { key: string } } }>;
      expect(seedMatches.map((m) => m.data.id)).toEqual(["t-k3j9x2"]);

      // 2. Create a new task with both external and links via AI op (MCP / REST shared handler)
      const created = (await executeAiOp(
        aiCtx,
        "create_task",
        {
          title: "Implement payment retry",
          project: "website",
          external: {
            provider: "jira",
            key: "PAY-77",
            url: "https://example.atlassian.net/browse/PAY-77",
          },
          links: [
            { url: "https://example.com/rfc", label: "Retry RFC" },
            { url: "https://github.com/org/repo/pull/512" },
          ],
        },
        "read_write",
      )) as { data: { id: string; external?: { key: string; provider: string }; links?: Array<{ url: string; label?: string }> }; etag: string };

      expect(created.data.external).toEqual({
        provider: "jira",
        key: "PAY-77",
        url: "https://example.atlassian.net/browse/PAY-77",
      });
      expect(created.data.links).toEqual([
        { url: "https://example.com/rfc", label: "Retry RFC" },
        { url: "https://github.com/org/repo/pull/512" },
      ]);

      // 3. Filter finds the newly created task
      const payMatches = (await executeAiOp(
        aiCtx,
        "list_tasks",
        { externalKey: "PAY-77" },
        "read_only",
      )) as Array<{ data: { id: string } }>;
      expect(payMatches.map((m) => m.data.id)).toEqual([created.data.id]);

      // 4. Clear external with null and links with [] via update_task
      const cleared = (await executeAiOp(
        aiCtx,
        "update_task",
        {
          id: created.data.id,
          external: null,
          links: [],
        },
        "read_write",
      )) as { data: { external?: unknown; links?: unknown } };

      expect(cleared.data.external).toBeUndefined();
      expect(cleared.data.links).toBeUndefined();

      // 5. Batch create also supports external and links
      const batch = (await executeAiOp(
        aiCtx,
        "create_tasks",
        {
          tasks: [
            {
              title: "Batch ticket",
              project: "website",
              external: {
                provider: "linear",
                key: "ENG-9",
                url: "https://linear.app/acme/issue/ENG-9/batch-ticket",
              },
              links: [{ url: "https://example.com/brief", label: "Brief" }],
            },
          ],
        },
        "read_write",
      )) as { created: Array<{ data: { external?: { key: string }; links?: unknown[] } }> };
      expect(batch.created[0].data.external?.key).toBe("ENG-9");
      expect(batch.created[0].data.links?.length).toBe(1);

      // 6. Generated REST skill documents externalKey and external/links fields
      const skill = generateApiSkillMarkdown({ port: 47831, mode: "read_write" });
      expect(skill).toContain("externalKey");
      expect(skill).toContain("externalProvider");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
