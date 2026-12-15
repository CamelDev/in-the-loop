import type { ApiAccessMode } from "./ai-ops.ts";

export interface SkillGeneratorOptions {
  port: number;
  mode: ApiAccessMode;
  token?: string;
  inlineToken?: boolean;
}

/**
 * Builds a ready-to-paste MCP client configuration snippet pointing at the
 * local InTheLoop Streamable HTTP endpoint.
 */
export function generateMcpConfigJson(options: SkillGeneratorOptions): string {
  const authValue =
    options.inlineToken && options.token
      ? `Bearer ${options.token}`
      : "Bearer ${INTHELOOP_API_TOKEN}";

  return JSON.stringify(
    {
      mcpServers: {
        intheloop: {
          url: `http://127.0.0.1:${options.port}/mcp`,
          headers: {
            Authorization: authValue,
          },
        },
      },
    },
    null,
    2,
  );
}

/**
 * Generates a self-contained SKILL.md for AI agents in environments where MCP
 * is blocked and the agent interacts with InTheLoop over the local REST API.
 */
export function generateApiSkillMarkdown(options: SkillGeneratorOptions): string {
  const baseUrl = `http://127.0.0.1:${options.port}`;
  const tokenExpr =
    options.inlineToken && options.token ? options.token : "$INTHELOOP_API_TOKEN";
  const modeLabel =
    options.mode === "read_write"
      ? "read-write"
      : options.mode === "read_only"
        ? "read-only (writes return 403)"
        : "disabled (enable in Settings -> AI & API)";

  const writeSection =
    options.mode === "read_only"
      ? `> **Note:** The server is currently in **read-only** mode. All \`POST\`, \`PUT\`, and \`PATCH\` write endpoints will return \`403 Forbidden\` until switched to Read & Write in Settings.\n\n`
      : "";

  return `---
name: intheloop-api
description: Browse, query, create, and update tasks in the running InTheLoop desktop app via its local REST API when MCP is unavailable.
---

# InTheLoop Local REST API

Use this skill to interact with the user's active InTheLoop workspace over HTTP while the desktop app is running.

- **Base URL:** \`${baseUrl}\`
- **Current access mode:** ${modeLabel}
- **Auth header:** \`Authorization: Bearer ${tokenExpr}\`

${writeSection}## Guardrails

1. **Always orient first:** Call \`GET /v1/context\` before creating or filtering tasks so you use exact \`people\`, \`projects\`, and \`initiatives\` slugs.
2. **Never guess ambiguous names:** If \`POST /v1/quick-add\` returns \`needsClarification: true\`, ask the user which match they meant instead of guessing.
3. **Prefer safe note appends:** Use \`POST /v1/tasks/:id/note/append\` instead of \`PUT /v1/tasks/:id/note\` when adding context so existing notes are preserved. The same goes for people: use \`POST /v1/people/:slug/notes/append\` rather than replacing \`notes\` with \`PATCH\`.
4. **No permanent deletes:** Deleting tasks, people, or projects is intentionally disabled on the API; complete or archive items instead.

## Common Workflows

### 1. Orient (people, projects, initiatives, today)

\`\`\`sh
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/context"
\`\`\`

### 2. Ask what needs attention

\`\`\`sh
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/views/attention?daysAhead=3"
\`\`\`

### 3. Query urgent or person-specific tasks

\`\`\`sh
# High-priority tasks involving a person
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/tasks?person=anna-m&priority=high"

# Overdue or risk-flagged tasks
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/tasks?overdue=true&risk=true"

# Tasks waiting on someone
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/tasks?waitingOn=sam"

# Look up a task linked to an external ticket (e.g. Jira)
curl -sS -H "Authorization: Bearer ${tokenExpr}" \\
  "${baseUrl}/v1/tasks?externalProvider=jira&externalKey=WEB-142&includeDone=true"
\`\`\`

### 4. Add new tasks

\`\`\`sh
# Structured create (supports optional external ticket binding and reference links)
curl -sS -X POST "${baseUrl}/v1/tasks" \\
  -H "Authorization: Bearer ${tokenExpr}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Review Q1 roadmap","priority":"high","risk":true,"project":"website","due":"2026-11-30","external":{"provider":"jira","key":"WEB-142","url":"https://example.atlassian.net/browse/WEB-142"},"links":[{"url":"https://example.atlassian.net/wiki/spaces/ENG/pages/1042","label":"Spec"}]}'

# Natural-language quick add (checks ambiguity automatically)
curl -sS -X POST "${baseUrl}/v1/quick-add" \\
  -H "Authorization: Bearer ${tokenExpr}" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"Follow up with @sam #website !high tomorrow"}'

# Batch create from meeting notes
curl -sS -X POST "${baseUrl}/v1/tasks/batch" \\
  -H "Authorization: Bearer ${tokenExpr}" \\
  -H "Content-Type: application/json" \\
  -d '{"tasks":[{"title":"Action 1","priority":"high"},{"title":"Action 2"}]}'
\`\`\`

### 5. Update tasks & append notes

\`\`\`sh
# Partial update (pass null to clear optional fields like due or waitingOn)
curl -sS -X PATCH "${baseUrl}/v1/tasks/t-k3j9x2" \\
  -H "Authorization: Bearer ${tokenExpr}" \\
  -H "Content-Type: application/json" \\
  -d '{"status":"in_progress","risk":true}'

# Complete or reopen
curl -sS -X POST -H "Authorization: Bearer ${tokenExpr}" "${baseUrl}/v1/tasks/t-k3j9x2/complete"
curl -sS -X POST -H "Authorization: Bearer ${tokenExpr}" "${baseUrl}/v1/tasks/t-k3j9x2/reopen"

# Append to task Markdown note
curl -sS -X POST "${baseUrl}/v1/tasks/t-k3j9x2/note/append" \\
  -H "Authorization: Bearer ${tokenExpr}" \\
  -H "Content-Type: application/json" \\
  -d '{"markdown":"- Discussed in standup; targeting Friday release."}'
\`\`\`

## Endpoint Reference

| Method & Path | Purpose |
| --- | --- |
| \`GET /v1/health\` | Liveness & mode check |
| \`GET /v1/context\` | Today, timezone, active people/projects/initiatives, current block |
| \`GET /v1/views/attention\` | Overdue, risks, blocked, waitingOn, dueToday, dueSoon, triage, breadcrumbs |
| \`GET /v1/views/my-day\` | 5-section My Day breakdown |
| \`GET /v1/tasks\` | Filter tasks (\`status\`, \`triage\`, \`project\`, \`initiative\`, \`person\`, \`waitingOn\`, \`priority\`, \`risk\`, \`blocked\`, \`overdue\`, \`dueAfter\`, \`dueBefore\`, \`externalKey\`, \`externalProvider\`, \`includeDone\`, \`search\`) |
| \`GET /v1/tasks/:id\` | Single task (+ Markdown note by default) |
| \`GET /v1/initiatives/:slug/summary\` | Initiative health roll-up |
| \`GET /v1/people\`, \`/v1/projects\`, \`/v1/initiatives\` | List active entities |
| \`POST /v1/tasks\`, \`POST /v1/tasks/batch\`, \`POST /v1/quick-add\` | Create tasks |
| \`PATCH /v1/tasks/:id\` | Update task fields |
| \`POST /v1/tasks/:id/complete\`, \`/reopen\` | Workflow state actions |
| \`POST /v1/tasks/:id/quick-move\` | Body \`{"action": "...", "person"?}\` where action is \`start\`, \`wait\`, \`next_day\` or \`later\`. \`next_day\` sets \`due\` to the next workday (Monday on a Friday), \`later\` clears \`due\`, \`wait\` needs \`person\`. The old \`tomorrow\` action no longer exists. |
| \`POST /v1/tasks/:id/note/append\`, \`PUT /v1/tasks/:id/note\` | Append or replace task Markdown note |
| \`GET /v1/people/:slug\` | Single person (+ Markdown \`notes\` if any) |
| \`PATCH /v1/people/:slug\` | Update a person (\`name\`, \`role\`, \`notes\`, \`color\`, \`archived\`); \`null\` clears \`role\` or \`notes\` |
| \`POST /v1/people/:slug/notes/append\` | Append Markdown to a person's notes without overwriting them |
`;
}
