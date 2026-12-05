import {
  executeAiOp,
  listAiOpsForMode,
  type AiOpsContext,
  type ApiAccessMode,
} from "@intheloop/core";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

const MCP_RESOURCES = [
  {
    uri: "intheloop://context",
    name: "Workspace Context",
    description: "Today's date, timezone, active people, projects, initiatives, and current block.",
    mimeType: "application/json",
  },
  {
    uri: "intheloop://attention",
    name: "Attention Summary",
    description: "Overdue, risk, blocked, waiting-on, due today/soon, triage, and breadcrumbs.",
    mimeType: "application/json",
  },
  {
    uri: "intheloop://my-day",
    name: "My Day View",
    description: "Five-section My Day breakdown and open blockers.",
    mimeType: "application/json",
  },
];

const MCP_PROMPTS = [
  {
    name: "what-needs-attention",
    description: "Brief the user on overdue, risk-flagged, blocked, and waiting-on tasks.",
    arguments: [],
  },
  {
    name: "person-urgent-tasks",
    description: "Find urgent, risk, overdue, or waiting-on tasks for a specific person.",
    arguments: [
      { name: "person", description: "Person name or slug", required: true },
    ],
  },
  {
    name: "capture-tasks",
    description: "Extract action items from meeting notes or messages and create InTheLoop tasks.",
    arguments: [
      { name: "notes", description: "Raw notes or action items to capture", required: true },
    ],
  },
];

export interface McpHandlerOptions {
  onTaskCreated?: (info: { count: number; source: "mcp" }) => void;
}

export async function handleMcpRequest(
  body: unknown,
  ctx: AiOpsContext,
  mode: ApiAccessMode,
  options?: McpHandlerOptions,
): Promise<{ status: number; body?: unknown }> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { status: 400, body: rpcError(null, -32600, "Invalid JSON-RPC request") };
  }

  const req = body as JsonRpcRequest;
  const hasId = "id" in req && req.id !== undefined;
  const id = hasId ? (req.id ?? null) : null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { status: 400, body: rpcError(id, -32600, "Invalid JSON-RPC 2.0 payload") };
  }

  // JSON-RPC notifications have no id and receive 202 Accepted with no body.
  if (!hasId) {
    return { status: 202 };
  }

  const params =
    req.params && typeof req.params === "object" && !Array.isArray(req.params) ? req.params : {};

  switch (req.method) {
    case "initialize": {
      return {
        status: 200,
        body: rpcResult(id, {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: {},
            resources: {},
            prompts: {},
          },
          serverInfo: {
            name: "InTheLoop",
            version: "1.0.0",
          },
        }),
      };
    }

    case "ping": {
      return { status: 200, body: rpcResult(id, {}) };
    }

    case "tools/list": {
      const tools = listAiOpsForMode(mode).map((op) => ({
        name: op.name,
        description: op.description,
        inputSchema: op.inputSchema,
      }));
      return { status: 200, body: rpcResult(id, { tools }) };
    }

    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) {
        return { status: 200, body: rpcError(id, -32602, "Missing tool name") };
      }
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? params.arguments
          : {};
      try {
        const result = await executeAiOp(ctx, name, args, mode);
        if (options?.onTaskCreated) {
          if (name === "create_task") {
            options.onTaskCreated({ count: 1, source: "mcp" });
          } else if (name === "create_tasks") {
            const created = (result as { created?: unknown[] })?.created;
            if (Array.isArray(created) && created.length > 0) {
              options.onTaskCreated({ count: created.length, source: "mcp" });
            }
          } else if (name === "quick_add_task") {
            if ((result as { created?: boolean })?.created === true) {
              options.onTaskCreated({ count: 1, source: "mcp" });
            }
          }
        }
        return {
          status: 200,
          body: rpcResult(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false,
          }),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Tool execution failed";
        return {
          status: 200,
          body: rpcResult(id, {
            content: [{ type: "text", text: message }],
            isError: true,
          }),
        };
      }
    }

    case "resources/list": {
      return {
        status: 200,
        body: rpcResult(id, {
          resources: MCP_RESOURCES,
          resourceTemplates: [
            {
              uriTemplate: "intheloop://tasks/{id}",
              name: "Task Detail",
              description: "Task JSON and optional Markdown note by task ID (t-xxxxxx).",
              mimeType: "application/json",
            },
          ],
        }),
      };
    }

    case "resources/read": {
      const uri = typeof params.uri === "string" ? params.uri : "";
      try {
        let data: unknown;
        if (uri === "intheloop://context") {
          data = await executeAiOp(ctx, "get_context", {}, mode);
        } else if (uri === "intheloop://attention") {
          data = await executeAiOp(ctx, "get_attention_summary", {}, mode);
        } else if (uri === "intheloop://my-day") {
          data = await executeAiOp(ctx, "get_my_day", {}, mode);
        } else if (uri.startsWith("intheloop://tasks/")) {
          const taskId = decodeURIComponent(uri.slice("intheloop://tasks/".length));
          data = await executeAiOp(ctx, "get_task", { id: taskId, includeNote: true }, mode);
        } else {
          return { status: 200, body: rpcError(id, -32602, `Unknown resource URI: ${uri}`) };
        }
        return {
          status: 200,
          body: rpcResult(id, {
            contents: [
              {
                uri,
                mimeType: "application/json",
                text: JSON.stringify(data, null, 2),
              },
            ],
          }),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to read resource";
        return { status: 200, body: rpcError(id, -32000, message) };
      }
    }

    case "prompts/list": {
      return { status: 200, body: rpcResult(id, { prompts: MCP_PROMPTS }) };
    }

    case "prompts/get": {
      const name = typeof params.name === "string" ? params.name : "";
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (name === "what-needs-attention") {
        return {
          status: 200,
          body: rpcResult(id, {
            description: "Attention briefing",
            messages: [
              {
                role: "user",
                content: {
                  type: "text",
                  text: "Call get_attention_summary and get_context, then summarize what needs my attention today—prioritizing overdue tasks, risks, blockers, and items waiting on others.",
                },
              },
            ],
          }),
        };
      }

      if (name === "person-urgent-tasks") {
        const person = typeof args.person === "string" ? args.person : "the person";
        return {
          status: 200,
          body: rpcResult(id, {
            description: `Urgent tasks for ${person}`,
            messages: [
              {
                role: "user",
                content: {
                  type: "text",
                  text: `First call get_context to resolve "${person}" to exact person slug(s). If ambiguous, ask me to clarify. Otherwise call list_tasks for that person (checking priority=high, risk=true, overdue=true, and waitingOn) and summarize the urgent items.`,
                },
              },
            ],
          }),
        };
      }

      if (name === "capture-tasks") {
        const notes = typeof args.notes === "string" ? args.notes : "";
        return {
          status: 200,
          body: rpcResult(id, {
            description: "Capture tasks from notes",
            messages: [
              {
                role: "user",
                content: {
                  type: "text",
                  text: `Call get_context to see valid people, projects, and initiatives. Extract concrete action items from the notes below, confirm any ambiguous people/projects, and create the tasks using create_tasks.\n\nNotes:\n${notes}`,
                },
              },
            ],
          }),
        };
      }

      return { status: 200, body: rpcError(id, -32602, `Unknown prompt: ${name}`) };
    }

    default: {
      return { status: 200, body: rpcError(id, -32601, `Method not found: ${req.method}`) };
    }
  }
}
