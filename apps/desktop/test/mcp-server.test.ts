import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataStore, createCoreService } from "@intheloop/core";
import { LocalApiServer } from "../src/main/api-server.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

describe("MCP Streamable HTTP (/mcp)", () => {
  const cleanups: (() => Promise<void> | void)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startMcpServer(mode: "read_only" | "read_write" = "read_write") {
    const root = mkdtempSync(join(tmpdir(), "itl-mcp-"));
    cpSync(EXAMPLE, root, { recursive: true });
    const store = await DataStore.open(root);
    const fixedNow = () => new Date("2026-11-25T10:00:00Z");
    const service = createCoreService({
      getStore: () => store,
      clock: fixedNow,
    });
    const token = "mcp-test-token-123456";
    const server = new LocalApiServer({
      getService: () => service,
      getStore: () => store,
      clock: fixedNow,
    });
    await server.configure({ enabled: true, mode, port: 0, token });
    const status = server.getStatus();
    cleanups.push(async () => {
      await server.stop();
      rmSync(root, { recursive: true, force: true });
    });
    const url = `http://127.0.0.1:${status.port}/mcp`;

    async function rpc(method: string, params?: unknown, id: number | null = 1) {
      const payload =
        id === null
          ? { jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) }
          : { jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) };
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      return res;
    }

    return { rpc, store };
  }

  test("handles initialize, notifications/initialized, and ping", async () => {
    const { rpc } = await startMcpServer("read_only");

    const initRes = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {} });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      result: { serverInfo: { name: string }; capabilities: Record<string, unknown> };
    };
    expect(initJson.result.serverInfo.name).toBe("InTheLoop");
    expect(initJson.result.capabilities.tools).toBeDefined();
    expect(initJson.result.capabilities.resources).toBeDefined();
    expect(initJson.result.capabilities.prompts).toBeDefined();

    const notifRes = await rpc("notifications/initialized", undefined, null);
    expect(notifRes.status).toBe(202);

    const pingRes = await rpc("ping");
    expect(pingRes.status).toBe(200);
    expect(((await pingRes.json()) as { result: unknown }).result).toEqual({});
  });

  test("tools/list respects read_only vs read_write and tools/call executes and guards writes", async () => {
    const ro = await startMcpServer("read_only");
    const roToolsRes = await ro.rpc("tools/list");
    const roTools = (
      (await roToolsRes.json()) as { result: { tools: { name: string }[] } }
    ).result.tools;
    expect(roTools.some((t) => t.name === "get_context")).toBe(true);
    expect(roTools.some((t) => t.name === "create_task")).toBe(false);

    const deniedCall = await ro.rpc("tools/call", {
      name: "create_task",
      arguments: { title: "Should be blocked" },
    });
    const deniedJson = (await deniedCall.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(deniedJson.result.isError).toBe(true);

    const rw = await startMcpServer("read_write");
    const rwToolsRes = await rw.rpc("tools/list");
    const rwTools = (
      (await rwToolsRes.json()) as { result: { tools: { name: string }[] } }
    ).result.tools;
    expect(rwTools.some((t) => t.name === "create_task")).toBe(true);

    const createCall = await rw.rpc("tools/call", {
      name: "create_task",
      arguments: { title: "Created via MCP", project: "website", priority: "high", risk: true },
    });
    const createJson = (await createCall.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(createJson.result.isError).toBe(false);
    const createdTask = JSON.parse(createJson.result.content[0].text) as {
      data: { id: string; title: string };
    };
    expect(createdTask.data.title).toBe("Created via MCP");

    const ambigCall = await rw.rpc("tools/call", {
      name: "quick_add_task",
      arguments: { text: "Call @anna" },
    });
    const ambigJson = (await ambigCall.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(ambigJson.result.isError).toBe(false);
    expect(JSON.parse(ambigJson.result.content[0].text).needsClarification).toBe(true);
  });

  test("serves resources/list, resources/read, prompts/list, and prompts/get", async () => {
    const { rpc } = await startMcpServer("read_only");

    const listRes = await rpc("resources/list");
    const resources = (
      (await listRes.json()) as { result: { resources: { uri: string }[] } }
    ).result.resources;
    expect(resources.some((r) => r.uri === "intheloop://context")).toBe(true);
    expect(resources.some((r) => r.uri === "intheloop://attention")).toBe(true);

    const readRes = await rpc("resources/read", { uri: "intheloop://attention" });
    const readJson = (await readRes.json()) as {
      result: { contents: { uri: string; text: string }[] };
    };
    expect(readJson.result.contents[0].uri).toBe("intheloop://attention");
    const parsedAttention = JSON.parse(readJson.result.contents[0].text) as { today: string };
    expect(parsedAttention.today).toBe("2026-11-25");

    const promptsRes = await rpc("prompts/list");
    const prompts = (
      (await promptsRes.json()) as { result: { prompts: { name: string }[] } }
    ).result.prompts;
    expect(prompts.some((p) => p.name === "what-needs-attention")).toBe(true);
    expect(prompts.some((p) => p.name === "person-urgent-tasks")).toBe(true);

    const promptGetRes = await rpc("prompts/get", {
      name: "person-urgent-tasks",
      arguments: { person: "Anna" },
    });
    const promptGetJson = (await promptGetRes.json()) as {
      result: { messages: { role: string; content: { text: string } }[] };
    };
    expect(promptGetJson.result.messages[0].content.text).toContain("Anna");
  });
});
