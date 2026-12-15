import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  InTheLoopError,
  executeAiOp,
  type AiOpsContext,
  type ApiAccessMode,
  type CoreServiceHandlers,
  type DataStore,
} from "@intheloop/core";
import { handleMcpRequest } from "./mcp-handler.ts";

const MAX_BODY_BYTES = 256 * 1024;
const BIND_HOST = "127.0.0.1";

export interface ApiServerConfig {
  enabled: boolean;
  mode: "read_only" | "read_write";
  port: number;
  token: string;
}

export interface ApiServerStatus {
  enabled: boolean;
  mode: ApiAccessMode;
  port: number;
  running: boolean;
  bindAddress: string;
  error?: string;
}

export interface ApiServerDeps {
  getService: () => CoreServiceHandlers;
  getStore: () => DataStore | undefined;
  clock?: () => Date;
  onTaskCreated?: (info: { count: number; source: "rest" | "mcp" }) => void;
  onMcpRequest?: (
    body: unknown,
    ctx: AiOpsContext,
    mode: ApiAccessMode,
  ) => Promise<{ status: number; body?: unknown }>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function mapErrorStatus(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof InTheLoopError) {
    const statusMap: Record<InTheLoopError["code"], number> = {
      invalid: 400,
      unparseable: 400,
      readonly: 403,
      not_found: 404,
      conflict: 409,
      blocked: 423,
      io: 500,
    };
    return {
      status: statusMap[err.code] ?? 500,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.current !== undefined ? { current: err.current } : {}),
        },
      },
    };
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return {
    status: 500,
    body: {
      error: {
        code: "io",
        message,
      },
    },
  };
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseBooleanParam(val: string | null): boolean | undefined {
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return undefined;
}

function parseIfMatch(req: IncomingMessage): string | undefined {
  const raw = req.headers["if-match"];
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.replace(/^W\//, "").replace(/^"(.*)"$/, "$1");
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text.length === 0) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InTheLoopError("invalid", "Request body is not valid JSON");
  }
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("Request body exceeds 256 KB limit");
  }
}

export class LocalApiServer {
  private server: Server | null = null;
  private config: ApiServerConfig = {
    enabled: false,
    mode: "read_only",
    port: 47831,
    token: "",
  };
  private actualPort = 47831;
  private lastError: string | undefined;

  constructor(private readonly deps: ApiServerDeps) {}

  getStatus(): ApiServerStatus {
    return {
      enabled: this.config.enabled,
      mode: this.config.enabled ? this.config.mode : "off",
      port: this.server ? this.actualPort : this.config.port,
      running: this.server !== null,
      bindAddress: BIND_HOST,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  async configure(next: ApiServerConfig): Promise<ApiServerStatus> {
    const needsRestart =
      this.server !== null &&
      (!next.enabled || next.port !== this.config.port);

    this.config = { ...next };

    if (!next.enabled) {
      await this.stop();
      this.lastError = undefined;
      return this.getStatus();
    }

    if (needsRestart) {
      await this.stop();
    }

    if (!this.server) {
      await this.start();
    }
    return this.getStatus();
  }

  private async start(): Promise<void> {
    this.lastError = undefined;
    const srv = createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve) => {
      const onError = (err: Error) => {
        this.lastError = err.message;
        this.server = null;
        resolve();
      };
      srv.once("error", onError);
      srv.listen(this.config.port, BIND_HOST, () => {
        srv.off("error", onError);
        const addr = srv.address() as AddressInfo | null;
        this.actualPort = addr?.port ?? this.config.port;
        this.server = srv;
        srv.on("error", (err) => {
          this.lastError = err.message;
        });
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const srv = this.server;
    if (!srv) return;
    this.server = null;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private isAuthorized(req: IncomingMessage): boolean {
    if (!this.config.token) return false;
    const header = req.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
    const token = header.slice("Bearer ".length).trim();
    return constantTimeTokenMatch(token, this.config.token);
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.isAuthorized(req)) {
      res.setHeader("WWW-Authenticate", "Bearer");
      sendJson(res, 401, { error: { code: "unauthorized", message: "Missing or invalid Bearer token" } });
      return;
    }

    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", `http://${BIND_HOST}`);
    const pathname = url.pathname;
    const mode: ApiAccessMode = this.config.enabled ? this.config.mode : "off";

    const ctx: AiOpsContext = {
      service: this.deps.getService(),
      getStore: this.deps.getStore,
      clock: this.deps.clock ?? (() => new Date()),
    };

    try {
      if (pathname === "/mcp") {
        if (method !== "POST") {
          sendJson(res, 405, { error: { code: "invalid", message: "Use POST for /mcp" } });
          return;
        }
        const body = await readJsonBody(req);
        const mcpRes = this.deps.onMcpRequest
          ? await this.deps.onMcpRequest(body, ctx, mode)
          : await handleMcpRequest(body, ctx, mode, {
              onTaskCreated: this.deps.onTaskCreated,
            });
        if (mcpRes.status === 202 || mcpRes.body === undefined) {
          res.writeHead(mcpRes.status);
          res.end();
        } else {
          sendJson(res, mcpRes.status, mcpRes.body);
        }
        return;
      }

      if (method === "GET" && pathname === "/v1/health") {
        sendJson(res, 200, { ok: true, app: "InTheLoop", mode });
        return;
      }

      if (method === "GET" && pathname === "/v1/context") {
        const result = await executeAiOp(ctx, "get_context", {}, mode);
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/v1/views/attention") {
        const daysParam = url.searchParams.get("daysAhead");
        const daysAhead = daysParam !== null ? Number(daysParam) : undefined;
        const result = await executeAiOp(
          ctx,
          "get_attention_summary",
          daysAhead !== undefined && Number.isFinite(daysAhead) ? { daysAhead } : {},
          mode,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/v1/views/my-day") {
        const risksOnly = parseBooleanParam(url.searchParams.get("risksOnly"));
        const person = url.searchParams.get("person") ?? undefined;
        const search = url.searchParams.get("search") ?? undefined;
        const result = await executeAiOp(
          ctx,
          "get_my_day",
          {
            ...(risksOnly !== undefined ? { risksOnly } : {}),
            ...(person !== undefined ? { person } : {}),
            ...(search !== undefined ? { search } : {}),
          },
          mode,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/v1/tasks") {
        const filter: Record<string, unknown> = {};
        for (const key of [
          "status",
          "project",
          "initiative",
          "person",
          "waitingOn",
          "priority",
          "dueAfter",
          "dueBefore",
          "externalKey",
          "externalProvider",
          "search",
        ]) {
          const val = url.searchParams.get(key);
          if (val !== null && val.length > 0) filter[key] = val;
        }
        for (const key of ["triage", "risk", "blocked", "overdue", "includeDone", "includeArchived"]) {
          const val = parseBooleanParam(url.searchParams.get(key));
          if (val !== undefined) filter[key] = val;
        }
        const result = await executeAiOp(ctx, "list_tasks", filter, mode);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/v1/tasks") {
        const body = await readJsonBody(req);
        const result = await executeAiOp(ctx, "create_task", body, mode);
        this.deps.onTaskCreated?.({ count: 1, source: "rest" });
        sendJson(res, 201, result);
        return;
      }

      if (method === "POST" && pathname === "/v1/tasks/batch") {
        const body = await readJsonBody(req);
        const result = (await executeAiOp(ctx, "create_tasks", body, mode)) as {
          created?: unknown[];
        };
        if (Array.isArray(result.created) && result.created.length > 0) {
          this.deps.onTaskCreated?.({ count: result.created.length, source: "rest" });
        }
        sendJson(res, 201, result);
        return;
      }

      if (method === "POST" && pathname === "/v1/quick-add/parse") {
        const body = await readJsonBody(req);
        const result = await executeAiOp(ctx, "quick_add_parse", body, mode);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/v1/quick-add") {
        const body = await readJsonBody(req);
        const result = (await executeAiOp(ctx, "quick_add_task", body, mode)) as {
          created?: boolean;
        };
        if (result.created) {
          this.deps.onTaskCreated?.({ count: 1, source: "rest" });
        }
        sendJson(res, result.created ? 201 : 200, result);
        return;
      }

      const taskMatch = /^\/v1\/tasks\/([^/]+)$/.exec(pathname);
      if (taskMatch) {
        const id = decodeURIComponent(taskMatch[1]);
        if (method === "GET") {
          const includeNote = parseBooleanParam(url.searchParams.get("includeNote"));
          const result = await executeAiOp(
            ctx,
            "get_task",
            { id, ...(includeNote !== undefined ? { includeNote } : {}) },
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
        if (method === "PATCH") {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const ifMatch = parseIfMatch(req);
          const result = await executeAiOp(
            ctx,
            "update_task",
            { ...body, id, ...(ifMatch !== undefined ? { etag: ifMatch } : {}) },
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
      }

      const taskActionMatch = /^\/v1\/tasks\/([^/]+)\/(complete|reopen|quick-move|note)$/.exec(
        pathname,
      );
      if (taskActionMatch) {
        const id = decodeURIComponent(taskActionMatch[1]);
        const action = taskActionMatch[2];
        if (action === "complete" && method === "POST") {
          const result = await executeAiOp(ctx, "complete_task", { id }, mode);
          sendJson(res, 200, result);
          return;
        }
        if (action === "reopen" && method === "POST") {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const result = await executeAiOp(ctx, "reopen_task", { ...body, id }, mode);
          sendJson(res, 200, result);
          return;
        }
        if (action === "quick-move" && method === "POST") {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const result = await executeAiOp(ctx, "quick_move_task", { ...body, id }, mode);
          sendJson(res, 200, result);
          return;
        }
        if (action === "note" && method === "GET") {
          const result = await executeAiOp(ctx, "get_task_note", { id }, mode);
          sendJson(res, 200, result);
          return;
        }
        if (action === "note" && method === "PUT") {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const ifMatch = parseIfMatch(req);
          const result = await executeAiOp(
            ctx,
            "save_task_note",
            { ...body, id, ...(ifMatch !== undefined ? { etag: ifMatch } : {}) },
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
      }

      const noteAppendMatch = /^\/v1\/tasks\/([^/]+)\/note\/append$/.exec(pathname);
      if (noteAppendMatch && method === "POST") {
        const id = decodeURIComponent(noteAppendMatch[1]);
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const result = await executeAiOp(ctx, "append_task_note", { ...body, id }, mode);
        sendJson(res, 200, result);
        return;
      }

      const initSummaryMatch = /^\/v1\/initiatives\/([^/]+)\/summary$/.exec(pathname);
      if (initSummaryMatch && method === "GET") {
        const slug = decodeURIComponent(initSummaryMatch[1]);
        const result = await executeAiOp(ctx, "get_initiative_summary", { slug }, mode);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/v1/people") {
        if (method === "GET") {
          const includeArchived = parseBooleanParam(url.searchParams.get("includeArchived"));
          const result = await executeAiOp(
            ctx,
            "list_people",
            includeArchived !== undefined ? { includeArchived } : {},
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const result = await executeAiOp(ctx, "create_person", body, mode);
          sendJson(res, 201, result);
          return;
        }
      }

      const personNotesAppendMatch = /^\/v1\/people\/([^/]+)\/notes\/append$/.exec(pathname);
      if (personNotesAppendMatch && method === "POST") {
        const slug = decodeURIComponent(personNotesAppendMatch[1]);
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const result = await executeAiOp(ctx, "append_person_notes", { ...body, slug }, mode);
        sendJson(res, 200, result);
        return;
      }

      const personMatch = /^\/v1\/people\/([^/]+)$/.exec(pathname);
      if (personMatch) {
        const slug = decodeURIComponent(personMatch[1]);
        if (method === "GET") {
          const result = await executeAiOp(ctx, "get_person", { slug }, mode);
          sendJson(res, 200, result);
          return;
        }
        if (method === "PATCH") {
          const body = (await readJsonBody(req)) as Record<string, unknown>;
          const ifMatch = parseIfMatch(req);
          const result = await executeAiOp(
            ctx,
            "update_person",
            { ...body, slug, ...(ifMatch !== undefined ? { etag: ifMatch } : {}) },
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
      }

      if (pathname === "/v1/projects") {
        if (method === "GET") {
          const includeArchived = parseBooleanParam(url.searchParams.get("includeArchived"));
          const result = await executeAiOp(
            ctx,
            "list_projects",
            includeArchived !== undefined ? { includeArchived } : {},
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const result = await executeAiOp(ctx, "create_project", body, mode);
          sendJson(res, 201, result);
          return;
        }
      }

      if (pathname === "/v1/initiatives") {
        if (method === "GET") {
          const includeArchived = parseBooleanParam(url.searchParams.get("includeArchived"));
          const result = await executeAiOp(
            ctx,
            "list_initiatives",
            includeArchived !== undefined ? { includeArchived } : {},
            mode,
          );
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const result = await executeAiOp(ctx, "create_initiative", body, mode);
          sendJson(res, 201, result);
          return;
        }
      }

      sendJson(res, 404, {
        error: { code: "not_found", message: `Route not found: ${method} ${pathname}` },
      });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { error: { code: "invalid", message: err.message } });
        return;
      }
      const mapped = mapErrorStatus(err);
      sendJson(res, mapped.status, mapped.body);
    }
  }
}
