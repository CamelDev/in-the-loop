import { ID_PATTERNS, TASK_STATUSES, isValidDate, nowTimestamp, todayIn } from "./common.ts";
import type {
  CreateInitiativeInput,
  CreatePersonInput,
  CreateProjectInput,
  CreateTaskInput,
  QuickMoveAction,
  TaskListFilter,
  UpdatePersonPatch,
  UpdateTaskPatch,
} from "./ipc-contract.ts";
import { queryAttentionSummary, queryWorkspaceContext } from "./query.ts";
import type { QuickAddChoicesInput } from "./quickadd.ts";
import type { CoreServiceHandlers } from "./service/index.ts";
import type { DataStore } from "./store.ts";
import {
  InTheLoopError,
  type MarkdownDoc,
  type Person,
  type Priority,
  type Task,
  type TaskStatus,
  type WithEtag,
} from "./types.ts";
import { validateObject } from "./validate.ts";

export type ApiAccessMode = "off" | "read_only" | "read_write";
export type AiOpAccess = "read" | "write";

export interface AiOpsContext {
  service: CoreServiceHandlers;
  getStore: () => DataStore | undefined;
  clock: () => Date;
}

export interface AiOpDefinition<TInput = Record<string, unknown>, TOutput = unknown> {
  name: string;
  access: AiOpAccess;
  description: string;
  rest: {
    method: "GET" | "POST" | "PUT" | "PATCH";
    path: string;
  };
  inputSchema: Record<string, unknown>;
  handler: (ctx: AiOpsContext, input: TInput) => Promise<TOutput>;
}

function requireStore(ctx: AiOpsContext): DataStore {
  const store = ctx.getStore();
  if (!store) {
    throw new InTheLoopError("io", "No data folder is open");
  }
  return store;
}

function requireToday(store: DataStore, now: Date): string {
  const tz = store.getConfig()?.data.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return todayIn(tz, now);
}

function assertObjectInput(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new InTheLoopError("invalid", "Operation input must be a JSON object");
  }
  return input as Record<string, unknown>;
}

function requireNonEmptyString(val: unknown, field: string): string {
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new InTheLoopError("invalid", `${field} must be a non-empty string`);
  }
  return val;
}

const OPTIONAL_TASK_CLEARABLE_KEYS = [
  "project",
  "due",
  "initiative",
  "waitingOn",
  "dependsOn",
  "external",
  "links",
] as const;

const EXTERNAL_REF_SCHEMA = {
  type: "object",
  properties: {
    provider: {
      type: "string",
      description: "Lowercase provider slug (e.g. jira, github, linear).",
    },
    key: {
      type: "string",
      description: "External ticket key or identifier (e.g. PROJ-142).",
    },
    url: {
      type: "string",
      description: "Valid https: URL to the external ticket.",
    },
  },
  required: ["provider", "key", "url"],
  additionalProperties: false,
} as const;

const TASK_LINK_LIST_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: {
      url: { type: "string", description: "Valid https: URL." },
      label: { type: "string", description: "Optional display label (1-120 chars)." },
    },
    required: ["url"],
    additionalProperties: false,
  },
} as const;

function normalizeUpdatePatch(raw: Record<string, unknown>): UpdateTaskPatch {
  const patch: Record<string, unknown> = {};
  const allowed = [
    "title",
    "status",
    "priority",
    "risk",
    "blocked",
    "archived",
    "rank",
    "people",
    "subtasks",
    "due",
    "dependsOn",
    "external",
    "links",
    "project",
    "initiative",
    "waitingOn",
  ];
  for (const key of allowed) {
    if (!(key in raw)) continue;
    const val = raw[key];
    if (val === null) {
      if ((OPTIONAL_TASK_CLEARABLE_KEYS as readonly string[]).includes(key)) {
        patch[key] = undefined;
      } else {
        throw new InTheLoopError("invalid", `${key} cannot be null`);
      }
    } else {
      patch[key] = val;
    }
  }
  return patch as UpdateTaskPatch;
}

interface BatchTaskItem extends CreateTaskInput {
  note?: string;
}

function validateBatchTasksUpFront(
  store: DataStore,
  now: Date,
  items: unknown,
): BatchTaskItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new InTheLoopError("invalid", "tasks must be a non-empty array");
  }
  if (items.length > 50) {
    throw new InTheLoopError("invalid", "tasks batch cannot exceed 50 items");
  }

  const normalized: BatchTaskItem[] = [];
  const ts = nowTimestamp(now);

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new InTheLoopError("invalid", `tasks[${i}] must be an object`);
    }
    const obj = raw as Record<string, unknown>;
    if ("completedAt" in obj || "id" in obj || "createdAt" in obj || "recurringId" in obj) {
      throw new InTheLoopError(
        "invalid",
        `tasks[${i}] cannot set read-only fields (id, createdAt, completedAt, recurringId)`,
      );
    }
    if (obj.note !== undefined && typeof obj.note !== "string") {
      throw new InTheLoopError("invalid", `tasks[${i}].note must be a string`);
    }
    const status = (obj.status ?? "todo") as TaskStatus;
    if (!(TASK_STATUSES as readonly string[]).includes(status)) {
      throw new InTheLoopError("invalid", `tasks[${i}].status is invalid`);
    }

    const candidate: Record<string, unknown> = {
      id: "t-000000",
      title: obj.title,
      status,
      priority: obj.priority ?? "normal",
      risk: obj.risk ?? false,
      ...(obj.blocked === true ? { blocked: true } : {}),
      rank: typeof obj.rank === "string" ? obj.rank : "n",
      people: Array.isArray(obj.people) ? obj.people : obj.people === undefined ? [] : obj.people,
      subtasks: Array.isArray(obj.subtasks)
        ? obj.subtasks
        : obj.subtasks === undefined
          ? []
          : obj.subtasks,
      createdAt: ts,
      ...(obj.due !== undefined ? { due: obj.due } : {}),
      ...(Array.isArray(obj.dependsOn) && obj.dependsOn.length > 0
        ? { dependsOn: obj.dependsOn }
        : {}),
      ...(obj.external !== undefined ? { external: obj.external } : {}),
      ...(Array.isArray(obj.links) && obj.links.length > 0 ? { links: obj.links } : {}),
      ...(obj.project !== undefined ? { project: obj.project } : {}),
      ...(obj.initiative !== undefined ? { initiative: obj.initiative } : {}),
      ...(obj.waitingOn !== undefined ? { waitingOn: obj.waitingOn } : {}),
      ...(status === "done" ? { completedAt: ts } : {}),
    };

    const problems = validateObject("task", candidate, "tasks/t-000000.json", "t-000000.json").filter(
      (p) => p.severity === "error",
    );
    if (problems.length > 0) {
      throw new InTheLoopError(
        "invalid",
        `tasks[${i}]: ${problems.map((p) => `${p.rule}: ${p.message}`).join("; ")}`,
      );
    }

    // Cross-reference checks
    if (typeof obj.project === "string" && !store.getProject(obj.project)) {
      throw new InTheLoopError("invalid", `tasks[${i}]: unknown project ${obj.project}`);
    }
    if (typeof obj.initiative === "string" && !store.getInitiative(obj.initiative)) {
      throw new InTheLoopError("invalid", `tasks[${i}]: unknown initiative ${obj.initiative}`);
    }
    if (typeof obj.waitingOn === "string" && !store.getPerson(obj.waitingOn)) {
      throw new InTheLoopError("invalid", `tasks[${i}]: unknown waitingOn person ${obj.waitingOn}`);
    }
    if (Array.isArray(obj.people)) {
      for (const slug of obj.people) {
        if (typeof slug !== "string" || !store.getPerson(slug)) {
          throw new InTheLoopError("invalid", `tasks[${i}]: unknown person ${String(slug)}`);
        }
      }
    }
    if (Array.isArray(obj.dependsOn)) {
      for (const depId of obj.dependsOn) {
        if (typeof depId !== "string" || !store.getTask(depId)) {
          throw new InTheLoopError("invalid", `tasks[${i}]: unknown dependsOn task ${String(depId)}`);
        }
      }
    }

    normalized.push(obj as unknown as BatchTaskItem);
  }

  return normalized;
}

export async function appendTaskNoteText(
  service: CoreServiceHandlers,
  id: string,
  markdown: string,
): Promise<MarkdownDoc> {
  const trimmed = requireNonEmptyString(markdown, "markdown").trim();
  const existing = await service["tasks:note:get"](id);
  const base = existing.exists ? existing.text.trimEnd() : "";
  const nextText = base.length > 0 ? `${base}\n\n${trimmed}\n` : `${trimmed}\n`;
  return service["tasks:note:save"](id, nextText, existing.exists ? existing.etag : undefined);
}

async function getPersonOrThrow(ctx: AiOpsContext, slug: string): Promise<WithEtag<Person>> {
  const people = await ctx.service["people:list"]();
  const found = people.find((p) => p.data.slug === slug);
  if (!found) {
    throw new InTheLoopError("not_found", `Person not found: ${slug}`);
  }
  return found;
}

export const AI_OPS: readonly AiOpDefinition[] = [
  {
    name: "get_context",
    access: "read",
    description:
      "Get workspace orientation: today's date, timezone, active people (slug, name, role), active projects, active initiatives, and current Time Guardian block. Call this before creating or filtering tasks.",
    rest: { method: "GET", path: "/v1/context" },
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    handler: async (ctx) => {
      const store = requireStore(ctx);
      return queryWorkspaceContext(store, ctx.clock());
    },
  },
  {
    name: "get_attention_summary",
    access: "read",
    description:
      "Get a prioritized briefing of what needs attention: overdue tasks, risks, blocked tasks, waitingOn tasks, dueToday, dueSoon (next N days), triage items, and recent breadcrumbs.",
    rest: { method: "GET", path: "/v1/views/attention" },
    inputSchema: {
      type: "object",
      properties: {
        daysAhead: {
          type: "integer",
          minimum: 0,
          maximum: 30,
          description: "Number of days ahead to include in dueSoon (default 3).",
        },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const store = requireStore(ctx);
      const raw = assertObjectInput(input);
      const daysAhead = typeof raw.daysAhead === "number" ? raw.daysAhead : 3;
      return queryAttentionSummary(store, requireToday(store, ctx.clock()), daysAhead);
    },
  },
  {
    name: "get_my_day",
    access: "read",
    description:
      "Get the My Day view with the 5 mutually-exclusive sections (overdue, today, inProgress, waiting, backlog), open blockers, and summary counts.",
    rest: { method: "GET", path: "/v1/views/my-day" },
    inputSchema: {
      type: "object",
      properties: {
        risksOnly: { type: "boolean", description: "Only include risk-flagged tasks." },
        person: { type: "string", description: "Filter by person slug (in people or waitingOn)." },
        search: { type: "string", description: "Free-text search (min 3 chars)." },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      return ctx.service["views:myDay"]({
        ...(typeof raw.risksOnly === "boolean" ? { risksOnly: raw.risksOnly } : {}),
        ...(typeof raw.person === "string" ? { person: raw.person } : {}),
        ...(typeof raw.search === "string" ? { search: raw.search } : {}),
      });
    },
  },
  {
    name: "list_tasks",
    access: "read",
    description:
      "Query tasks with filters (status, triage, project, initiative, person, waitingOn, priority, risk, blocked, overdue, dueAfter, dueBefore, externalKey, externalProvider, includeDone, includeArchived, search).",
    rest: { method: "GET", path: "/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["todo", "in_progress", "done"] },
        triage: { type: "boolean" },
        project: { type: "string" },
        initiative: { type: "string" },
        person: { type: "string", description: "Matches tasks where person is in people or waitingOn." },
        waitingOn: { type: "string", description: "Matches tasks waiting on this person slug." },
        priority: { type: "string", enum: ["high", "normal", "later"] },
        risk: { type: "boolean" },
        blocked: { type: "boolean" },
        overdue: { type: "boolean" },
        dueAfter: { type: "string", description: "YYYY-MM-DD inclusive." },
        dueBefore: { type: "string", description: "YYYY-MM-DD inclusive." },
        externalKey: {
          type: "string",
          description: "Matches tasks linked to this external ticket key (case-insensitive, e.g. PROJ-142).",
        },
        externalProvider: {
          type: "string",
          description: "Matches tasks linked to this external provider slug (e.g. jira).",
        },
        includeDone: { type: "boolean" },
        includeArchived: { type: "boolean" },
        search: { type: "string" },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const filter: TaskListFilter = {
        ...(raw.status !== undefined ? { status: raw.status as TaskStatus } : {}),
        ...(typeof raw.triage === "boolean" ? { triage: raw.triage } : {}),
        ...(typeof raw.project === "string" ? { project: raw.project } : {}),
        ...(typeof raw.initiative === "string" ? { initiative: raw.initiative } : {}),
        ...(typeof raw.person === "string" ? { person: raw.person } : {}),
        ...(typeof raw.waitingOn === "string" ? { waitingOn: raw.waitingOn } : {}),
        ...(raw.priority !== undefined ? { priority: raw.priority as Priority } : {}),
        ...(typeof raw.risk === "boolean" ? { risk: raw.risk } : {}),
        ...(typeof raw.blocked === "boolean" ? { blocked: raw.blocked } : {}),
        ...(typeof raw.overdue === "boolean" ? { overdue: raw.overdue } : {}),
        ...(typeof raw.dueAfter === "string" ? { dueAfter: raw.dueAfter } : {}),
        ...(typeof raw.dueBefore === "string" ? { dueBefore: raw.dueBefore } : {}),
        ...(typeof raw.externalKey === "string" ? { externalKey: raw.externalKey } : {}),
        ...(typeof raw.externalProvider === "string"
          ? { externalProvider: raw.externalProvider }
          : {}),
        ...(typeof raw.includeDone === "boolean" ? { includeDone: raw.includeDone } : {}),
        ...(typeof raw.includeArchived === "boolean"
          ? { includeArchived: raw.includeArchived }
          : {}),
        ...(typeof raw.search === "string" ? { search: raw.search } : {}),
      };
      return ctx.service["tasks:list"](filter);
    },
  },
  {
    name: "get_task",
    access: "read",
    description: "Get a single task by ID, optionally including its Markdown note.",
    rest: { method: "GET", path: "/v1/tasks/:id" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID (t-xxxxxx)." },
        includeNote: { type: "boolean", description: "Include tasks/<id>.md content (default true)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      const task = await ctx.service["tasks:get"](id);
      const includeNote = raw.includeNote !== false;
      if (!includeNote) return task;
      const note = await ctx.service["tasks:note:get"](id);
      return { ...task, note };
    },
  },
  {
    name: "get_task_note",
    access: "read",
    description: "Read the Markdown note (tasks/<id>.md) for a task.",
    rest: { method: "GET", path: "/v1/tasks/:id/note" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID (t-xxxxxx)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      return ctx.service["tasks:note:get"](id);
    },
  },
  {
    name: "get_initiative_summary",
    access: "read",
    description:
      "Get rolled-up metrics for an initiative: open tasks, overdue count, open blockers, people involved, and journal mentions.",
    rest: { method: "GET", path: "/v1/initiatives/:slug/summary" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Initiative slug." },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const slug = requireNonEmptyString(raw.slug, "slug");
      return ctx.service["views:initiativeSummary"](slug);
    },
  },
  {
    name: "list_people",
    access: "read",
    description: "List people in the workspace (active only by default).",
    rest: { method: "GET", path: "/v1/people" },
    inputSchema: {
      type: "object",
      properties: {
        includeArchived: { type: "boolean" },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const all = await ctx.service["people:list"]();
      return raw.includeArchived === true ? all : all.filter((p) => p.data.archived !== true);
    },
  },
  {
    name: "list_projects",
    access: "read",
    description: "List projects in the workspace (active only by default).",
    rest: { method: "GET", path: "/v1/projects" },
    inputSchema: {
      type: "object",
      properties: {
        includeArchived: { type: "boolean" },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const all = await ctx.service["projects:list"]();
      return raw.includeArchived === true ? all : all.filter((p) => p.data.archived !== true);
    },
  },
  {
    name: "list_initiatives",
    access: "read",
    description: "List initiatives in the workspace (active/non-archived only by default).",
    rest: { method: "GET", path: "/v1/initiatives" },
    inputSchema: {
      type: "object",
      properties: {
        includeArchived: { type: "boolean" },
      },
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const all = await ctx.service["initiatives:list"]();
      return raw.includeArchived === true ? all : all.filter((i) => i.data.archived !== true);
    },
  },
  {
    name: "quick_add_parse",
    access: "read",
    description:
      "Dry-run parse a quick-add string (#project, @person, waiting:@person, #risk, #blocked, !high/!normal/!later, dates) without creating a task.",
    rest: { method: "POST", path: "/v1/quick-add/parse" },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        choices: { type: "object" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const text = requireNonEmptyString(raw.text, "text");
      return ctx.service["quickAdd:parse"](text, raw.choices as QuickAddChoicesInput | undefined);
    },
  },
  {
    name: "create_task",
    access: "write",
    description:
      "Create a structured task (and optional initial Markdown note). Project is optional: a task with no project lands in Triage. Initiative is an optional single label. Check get_context first for valid project, initiative, and people slugs.",
    rest: { method: "POST", path: "/v1/tasks" },
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress", "done"] },
        priority: { type: "string", enum: ["high", "normal", "later"] },
        risk: { type: "boolean" },
        blocked: { type: "boolean" },
        due: { type: "string", description: "YYYY-MM-DD" },
        project: { type: "string" },
        initiative: { type: "string" },
        people: { type: "array", items: { type: "string" } },
        waitingOn: { type: "string" },
        dependsOn: { type: "array", items: { type: "string" } },
        external: EXTERNAL_REF_SCHEMA,
        links: TASK_LINK_LIST_SCHEMA,
        subtasks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              done: { type: "boolean" },
            },
            required: ["title", "done"],
          },
        },
        note: { type: "string", description: "Optional initial Markdown note for tasks/<id>.md." },
      },
      required: ["title"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const { note, ...taskInput } = raw;
      if (note !== undefined && typeof note !== "string") {
        throw new InTheLoopError("invalid", "note must be a string");
      }
      const created = await ctx.service["tasks:create"](taskInput as unknown as CreateTaskInput);
      if (typeof note === "string" && note.trim().length > 0) {
        await ctx.service["tasks:note:save"](created.data.id, `${note.trimEnd()}\n`);
      }
      return created;
    },
  },
  {
    name: "create_tasks",
    access: "write",
    description:
      "Validate and create multiple tasks in a batch (up to 50). Validates all items before writing any.",
    rest: { method: "POST", path: "/v1/tasks/batch" },
    inputSchema: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              status: { type: "string", enum: ["todo", "in_progress", "done"] },
              priority: { type: "string", enum: ["high", "normal", "later"] },
              risk: { type: "boolean" },
              blocked: { type: "boolean" },
              due: { type: "string" },
              project: { type: "string" },
              initiative: { type: "string" },
              people: { type: "array", items: { type: "string" } },
              waitingOn: { type: "string" },
              dependsOn: { type: "array", items: { type: "string" } },
              external: EXTERNAL_REF_SCHEMA,
              links: TASK_LINK_LIST_SCHEMA,
              note: { type: "string" },
            },
            required: ["title"],
          },
        },
      },
      required: ["tasks"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const store = requireStore(ctx);
      const raw = assertObjectInput(input);
      const items = validateBatchTasksUpFront(store, ctx.clock(), raw.tasks);
      const created: WithEtag<Task>[] = [];
      for (const item of items) {
        const { note, ...taskInput } = item;
        const res = await ctx.service["tasks:create"](taskInput);
        if (typeof note === "string" && note.trim().length > 0) {
          await ctx.service["tasks:note:save"](res.data.id, `${note.trimEnd()}\n`);
        }
        created.push(res);
      }
      return { created };
    },
  },
  {
    name: "quick_add_task",
    access: "write",
    description:
      "Parse and create a task from quick-add syntax. If any @person or #project is ambiguous or unknown, returns needsClarification: true without writing so you can ask the user.",
    rest: { method: "POST", path: "/v1/quick-add" },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        choices: { type: "object" },
      },
      required: ["text"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const text = requireNonEmptyString(raw.text, "text");
      const choices = raw.choices as QuickAddChoicesInput | undefined;
      const parsed = await ctx.service["quickAdd:parse"](text, choices);
      if (!parsed.valid || parsed.choicesNeeded.some((c) => c.required)) {
        return {
          created: false,
          needsClarification: true,
          parsed,
        };
      }
      const task = await ctx.service["quickAdd:commit"](text, choices);
      return {
        created: true,
        needsClarification: false,
        task,
      };
    },
  },
  {
    name: "update_task",
    access: "write",
    description:
      "Partially update a task by ID. Pass null for optional fields (due, initiative, waitingOn, dependsOn, external, links) to clear them; a task with no project is in Triage. Optional etag enforces optimistic concurrency.",
    rest: { method: "PATCH", path: "/v1/tasks/:id" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        etag: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress", "done"] },
        priority: { type: "string", enum: ["high", "normal", "later"] },
        risk: { type: "boolean" },
        blocked: { type: "boolean" },
        archived: { type: "boolean" },
        due: { type: ["string", "null"] },
        project: { type: "string" },
        initiative: { type: ["string", "null"] },
        people: { type: "array", items: { type: "string" } },
        waitingOn: { type: ["string", "null"] },
        dependsOn: { type: ["array", "null"], items: { type: "string" } },
        external: {
          oneOf: [EXTERNAL_REF_SCHEMA, { type: "null" }],
          description: "1:1 external ticket reference ({provider, key, url}) or null to clear.",
        },
        links: {
          oneOf: [TASK_LINK_LIST_SCHEMA, { type: "null" }],
          description: "Generic reference links ([{url, label?}]) or null/[] to clear.",
        },
        subtasks: {
          type: "array",
          items: {
            type: "object",
            properties: { title: { type: "string" }, done: { type: "boolean" } },
            required: ["title", "done"],
          },
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      const etag =
        typeof raw.etag === "string" && raw.etag.length > 0
          ? raw.etag
          : (await ctx.service["tasks:get"](id)).etag;
      const patch = normalizeUpdatePatch(raw);
      return ctx.service["tasks:update"](id, patch, etag);
    },
  },
  {
    name: "complete_task",
    access: "write",
    description: "Mark a task as done (sets completedAt automatically).",
    rest: { method: "POST", path: "/v1/tasks/:id/complete" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      return ctx.service["tasks:complete"](id);
    },
  },
  {
    name: "reopen_task",
    access: "write",
    description: "Reopen a completed task (defaults to todo; clears completedAt and archived).",
    rest: { method: "POST", path: "/v1/tasks/:id/reopen" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress"] },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      const status = raw.status as TaskStatus | undefined;
      return ctx.service["tasks:reopen"](id, status);
    },
  },
  {
    name: "quick_move_task",
    access: "write",
    description: "Run a quick-move action on a task: start, wait (requires person), next_day (the next workday: Monday on a Friday), or later.",
    rest: { method: "POST", path: "/v1/tasks/:id/quick-move" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        action: { type: "string", enum: ["start", "wait", "next_day", "later"] },
        person: { type: "string", description: "Required when action is wait." },
      },
      required: ["id", "action"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      const action = requireNonEmptyString(raw.action, "action") as QuickMoveAction;
      const person = typeof raw.person === "string" ? raw.person : undefined;
      return ctx.service["tasks:quickMove"](id, action, person);
    },
  },
  {
    name: "append_task_note",
    access: "write",
    description:
      "Safely append Markdown to tasks/<id>.md (creating it if absent) without overwriting existing notes.",
    rest: { method: "POST", path: "/v1/tasks/:id/note/append" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        markdown: { type: "string" },
      },
      required: ["id", "markdown"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      const markdown = requireNonEmptyString(raw.markdown, "markdown");
      return appendTaskNoteText(ctx.service, id, markdown);
    },
  },
  {
    name: "save_task_note",
    access: "write",
    description: "Replace the full Markdown note (tasks/<id>.md) for a task.",
    rest: { method: "PUT", path: "/v1/tasks/:id/note" },
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        etag: { type: "string" },
      },
      required: ["id", "text"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const id = requireNonEmptyString(raw.id, "id");
      if (typeof raw.text !== "string") {
        throw new InTheLoopError("invalid", "text must be a string");
      }
      const etag = typeof raw.etag === "string" ? raw.etag : undefined;
      return ctx.service["tasks:note:save"](id, raw.text, etag);
    },
  },
  {
    name: "create_person",
    access: "write",
    description: "Create a new person (confirm with the user before creating new people).",
    rest: { method: "POST", path: "/v1/people" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        name: { type: "string" },
        role: { type: "string" },
        notes: { type: "string", description: "Optional free-form Markdown notes about the person." },
        color: { type: "string" },
      },
      required: ["slug", "name"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      if (raw.notes !== undefined && typeof raw.notes !== "string") {
        throw new InTheLoopError("invalid", "notes must be a string");
      }
      return ctx.service["people:create"](raw as unknown as CreatePersonInput);
    },
  },
  {
    name: "get_person",
    access: "read",
    description: "Get a single person by slug, including their Markdown notes (if any) and etag.",
    rest: { method: "GET", path: "/v1/people/:slug" },
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string" } },
      required: ["slug"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const slug = requireNonEmptyString(raw.slug, "slug");
      return getPersonOrThrow(ctx, slug);
    },
  },
  {
    name: "update_person",
    access: "write",
    description:
      "Partially update a person by slug. 'notes' replaces the person's whole Markdown notes (use append_person_notes to add without overwriting). Pass null for role or notes to clear them. Optional etag enforces optimistic concurrency.",
    rest: { method: "PATCH", path: "/v1/people/:slug" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        etag: { type: "string" },
        name: { type: "string" },
        role: { type: ["string", "null"] },
        notes: { type: ["string", "null"], description: "Markdown notes; null or blank clears them." },
        color: { type: "string" },
        archived: { type: "boolean" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const slug = requireNonEmptyString(raw.slug, "slug");
      const patch: Record<string, unknown> = {};
      for (const key of ["name", "role", "notes", "color", "archived"]) {
        if (!(key in raw)) continue;
        const val = raw[key];
        if (val === null) {
          if (key !== "role" && key !== "notes") {
            throw new InTheLoopError("invalid", `${key} cannot be null`);
          }
          patch[key] = undefined;
          continue;
        }
        if (key === "archived" ? typeof val !== "boolean" : typeof val !== "string") {
          throw new InTheLoopError("invalid", `${key} must be a ${key === "archived" ? "boolean" : "string"}`);
        }
        patch[key] = val;
      }
      const etag =
        typeof raw.etag === "string" && raw.etag.length > 0
          ? raw.etag
          : (await getPersonOrThrow(ctx, slug)).etag;
      return ctx.service["people:update"](slug, patch as UpdatePersonPatch, etag);
    },
  },
  {
    name: "append_person_notes",
    access: "write",
    description:
      "Safely append Markdown to a person's notes (separated by a blank line) without overwriting what is already there.",
    rest: { method: "POST", path: "/v1/people/:slug/notes/append" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        markdown: { type: "string" },
      },
      required: ["slug", "markdown"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      const slug = requireNonEmptyString(raw.slug, "slug");
      const trimmed = requireNonEmptyString(raw.markdown, "markdown").trim();
      const existing = await getPersonOrThrow(ctx, slug);
      const base = (existing.data.notes ?? "").trimEnd();
      const next = base.length > 0 ? `${base}\n\n${trimmed}\n` : `${trimmed}\n`;
      return ctx.service["people:update"](slug, { notes: next }, existing.etag);
    },
  },
  {
    name: "create_project",
    access: "write",
    description: "Create a new project (confirm with the user before creating new projects).",
    rest: { method: "POST", path: "/v1/projects" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        name: { type: "string" },
        color: { type: "string" },
      },
      required: ["slug", "name"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      return ctx.service["projects:create"](raw as unknown as CreateProjectInput);
    },
  },
  {
    name: "create_initiative",
    access: "write",
    description: "Create a new initiative (confirm with the user before creating new initiatives).",
    rest: { method: "POST", path: "/v1/initiatives" },
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        name: { type: "string" },
        active: { type: "boolean" },
        description: { type: "string" },
        color: { type: "string" },
        due: { type: "string" },
      },
      required: ["slug", "name"],
      additionalProperties: false,
    },
    handler: async (ctx, input) => {
      const raw = assertObjectInput(input);
      if (raw.due !== undefined && (typeof raw.due !== "string" || !isValidDate(raw.due))) {
        throw new InTheLoopError("invalid", "due must be YYYY-MM-DD");
      }
      return ctx.service["initiatives:create"](raw as unknown as CreateInitiativeInput);
    },
  },
];

const AI_OPS_BY_NAME = new Map<string, AiOpDefinition>(AI_OPS.map((op) => [op.name, op]));

export function getAiOp(name: string): AiOpDefinition | undefined {
  return AI_OPS_BY_NAME.get(name);
}

export function listAiOpsForMode(mode: ApiAccessMode): AiOpDefinition[] {
  if (mode === "off") return [];
  if (mode === "read_only") return AI_OPS.filter((op) => op.access === "read");
  return [...AI_OPS];
}

export async function executeAiOp(
  ctx: AiOpsContext,
  name: string,
  input: unknown,
  mode: ApiAccessMode,
): Promise<unknown> {
  if (mode === "off") {
    throw new InTheLoopError("readonly", "Local API & MCP server is disabled");
  }
  const op = AI_OPS_BY_NAME.get(name);
  if (!op) {
    throw new InTheLoopError("not_found", `Unknown AI operation: ${name}`);
  }
  if (op.access === "write" && mode === "read_only") {
    throw new InTheLoopError("readonly", `Operation "${name}" is not allowed in read-only mode`);
  }
  if (op.name === "get_task" || op.name === "get_task_note" || op.name === "update_task") {
    const raw = assertObjectInput(input);
    if (typeof raw.id === "string" && !ID_PATTERNS.task.test(raw.id)) {
      throw new InTheLoopError("invalid", `task id is invalid: ${raw.id}`);
    }
  }
  return op.handler(ctx, assertObjectInput(input));
}
