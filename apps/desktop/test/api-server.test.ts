import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataStore, createCoreService } from "@intheloop/core";
import { LocalApiServer } from "../src/main/api-server.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

describe("LocalApiServer REST API", () => {
  const cleanups: (() => Promise<void> | void)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startTestServer(mode: "read_only" | "read_write" = "read_write") {
    const root = mkdtempSync(join(tmpdir(), "itl-rest-"));
    cpSync(EXAMPLE, root, { recursive: true });
    const store = await DataStore.open(root);
    const fixedNow = () => new Date("2026-11-25T10:00:00Z");
    const service = createCoreService({
      getStore: () => store,
      clock: fixedNow,
    });
    const token = "test-secret-token-123456";
    const taskCreatedEvents: { count: number; source: "rest" | "mcp" }[] = [];
    const server = new LocalApiServer({
      getService: () => service,
      getStore: () => store,
      clock: fixedNow,
      onTaskCreated: (info) => taskCreatedEvents.push(info),
    });
    await server.configure({
      enabled: true,
      mode,
      port: 0,
      token,
    });
    const status = server.getStatus();
    expect(status.running).toBe(true);
    expect(status.bindAddress).toBe("127.0.0.1");
    cleanups.push(async () => {
      await server.stop();
      rmSync(root, { recursive: true, force: true });
    });
    const baseUrl = `http://127.0.0.1:${status.port}`;
    return { server, baseUrl, token, store, taskCreatedEvents };
  }

  test("rejects missing or invalid bearer token with 401", async () => {
    const { baseUrl } = await startTestServer("read_only");
    const res1 = await fetch(`${baseUrl}/v1/context`);
    expect(res1.status).toBe(401);

    const res2 = await fetch(`${baseUrl}/v1/context`, {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(res2.status).toBe(401);
  });

  test("enforces read_only mode (allows GET, blocks POST/PATCH/PUT with 403)", async () => {
    const { baseUrl, token } = await startTestServer("read_only");
    const headers = { Authorization: `Bearer ${token}` };

    const healthRes = await fetch(`${baseUrl}/v1/health`, { headers });
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; app: string; mode: string };
    expect(health).toEqual({ ok: true, app: "InTheLoop", mode: "read_only" });

    const ctxRes = await fetch(`${baseUrl}/v1/context`, { headers });
    expect(ctxRes.status).toBe(200);

    const createRes = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Should fail" }),
    });
    expect(createRes.status).toBe(403);
  });

  test("supports all 4 target AI scenarios end-to-end", async () => {
    const { baseUrl, token, taskCreatedEvents } = await startTestServer("read_write");
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. Orient & Attention
    const ctx = (await (await fetch(`${baseUrl}/v1/context`, { headers })).json()) as {
      today: string;
      people: { slug: string }[];
    };
    expect(ctx.today).toBe("2026-11-25");
    expect(ctx.people.length).toBeGreaterThan(0);

    const attention = (await (
      await fetch(`${baseUrl}/v1/views/attention?daysAhead=3`, { headers })
    ).json()) as { counts: { overdue: number; risks: number } };
    expect(typeof attention.counts.overdue).toBe("number");

    // 2. Query urgent tasks for a person
    const filtered = (await (
      await fetch(`${baseUrl}/v1/tasks?person=sam&priority=high`, { headers })
    ).json()) as { data: { id: string; priority: string } }[];
    expect(filtered.every((t) => t.data.priority === "high")).toBe(true);

    // 3. Add tickets (structured, batch, quick-add)
    const createdRes = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "REST API created ticket",
        priority: "high",
        risk: true,
        project: "website",
        note: "Initial context",
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { data: { id: string }; etag: string };
    expect(created.data.id).toMatch(/^t-/);

    const quickAmbiguous = await fetch(`${baseUrl}/v1/quick-add`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "Ping @anna tomorrow" }),
    });
    expect(quickAmbiguous.status).toBe(200);
    expect(((await quickAmbiguous.json()) as { needsClarification: boolean }).needsClarification).toBe(
      true,
    );

    const batchRes = await fetch(`${baseUrl}/v1/tasks/batch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        tasks: [{ title: "Batch 1", project: "website" }, { title: "Batch 2", project: "website" }],
      }),
    });
    expect(batchRes.status).toBe(201);

    // 4. Update task, append note, complete & reopen
    const stalePatch = await fetch(`${baseUrl}/v1/tasks/${created.data.id}`, {
      method: "PATCH",
      headers: { ...headers, "If-Match": '"stale-etag"' },
      body: JSON.stringify({ status: "in_progress" }),
    });
    expect(stalePatch.status).toBe(409);

    const patchRes = await fetch(`${baseUrl}/v1/tasks/${created.data.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "in_progress", due: "2026-11-26" }),
    });
    expect(patchRes.status).toBe(200);

    const appendRes = await fetch(`${baseUrl}/v1/tasks/${created.data.id}/note/append`, {
      method: "POST",
      headers,
      body: JSON.stringify({ markdown: "Appended via REST." }),
    });
    expect(appendRes.status).toBe(200);
    const noteDoc = (await appendRes.json()) as { text: string };
    expect(noteDoc.text).toContain("Initial context");
    expect(noteDoc.text).toContain("Appended via REST.");

    const completeRes = await fetch(`${baseUrl}/v1/tasks/${created.data.id}/complete`, {
      method: "POST",
      headers,
    });
    expect(completeRes.status).toBe(200);
    expect(((await completeRes.json()) as { data: { status: string } }).data.status).toBe("done");

    // Verify onTaskCreated fired for POST /v1/tasks (1) and POST /v1/tasks/batch (2),
    // and NOT for ambiguous quick-add.
    expect(taskCreatedEvents).toEqual([
      { count: 1, source: "rest" },
      { count: 2, source: "rest" },
    ]);
  });

  test("returns 400 on invalid input and 404 on unknown task or route", async () => {
    const { baseUrl, token } = await startTestServer("read_write");
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const badJson = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST",
      headers,
      body: "{not json",
    });
    expect(badJson.status).toBe(400);

    const notFound = await fetch(`${baseUrl}/v1/tasks/t-zzzzzz`, { headers });
    expect(notFound.status).toBe(404);

    const unknownRoute = await fetch(`${baseUrl}/v1/does-not-exist`, { headers });
    expect(unknownRoute.status).toBe(404);
  });
});
