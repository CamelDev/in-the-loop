// validate.ts: checks an InTheLoop data folder against the data contract in SKILL.md.
// The app imports checkTree(); Claude runs: bun validate.ts <data folder> [--json]
// Imports only node: built-ins.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as C from "./common.ts";

export type Severity = "error" | "warning";
export interface Problem { path: string; rule: string; message: string; severity: Severity }
type Obj = Record<string, unknown>;

export type ItemKind =
  | "config"
  | "schedule"
  | "person"
  | "initiative"
  | "project"
  | "task"
  | "rule"
  | "day-state";

export interface ExistsSets {
  people: Set<string>;
  initiatives: Set<string>;
  projects: Set<string>;
  tasks: Set<string>;
  rules: Set<string>;
}

export interface Tree {
  root: string;
  config?: Obj;
  schedule?: Obj;
  people: Map<string, Obj>;
  initiatives: Map<string, Obj>;
  projects: Map<string, Obj>;
  tasks: Map<string, Obj>;
  rules: Map<string, Obj>;
  dayStates: Map<string, Obj>;  // date -> day-state.json
  dayLogs: Map<string, string>; // date -> day-log.md text
  taskNotes: Map<string, string>;  // task id -> tasks/<id>.md text
  problems: Problem[];
  filesChecked: number;
}

class Check {
  ok = true;
  constructor(public path: string, public obj: Obj, private problems: Problem[]) {}
  error(rule: string, message: string) { this.ok = false; this.problems.push({ path: this.path, rule, message, severity: "error" }); }
  warn(rule: string, message: string) { this.problems.push({ path: this.path, rule, message, severity: "warning" }); }
  has(k: string) { return this.obj[k] !== undefined; }
  required(k: string): boolean {
    if (this.obj[k] === undefined || this.obj[k] === null) { this.error("required", k + " is required"); return false; }
    return true;
  }
  noNull(keys: string[]) {
    for (const k of keys) if (this.obj[k] === null) this.error("no-null", k + " is null; leave the key out instead");
  }
  string(k: string, o: { req?: boolean; min?: number; max?: number; singleLine?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    const v = this.obj[k];
    if (typeof v !== "string") return this.error("type", k + " must be a string");
    const len = [...v].length;
    if (len < (o.min ?? 1)) this.error("length", k + " must not be empty");
    if (o.max && len > o.max) this.error("length", k + " is longer than " + o.max + " characters");
    if (o.singleLine && /[\r\n]/.test(v)) this.error("single-line", k + " must be one line");
    if (o.singleLine && v !== v.trim()) this.warn("trim", k + " has leading or trailing spaces");
  }
  bool(k: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    if (typeof this.obj[k] !== "boolean") this.error("type", k + " must be true or false");
  }
  int(k: string, o: { req?: boolean; min: number; max: number }) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    const v = this.obj[k];
    if (typeof v !== "number" || !Number.isInteger(v)) return this.error("type", k + " must be a whole number");
    if (v < o.min || v > o.max) this.error("range", k + " must be between " + o.min + " and " + o.max);
  }
  oneOf(k: string, values: readonly string[], o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    if (!values.includes(this.obj[k] as string)) this.error("enum", k + " must be one of: " + values.join(", "));
  }
  color(k: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    if (!C.isValidColor(this.obj[k])) this.error("format", k + " must be one of: " + C.PROJECT_COLORS.join(", ") + " or a lowercase #rrggbb hex color");
  }
  pattern(k: string, re: RegExp, what: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    const v = this.obj[k];
    if (typeof v !== "string" || !re.test(v)) this.error("format", k + " must be " + what);
  }
  date(k: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    if (!C.isValidDate(this.obj[k])) this.error("date", k + " must be a calendar date YYYY-MM-DD");
  }
  timestamp(k: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    if (!C.isValidTimestamp(this.obj[k])) this.error("timestamp", k + " must be a UTC timestamp like 2026-11-24T09:30:00Z");
  }
  slugList(k: string, o: { req?: boolean } = {}) {
    if (!this.has(k)) { if (o.req) this.required(k); return; }
    const v = this.obj[k];
    if (!Array.isArray(v)) return this.error("type", k + " must be a list");
    if (v.some((s) => typeof s !== "string" || !C.SLUG_RE.test(s))) this.error("format", k + " must hold slugs");
    if (new Set(v).size !== v.length) this.error("duplicate", k + " lists the same slug twice");
  }
  unknownKeys(allowed: string[]) {
    const extra = Object.keys(this.obj).filter((k) => !allowed.includes(k));
    if (extra.length) this.warn("unknown-key", "unknown key(s) kept as is: " + extra.join(", "));
  }
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const hasErrors = (problems: Problem[]): boolean => problems.some((p) => p.severity === "error");

function readText(root: string, rel: string, problems: Problem[]): string | undefined {
  try {
    return readFileSync(join(root, rel), "utf8");
  } catch (e) {
    problems.push({ path: rel, rule: "io", message: "cannot read: " + (e as Error).message, severity: "error" });
    return undefined;
  }
}

/** Parses JSON text and reports BOM, syntax, object-shape, and canonical-format problems. */
export function parseJsonText(relPath: string, text: string): { obj?: Record<string, unknown>; problems: Problem[] } {
  const problems: Problem[] = [];
  if (text.charCodeAt(0) === 0xfeff) problems.push({ path: relPath, rule: "format", message: "file starts with a byte-order mark", severity: "warning" });
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch (e) {
    problems.push({ path: relPath, rule: "json", message: "not valid JSON: " + (e as Error).message, severity: "error" });
    return { problems };
  }
  if (!isObj(value)) {
    problems.push({ path: relPath, rule: "json", message: "top level must be a JSON object", severity: "error" });
    return { problems };
  }
  if (C.canonicalJson(value) !== text) {
    const crlf = text.includes("\r\n");
    problems.push({ path: relPath, rule: "format", message: crlf ? "CRLF line endings; run Fix formatting" : "not in canonical format; run Fix formatting", severity: "warning" });
  }
  return { obj: value, problems };
}

function parseJsonFile(root: string, rel: string, problems: Problem[]): Obj | undefined {
  const text = readText(root, rel, problems);
  if (text === undefined) return undefined;
  const parsed = parseJsonText(rel, text);
  problems.push(...parsed.problems);
  return parsed.obj;
}

// ---------- per-type checks (structure only; cross-references come later) ----------

function checkConfig(c: Check) {
  const o = c.obj;
  if (!c.required("schemaVersion")) return;
  if (o.schemaVersion !== C.SCHEMA_VERSION) {
    if (typeof o.schemaVersion === "number" && o.schemaVersion > C.SCHEMA_VERSION) c.error("schema-newer", "schemaVersion " + o.schemaVersion + " is newer than this version supports (" + C.SCHEMA_VERSION + "); open the folder read-only");
    else c.error("schema", "schemaVersion must be " + C.SCHEMA_VERSION);
  }
  if (c.required("timezone") && !C.isValidTimeZone(o.timezone)) c.error("timezone", "timezone must be an IANA name such as Europe/Warsaw");
  c.string("displayName", { max: 60, singleLine: true });
  c.unknownKeys(["schemaVersion", "timezone", "displayName"]);
}

function checkSchedule(c: Check) {
  const o = c.obj;
  if (c.required("blocks")) {
    if (!Array.isArray(o.blocks)) c.error("type", "blocks must be a list");
    else {
      const seen: { s: number; e: number; name: string; i: number }[] = [];
      let shutdowns = 0;
      (o.blocks as unknown[]).forEach((b, i) => {
        const where = "blocks[" + i + "]";
        if (!isObj(b)) return c.error("type", where + " must be an object");
        const bc = new Check(c.path, b, []);
        bc.string("name", { req: true, max: 60, singleLine: true });
        bc.oneOf("type", C.BLOCK_TYPES, { req: true });
        bc.pattern("start", C.TIME_RE, "a time HH:MM", { req: true });
        bc.pattern("end", C.TIME_RE, "a time HH:MM", { req: true });
        bc.bool("notify", { req: true });
        if (!bc.ok) return c.error("block", where + " is invalid (needs name, type, start, end, notify)");
        const s = C.minutesOf(b.start as string), e = C.minutesOf(b.end as string);
        if (e <= s) c.error("block-range", where + " (" + b.name + ") must end after it starts, on the same day");
        for (const p of seen) if (s < p.e && p.s < e) c.error("block-overlap", where + " (" + b.name + " " + b.start + "-" + b.end + ") overlaps blocks[" + p.i + "] (" + p.name + ")");
        seen.push({ s, e, name: b.name as string, i });
        if (b.type === "shutdown") shutdowns++;
      });
      if (shutdowns > 1) c.error("block-shutdown", "only one block may have type shutdown");
    }
  }
  if (c.required("focusTimer")) {
    const f = o.focusTimer;
    if (!isObj(f)) c.error("type", "focusTimer must be an object");
    else {
      const fc = new Check(c.path, f, []);
      fc.int("focusMinutes", { req: true, min: 1, max: 180 });
      fc.int("shortBreakMinutes", { req: true, min: 1, max: 60 });
      fc.int("longBreakMinutes", { req: true, min: 1, max: 120 });
      fc.int("longBreakAfter", { req: true, min: 1, max: 12 });
      if (!fc.ok) c.error("focus-timer", "focusTimer needs focusMinutes 1-180, shortBreakMinutes 1-60, longBreakMinutes 1-120, longBreakAfter 1-12");
    }
  }
  if (c.required("notifications")) {
    const n = o.notifications;
    if (!isObj(n) || typeof n.enabled !== "boolean" || typeof n.sound !== "boolean" || typeof n.openShutdownRitual !== "boolean")
      c.error("notifications", "notifications needs enabled, sound and openShutdownRitual as true or false");
  }
  if (c.required("workdays")) {
    const w = o.workdays;
    if (!Array.isArray(w) || w.some((d) => !(C.WEEKDAYS as readonly string[]).includes(d)) || new Set(w).size !== w.length)
      c.error("workdays", "workdays must list distinct days from: " + C.WEEKDAYS.join(", "));
  }
  c.unknownKeys(["blocks", "focusTimer", "notifications", "workdays"]);
}

function checkSlugItem(c: Check, file: string, extra: (c: Check) => void, allowed: string[]) {
  const o = c.obj;
  if (c.required("slug")) {
    if (typeof o.slug !== "string" || !C.SLUG_RE.test(o.slug) || o.slug.length > C.SLUG_MAX) c.error("slug", "slug must be lowercase letters, digits and single hyphens, at most " + C.SLUG_MAX + " characters");
    else if (o.slug + ".json" !== file) c.error("file-name", "file name must be " + o.slug + ".json");
    if (C.RESERVED_SLUGS.has(o.slug as string)) c.error("slug-reserved", "slug " + o.slug + " is reserved for quick add");
  }
  c.string("name", { req: true, max: 80, singleLine: true });
  c.timestamp("createdAt", { req: true });
  c.bool("archived");
  extra(c);
  c.noNull(Object.keys(o));
  c.unknownKeys(["slug", "name", "createdAt", "archived", ...allowed]);
}

function checkTask(c: Check, file: string) {
  const o = c.obj;
  c.pattern("id", C.ID_PATTERNS.task, "t- and 6 characters a-z0-9", { req: true });
  if (typeof o.id === "string" && o.id + ".json" !== file) c.error("file-name", "file name must be " + o.id + ".json");
  c.string("title", { req: true, max: 200, singleLine: true });
  c.oneOf("status", C.TASK_STATUSES, { req: true });
  c.oneOf("priority", C.PRIORITIES, { req: true });
  c.bool("risk", { req: true });
  c.bool("blocked");
  c.bool("archived");
  c.pattern("rank", C.RANK_RE, "lowercase letters not ending in a", { req: true });
  c.slugList("people", { req: true });
  if (c.required("subtasks")) {
    const s = o.subtasks;
    if (!Array.isArray(s) || s.some((x) => !isObj(x) || typeof x.title !== "string" || x.title.trim() === "" || /[\r\n]/.test(x.title) || typeof x.done !== "boolean"))
      c.error("subtasks", "subtasks must be a list of {title, done}");
  }
  c.timestamp("createdAt", { req: true });
  c.date("due");
  if (c.has("dependsOn")) {
    const deps = o.dependsOn;
    if (!Array.isArray(deps)) {
      c.error("type", "dependsOn must be a list");
    } else {
      if (deps.some((d) => typeof d !== "string" || !C.ID_PATTERNS.task.test(d))) {
        c.error("format", "dependsOn must hold task ids");
      }
      if (new Set(deps).size !== deps.length) {
        c.error("duplicate", "dependsOn lists the same task twice");
      }
      if (typeof o.id === "string" && deps.includes(o.id)) {
        c.error("self-dependency", "dependsOn cannot include the task itself");
      }
    }
  }
  c.pattern("project", C.SLUG_RE, "a project slug");
  c.pattern("initiative", C.SLUG_RE, "an initiative slug");
  c.pattern("waitingOn", C.SLUG_RE, "a person slug");
  c.timestamp("completedAt");
  c.pattern("recurringId", C.ID_PATTERNS.rule, "a repeat rule id");
  if (o.status === "done" && !c.has("completedAt")) c.error("done-needs-completedAt", "a done task needs completedAt");
  if (o.status !== "done" && c.has("completedAt")) c.error("completedAt-needs-done", "completedAt is only allowed when status is done");
  if (o.status !== "done" && o.archived === true) c.error("archived-needs-done", "archived is only allowed when status is done");
  if (c.has("source")) {
    const s = o.source;
    if (!isObj(s) || s.kind !== "day_log" || !C.isValidDate(s.date)) c.error("source", "source must be {kind: \"day_log\", date: YYYY-MM-DD}");
  }
  if (c.has("external")) {
    const ext = o.external;
    if (!isObj(ext)) {
      c.error("external", "external must be an object {provider, key, url}");
    } else {
      const ec = new Check(c.path, ext, []);
      ec.pattern("provider", C.EXTERNAL_PROVIDER_RE, "a lowercase provider slug", { req: true });
      ec.string("key", { req: true, max: C.EXTERNAL_KEY_MAX, singleLine: true });
      if (ec.required("url") && !C.isValidHttpsUrl(ext.url)) {
        ec.error("url", "url must be a valid https: URL");
      }
      ec.noNull(Object.keys(ext));
      if (!ec.ok) {
        c.error("external", "external must be {provider, key, url} with a valid https: URL");
      }
    }
  }
  if (c.has("links")) {
    const links = o.links;
    if (!Array.isArray(links)) {
      c.error("type", "links must be a list");
    } else {
      const seenUrls = new Set<string>();
      for (let i = 0; i < links.length; i++) {
        const link = links[i];
        if (!isObj(link)) {
          c.error("links", "links[" + i + "] must be an object {url, label?}");
          continue;
        }
        if (!C.isValidHttpsUrl(link.url)) {
          c.error("links", "links[" + i + "].url must be a valid https: URL");
        } else if (seenUrls.has(link.url)) {
          c.error("duplicate", "links lists duplicate URL: " + link.url);
        } else {
          seenUrls.add(link.url);
        }
        if (link.label !== undefined) {
          if (
            typeof link.label !== "string" ||
            link.label.trim() === "" ||
            /[\r\n]/.test(link.label) ||
            [...link.label].length > C.LINK_LABEL_MAX
          ) {
            c.error("links", "links[" + i + "].label must be a single line of 1 to " + C.LINK_LABEL_MAX + " characters");
          }
        }
        if (link.url === null || link.label === null) {
          c.error("no-null", "links[" + i + "] contains null; leave optional keys out instead");
        }
      }
    }
  }
  c.noNull(Object.keys(o));
  c.unknownKeys(["id", "title", "status", "priority", "risk", "blocked", "archived", "rank", "people", "subtasks", "createdAt", "due", "dependsOn", "external", "links", "project", "initiative", "waitingOn", "completedAt", "recurringId", "source"]);
}

function checkRule(c: Check, file: string) {
  const o = c.obj;
  c.pattern("id", C.ID_PATTERNS.rule, "r- and 6 characters a-z0-9", { req: true });
  if (typeof o.id === "string" && o.id + ".json" !== file) c.error("file-name", "file name must be " + o.id + ".json");
  if (c.required("task")) {
    const t = o.task;
    if (!isObj(t)) c.error("type", "task must be an object");
    else {
      const tc = new Check(c.path, t, []);
      tc.string("title", { req: true, max: 200, singleLine: true });
      tc.oneOf("priority", C.PRIORITIES, { req: true });
      tc.bool("risk", { req: true });
      tc.slugList("people", { req: true });
      if (!tc.has("project")) c.error("no-project", "repeat rule has no project: every rule creates tasks in a project, so assign one");
      tc.pattern("project", C.SLUG_RE, "a project slug");
      tc.pattern("initiative", C.SLUG_RE, "an initiative slug");
      if (!tc.ok) c.error("rule-task", "task needs title, priority, risk, people, project and optional initiative");
    }
  }
  c.oneOf("frequency", C.FREQUENCIES, { req: true });
  c.int("interval", { req: true, min: 1, max: 99 });
  c.date("startDate", { req: true });
  c.date("endDate");
  c.date("lastGeneratedFor");
  c.bool("paused", { req: true });
  c.timestamp("createdAt", { req: true });
  if (o.frequency === "weekly") {
    const w = o.weekdays;
    if (!Array.isArray(w) || w.length === 0 || w.some((d) => !(C.WEEKDAYS as readonly string[]).includes(d)) || new Set(w).size !== w.length)
      c.error("weekdays", "a weekly rule needs weekdays: a non-empty list of distinct days from " + C.WEEKDAYS.join(", "));
  } else if (c.has("weekdays")) c.error("weekdays", "weekdays is only for weekly rules");
  if (o.frequency === "monthly") c.int("dayOfMonth", { req: true, min: 1, max: 31 });
  else if (c.has("dayOfMonth")) c.error("dayOfMonth", "dayOfMonth is only for monthly rules");
  if (C.isValidDate(o.startDate) && C.isValidDate(o.endDate) && (o.endDate as string) < (o.startDate as string)) c.error("endDate", "endDate is before startDate");
  if (C.isValidDate(o.startDate) && C.isValidDate(o.lastGeneratedFor) && (o.lastGeneratedFor as string) < (o.startDate as string)) c.error("lastGeneratedFor", "lastGeneratedFor is before startDate");
  c.noNull(Object.keys(o));
  c.unknownKeys(["id", "task", "frequency", "interval", "weekdays", "dayOfMonth", "startDate", "endDate", "paused", "lastGeneratedFor", "createdAt"]);
}

function checkDayState(c: Check, date: string) {
  const o = c.obj;
  c.date("date", { req: true });
  if (C.isValidDate(o.date) && o.date !== date) c.error("folder-date", "date " + o.date + " does not match its folder (" + date + ")");
  if (c.required("focus")) {
    const f = o.focus;
    if (!isObj(f)) c.error("type", "focus must be an object");
    else {
      const fc = new Check(c.path, f, []);
      fc.int("completed", { req: true, min: 0, max: 200 });
      if (!fc.ok) c.error("focus", "focus.completed must be a whole number 0-200");
      if (f.session !== undefined) {
        const s = f.session;
        const ok = isObj(s) && (C.FOCUS_PHASES as readonly string[]).includes(s.phase as string) && C.isValidTimestamp(s.startedAt)
          && (s.endsAt === undefined || C.isValidTimestamp(s.endsAt))
          && (s.pausedRemainingSeconds === undefined || (Number.isInteger(s.pausedRemainingSeconds) && (s.pausedRemainingSeconds as number) >= 0))
          && ((s.endsAt === undefined) !== (s.pausedRemainingSeconds === undefined));
        if (!ok) c.error("focus-session", "focus.session needs phase, startedAt, and exactly one of endsAt (running) or pausedRemainingSeconds (paused)");
      }
    }
  }
  if (c.required("shutdown")) {
    const s = o.shutdown;
    if (!isObj(s)) c.error("type", "shutdown must be an object");
    else {
      const keys = ["reviewRisks", "dayLog", "breadcrumbs"];
      const cl = s.checklist;
      if (!isObj(cl) || keys.some((k) => typeof cl[k] !== "boolean") || (cl.promoteTasks !== undefined && typeof cl.promoteTasks !== "boolean")) c.error("shutdown-checklist", "shutdown.checklist needs " + keys.join(", ") + " as true or false");
      if (s.step !== undefined && !(Number.isInteger(s.step) && (s.step as number) >= 1 && (s.step as number) <= 4)) c.error("shutdown-step", "shutdown.step must be 1-3 (4 is accepted from older versions)");
      for (const k of ["completedAt", "promptedAt"]) if (s[k] !== undefined && !C.isValidTimestamp(s[k])) c.error("timestamp", "shutdown." + k + " must be a UTC timestamp");
      for (const k of ["reviewed", "promoted"]) if (s[k] !== undefined && (!Array.isArray(s[k]) || (s[k] as unknown[]).some((x) => typeof x !== "string" || !C.ID_PATTERNS.task.test(x)))) c.error("shutdown-ids", "shutdown." + k + " must be a list of task ids");
    }
  }
  c.timestamp("updatedAt", { req: true });
  c.unknownKeys(["date", "focus", "shutdown", "updatedAt"]);
}

// ---------- single-item and reference validation ----------

/** Validates the structure and field rules of a single parsed item object. */
export function validateObject(kind: ItemKind, obj: Record<string, unknown>, path: string, fileOrDate: string): Problem[] {
  const problems: Problem[] = [];
  const c = new Check(path, obj, problems);
  switch (kind) {
    case "config": checkConfig(c); break;
    case "schedule": checkSchedule(c); break;
    case "person": checkSlugItem(c, fileOrDate, (x) => { x.string("role", { max: 120, singleLine: true }); x.string("notes", { max: 20000 }); x.color("color"); }, ["role", "notes", "color"]); break;
    case "initiative": checkSlugItem(c, fileOrDate, (x) => { x.bool("active", { req: true }); x.string("description", { max: 500 }); x.color("color"); x.date("due"); }, ["active", "description", "color", "due"]); break;
    case "project": checkSlugItem(c, fileOrDate, (x) => { x.color("color"); }, ["color"]); break;
    case "task": checkTask(c, fileOrDate); break;
    case "rule": checkRule(c, fileOrDate); break;
    case "day-state": checkDayState(c, fileOrDate); break;
  }
  return problems;
}

function checkRef(problems: Problem[], path: string, kind: string, value: unknown, set: Set<string>, field: string) {
  if (value === undefined) return;
  if (!set.has(value as string)) problems.push({ path, rule: "reference", message: field + ": no " + kind + " " + value, severity: "error" });
}

function checkListRefs(problems: Problem[], path: string, list: unknown, set: Set<string>, field: string) {
  if (!Array.isArray(list)) return;
  for (const s of list) checkRef(problems, path, "person", s, set, field);
}

/** Checks cross-references for a single item against known existing entity sets. */
export function validateReferences(kind: ItemKind, obj: Record<string, unknown>, path: string, exists: ExistsSets): Problem[] {
  const problems: Problem[] = [];
  if (kind === "task") {
    checkRef(problems, path, "project", obj.project, exists.projects, "project");
    checkRef(problems, path, "initiative", obj.initiative, exists.initiatives, "initiative");
    checkRef(problems, path, "person", obj.waitingOn, exists.people, "waitingOn");
    checkListRefs(problems, path, obj.people, exists.people, "people");
    if (Array.isArray(obj.dependsOn)) {
      for (const depId of obj.dependsOn) {
        checkRef(problems, path, "task", depId, exists.tasks, "dependsOn");
      }
    }
    if (obj.recurringId !== undefined && !exists.rules.has(obj.recurringId as string)) {
      problems.push({ path, rule: "reference", message: "recurringId: no rule " + obj.recurringId + " (kept; the rule may have been deleted)", severity: "warning" });
    }
  } else if (kind === "rule" && isObj(obj.task)) {
    const tt = obj.task;
    checkRef(problems, path, "project", tt.project, exists.projects, "task.project");
    checkRef(problems, path, "initiative", tt.initiative, exists.initiatives, "task.initiative");
    checkListRefs(problems, path, tt.people, exists.people, "task.people");
  }
  return problems;
}

function findCyclePath(startId: string, getDeps: (id: string) => readonly string[] | undefined): string[] | null {
  const visited = new Set<string>();
  const path: string[] = [startId];

  const dfs = (current: string): boolean => {
    const deps = getDeps(current);
    if (!deps) return false;
    for (const dep of deps) {
      if (dep === startId) {
        path.push(dep);
        return true;
      }
      if (!visited.has(dep)) {
        visited.add(dep);
        path.push(dep);
        if (dfs(dep)) return true;
        path.pop();
      }
    }
    return false;
  };

  return dfs(startId) ? path : null;
}

/**
 * Checks whether setting `dependsOn` on `taskId` would introduce a dependency cycle.
 * Returns the cycle path (e.g. `["t-aaaaaa", "t-bbbbbb", "t-aaaaaa"]`) or `null` if acyclic.
 */
export function wouldCreateDependencyCycle(
  taskId: string,
  dependsOn: readonly string[],
  tasks: ReadonlyMap<string, { dependsOn?: readonly string[] }>,
): string[] | null {
  return findCyclePath(taskId, (id) => {
    if (id === taskId) return dependsOn;
    const t = tasks.get(id);
    return t && Array.isArray(t.dependsOn) ? t.dependsOn : undefined;
  });
}

/** Checks a map of tasks for circular `dependsOn` chains and returns one error per cyclic task. */
export function validateDependencyCycles(tasks: ReadonlyMap<string, Obj>): Problem[] {
  const problems: Problem[] = [];
  const getDeps = (id: string): readonly string[] | undefined => {
    const t = tasks.get(id);
    return t && Array.isArray(t.dependsOn) ? (t.dependsOn as string[]) : undefined;
  };
  for (const id of tasks.keys()) {
    const deps = getDeps(id);
    if (!deps || deps.length === 0) continue;
    const cycle = findCyclePath(id, getDeps);
    if (cycle) {
      problems.push({
        path: "tasks/" + id + ".json",
        rule: "dependency-cycle",
        message: "dependsOn forms a circular dependency: " + cycle.join(" -> "),
        severity: "error",
      });
    }
  }
  return problems;
}

// ---------- tree walk ----------

function walkJournal(root: string, t: Tree, problems: Problem[]) {
  const base = join(root, "journal");
  if (!existsSync(base)) return;
  const dirs = (p: string) => readdirSync(p).filter((n) => !n.startsWith(".") && statSync(join(p, n)).isDirectory()).sort();
  for (const y of dirs(base)) for (const m of dirs(join(base, y))) for (const d of dirs(join(base, y, m))) {
    const date = y + "-" + m + "-" + d;
    const rel = "journal/" + y + "/" + m + "/" + d;
    if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(m) || !/^\d{2}$/.test(d) || !C.isValidDate(date)) {
      problems.push({ path: rel, rule: "folder-date", message: "journal folders must be YYYY/MM/DD of a real date", severity: "error" });
      continue;
    }
    for (const f of readdirSync(join(base, y, m, d)).sort()) {
      if (f.startsWith(".")) continue;
      const frel = rel + "/" + f;
      if ((C.LEGACY_DAY_FILES as readonly string[]).includes(f)) continue;
      if (!(C.DAY_FILES as readonly string[]).includes(f)) { problems.push({ path: frel, rule: "unknown-file", message: "not a journal file (" + C.DAY_FILES.join(", ") + ")", severity: "warning" }); continue; }
      t.filesChecked++;
      if (f === "day-log.md") { const text = readText(root, frel, problems); if (text !== undefined) t.dayLogs.set(date, text); continue; }
      const obj = parseJsonFile(root, frel, problems);
      if (!obj) continue;
      const probs = validateObject("day-state", obj, frel, date);
      problems.push(...probs);
      if (!hasErrors(probs)) t.dayStates.set(date, obj);
    }
  }
}

export function checkTree(root: string): Tree {
  const problems: Problem[] = [];
  const t: Tree = { root, people: new Map(), initiatives: new Map(), projects: new Map(), tasks: new Map(), rules: new Map(), dayStates: new Map(), dayLogs: new Map(), taskNotes: new Map(), problems, filesChecked: 0 };
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    problems.push({ path: ".", rule: "io", message: "data folder not found: " + root, severity: "error" });
    return t;
  }
  // config.json and schedule.json
  if (!existsSync(join(root, "config.json"))) problems.push({ path: "config.json", rule: "missing", message: "config.json is missing; this is not an InTheLoop data folder yet", severity: "error" });
  else {
    t.filesChecked++;
    const o = parseJsonFile(root, "config.json", problems);
    if (o) {
      const probs = validateObject("config", o, "config.json", "config.json");
      problems.push(...probs);
      if (!hasErrors(probs)) t.config = o;
    }
  }
  if (!existsSync(join(root, "schedule.json"))) problems.push({ path: "schedule.json", rule: "missing", message: "schedule.json is missing; the app creates the default day template", severity: "warning" });
  else {
    t.filesChecked++;
    const o = parseJsonFile(root, "schedule.json", problems);
    if (o) {
      const probs = validateObject("schedule", o, "schedule.json", "schedule.json");
      problems.push(...probs);
      if (!hasErrors(probs)) t.schedule = o;
    }
  }
  // item folders
  const kinds: [string, ItemKind, Map<string, Obj>, string][] = [
    ["people", "person", t.people, "slug"],
    ["initiatives", "initiative", t.initiatives, "slug"],
    ["projects", "project", t.projects, "slug"],
    ["tasks", "task", t.tasks, "id"],
    ["rules", "rule", t.rules, "id"],
  ];
  const exists: ExistsSets = {
    people: new Set(),
    initiatives: new Set(),
    projects: new Set(),
    tasks: new Set(),
    rules: new Set(),
  };
  for (const [folder, kind, map, key] of kinds) {
    const dir = join(root, folder);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      if (f.startsWith(".")) continue;
      const rel = folder + "/" + f;
      if (folder === "tasks" && f.endsWith(".md")) continue; // handled below
      if (!f.endsWith(".json")) { problems.push({ path: rel, rule: "unknown-file", message: "unexpected file in " + folder + "/", severity: "warning" }); continue; }
      if (folder in exists) exists[folder as keyof ExistsSets].add(f.slice(0, -5));
      t.filesChecked++;
      const obj = parseJsonFile(root, rel, problems);
      if (!obj) continue;
      const probs = validateObject(kind, obj, rel, f);
      problems.push(...probs);
      if (!hasErrors(probs)) map.set(obj[key] as string, obj);
    }
  }
  // task notes
  const tdir = join(root, "tasks");
  if (existsSync(tdir)) for (const f of readdirSync(tdir).filter((f) => f.endsWith(".md")).sort()) {
    const id = f.slice(0, -3);
    const rel = "tasks/" + f;
    t.filesChecked++;
    if (!C.ID_PATTERNS.task.test(id)) { problems.push({ path: rel, rule: "file-name", message: "task notes must be named <task id>.md", severity: "warning" }); continue; }
    if (!exists.tasks.has(id)) problems.push({ path: rel, rule: "orphan-note", message: "no task " + id + ".json for this note", severity: "warning" });
    const text = readText(root, rel, problems);
    if (text !== undefined) t.taskNotes.set(id, text);
  }
  walkJournal(root, t, problems);

  // ---------- cross-references (files that exist count, even if invalid) ----------
  const checkRefs = (kind: ItemKind, map: Map<string, Obj>, prefix: string) => {
    for (const [key, item] of map) {
      const probs = validateReferences(kind, item, prefix + key + ".json", exists);
      problems.push(...probs);
      if (hasErrors(probs)) map.delete(key);
    }
  };
  checkRefs("project", t.projects, "projects/");
  checkRefs("task", t.tasks, "tasks/");
  const cycleProblems = validateDependencyCycles(t.tasks);
  problems.push(...cycleProblems);
  for (const p of cycleProblems) {
    if (p.severity === "error" && p.path.startsWith("tasks/") && p.path.endsWith(".json")) {
      t.tasks.delete(p.path.slice(6, -5));
    }
  }
  checkRefs("rule", t.rules, "rules/");
  return t;
}

export function summarize(t: Tree): { errors: number; warnings: number } {
  return { errors: t.problems.filter((p) => p.severity === "error").length, warnings: t.problems.filter((p) => p.severity === "warning").length };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const root = args.find((a) => !a.startsWith("--"));
  if (!root) { console.error("usage: bun validate.ts <data folder> [--json]"); process.exit(2); }
  const t = checkTree(root);
  const s = summarize(t);
  if (json) console.log(JSON.stringify({ filesChecked: t.filesChecked, ...s, problems: t.problems }, null, 2));
  else {
    for (const p of t.problems) console.log(p.path + ": [" + p.severity + "] " + p.rule + ": " + p.message);
    console.log(t.filesChecked + " files checked, " + s.errors + " errors, " + s.warnings + " warnings");
  }
  process.exit(s.errors > 0 ? 1 : 0);
}
