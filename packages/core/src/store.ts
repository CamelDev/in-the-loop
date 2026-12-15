import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import writeFileAtomic from "write-file-atomic";
import {
  DAY_FILES,
  LEGACY_DAY_FILES,
  ID_FOLDER,
  ID_PATTERNS,
  journalDir,
  newId,
  nowTimestamp,
  RESERVED_SLUGS,
  SCHEMA_VERSION,
  SLUG_MAX,
  SLUG_RE,
  canonicalJson,
  isValidDate,
  type IdKind,
} from "./common.ts";
import {
  InTheLoopError,
  type BlockedIntent,
  type Config,
  type DayState,
  type Initiative,
  type IntentRecord,
  type IntentStep,
  type MarkdownDoc,
  type Person,
  type Project,
  type RepeatRule,
  type Schedule,
  type Task,
  type TaskStatus,
  type WithEtag,
} from "./types.ts";
import { planProjectMigration, type MigrationFile } from "./migrate.ts";
import {
  parseJsonText,
  validateDependencyCycles,
  validateObject,
  validateReferences,
  type ExistsSets,
  type ItemKind,
  type Problem,
} from "./validate.ts";

export interface StoreOptions {
  onAfterIntentStep?: (stepIndex: number, step: IntentStep) => void;
}

export interface StoreIndex {
  config?: WithEtag<Config>;
  schedule?: WithEtag<Schedule>;
  people: Map<string, WithEtag<Person>>;
  initiatives: Map<string, WithEtag<Initiative>>;
  projects: Map<string, WithEtag<Project>>;
  tasks: Map<string, WithEtag<Task>>;
  rules: Map<string, WithEtag<RepeatRule>>;
  dayStates: Map<string, WithEtag<DayState>>;
  taskNotes: Map<string, MarkdownDoc>;
  dayLogs: Map<string, MarkdownDoc>;
  etags: Map<string, string>;
}

type Obj = Record<string, unknown>;

const KNOWN_KEYS: Record<ItemKind, Set<string>> = {
  config: new Set(["schemaVersion", "timezone", "displayName"]),
  schedule: new Set(["blocks", "focusTimer", "notifications", "workdays"]),
  person: new Set(["slug", "name", "createdAt", "archived", "role", "notes"]),
  initiative: new Set(["slug", "name", "createdAt", "archived", "description", "due"]),
  project: new Set(["slug", "name", "createdAt", "archived", "color"]),
  task: new Set([
    "id",
    "title",
    "status",
    "priority",
    "risk",
    "blocked",
    "archived",
    "rank",
    "people",
    "subtasks",
    "createdAt",
    "due",
    "dependsOn",
    "external",
    "links",
    "project",
    "initiative",
    "waitingOn",
    "completedAt",
    "recurringId",
    "source",
  ]),
  rule: new Set([
    "id",
    "task",
    "frequency",
    "interval",
    "weekdays",
    "dayOfMonth",
    "startDate",
    "endDate",
    "paused",
    "lastGeneratedFor",
    "createdAt",
  ]),
  "day-state": new Set(["date", "focus", "shutdown", "updatedAt"]),
};

const FOLDER_KINDS: readonly {
  folder: keyof ExistsSets;
  kind: ItemKind;
  keyField: "slug" | "id";
}[] = [
  { folder: "people", kind: "person", keyField: "slug" },
  { folder: "initiatives", kind: "initiative", keyField: "slug" },
  { folder: "projects", kind: "project", keyField: "slug" },
  { folder: "tasks", kind: "task", keyField: "id" },
  { folder: "rules", kind: "rule", keyField: "id" },
];

const RETRY_ATTEMPTS = 5;
const RETRY_DELAY_MS = 50;

function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function hasErrorProblem(problems: Problem[]): boolean {
  return problems.some((p) => p.severity === "error");
}

function formatErrorProblems(problems: Problem[]): string {
  return problems
    .filter((p) => p.severity === "error")
    .map((p) => `${p.rule}: ${p.message}`)
    .join("; ");
}

function stripUndefined(obj: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = structuredClone(v);
  }
  return out;
}

function mergeUnknownKeys(kind: ItemKind, existingObj: Obj, newObj: Obj): Obj {
  const known = KNOWN_KEYS[kind];
  const merged: Obj = {};
  for (const [k, v] of Object.entries(existingObj)) {
    if (!known.has(k) && newObj[k] === undefined && v !== undefined) {
      merged[k] = structuredClone(v);
    }
  }
  for (const [k, v] of Object.entries(newObj)) {
    if (v !== undefined) merged[k] = structuredClone(v);
  }
  return merged;
}

async function withWindowsRetry<T>(fn: () => T): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    try {
      return fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === "EPERM" || code === "EBUSY") && attempt < RETRY_ATTEMPTS) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function wrapIoError(err: unknown, relPath: string, action: string): never {
  if (err instanceof InTheLoopError) throw err;
  const msg = err instanceof Error ? err.message : String(err);
  throw new InTheLoopError("io", `Failed to ${action} ${relPath}: ${msg}`, { path: relPath });
}

function assertValidSlug(slug: unknown, label: string): asserts slug is string {
  if (
    typeof slug !== "string" ||
    !SLUG_RE.test(slug) ||
    slug.length > SLUG_MAX ||
    RESERVED_SLUGS.has(slug)
  ) {
    throw new InTheLoopError("invalid", `${label} slug is invalid: ${String(slug)}`);
  }
}

function assertValidId(kind: IdKind, id: unknown): asserts id is string {
  if (typeof id !== "string" || !ID_PATTERNS[kind].test(id)) {
    throw new InTheLoopError("invalid", `${kind} id is invalid: ${String(id)}`);
  }
}

function assertValidDate(date: unknown): asserts date is string {
  if (!isValidDate(date)) {
    throw new InTheLoopError("invalid", `date is invalid: ${String(date)}`);
  }
}

function normalizeRelPath(root: string, relPath: string): string {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.includes("\0")) {
    throw new InTheLoopError("invalid", `Invalid path: ${String(relPath)}`, { path: relPath });
  }
  const normalized = relPath.replace(/\\/g, "/");
  if (
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.startsWith(".intheloop/") ||
    normalized === ".intheloop" ||
    normalized.startsWith(".git/") ||
    normalized === ".git"
  ) {
    throw new InTheLoopError("invalid", `Disallowed path: ${relPath}`, { path: relPath });
  }
  const parts = normalized.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new InTheLoopError("invalid", `Invalid path segments: ${relPath}`, { path: relPath });
  }
  const absRoot = resolve(root);
  const absTarget = resolve(absRoot, normalized);
  if (!absTarget.startsWith(absRoot + sep)) {
    throw new InTheLoopError("invalid", `Path escapes root: ${relPath}`, { path: relPath });
  }
  return normalized;
}

type ClassifiedPath =
  | { category: "config" }
  | { category: "schedule" }
  | { category: "entity"; folder: string; kind: ItemKind; keyField: "slug" | "id"; key: string; file: string }
  | { category: "task-note"; id: string; validId: boolean }
  | { category: "day-state"; date: string }
  | { category: "day-log"; date: string }
  | { category: "unknown-in-folder"; folder: string }
  | { category: "unknown-root" };

function classifyRelPath(relPath: string): ClassifiedPath {
  if (relPath === "config.json") return { category: "config" };
  if (relPath === "schedule.json") return { category: "schedule" };

  const parts = relPath.split("/");
  if (parts.length === 2) {
    const [folder, file] = parts;
    if (folder === "tasks" && file.endsWith(".md")) {
      const id = file.slice(0, -3);
      return { category: "task-note", id, validId: ID_PATTERNS.task.test(id) };
    }
    const fk = FOLDER_KINDS.find((entry) => entry.folder === folder);
    if (fk) {
      if (file.endsWith(".json")) {
        return {
          category: "entity",
          folder,
          kind: fk.kind,
          keyField: fk.keyField,
          key: file.slice(0, -5),
          file,
        };
      }
      return { category: "unknown-in-folder", folder };
    }
  }

  if (parts[0] === "journal" && parts.length === 5) {
    const [, y, m, d, file] = parts;
    const date = `${y}-${m}-${d}`;
    if (/^\d{4}$/.test(y) && /^\d{2}$/.test(m) && /^\d{2}$/.test(d) && isValidDate(date)) {
      if (file === "day-log.md") return { category: "day-log", date };
      if (file === "day-state.json") return { category: "day-state", date };
      if ((LEGACY_DAY_FILES as readonly string[]).includes(file)) return { category: "unknown-root" };
      return { category: "unknown-in-folder", folder: `journal/${y}/${m}/${d}` };
    }
  }

  return { category: "unknown-root" };
}

function cloneMap<V>(src: Map<string, V>): Map<string, V> {
  const out = new Map<string, V>();
  for (const [k, v] of src) out.set(k, structuredClone(v));
  return out;
}

/**
 * Local file-backed store for an InTheLoop data folder.
 * Owns loading, validation, SHA-256 etags, atomic writes, and intent-log recovery.
 */
export class DataStore {
  private readonly root: string;
  private readonly options: StoreOptions;
  private readonly locks = new Map<string, Promise<void>>();

  private readOnly = false;
  private blockedIntents: BlockedIntent[] = [];

  // Raw single-file-valid records (before cross-reference filtering)
  private rawConfig?: WithEtag<Obj>;
  private rawSchedule?: WithEtag<Obj>;
  private rawPeople = new Map<string, WithEtag<Obj>>();
  private rawInitiatives = new Map<string, WithEtag<Obj>>();
  private rawProjects = new Map<string, WithEtag<Obj>>();
  private rawTasks = new Map<string, WithEtag<Obj>>();
  private rawRules = new Map<string, WithEtag<Obj>>();
  private rawDayStates = new Map<string, WithEtag<Obj>>();

  // Existing entity filenames (<key>.json) per folder, even if file had schema errors
  private exists: ExistsSets = {
    people: new Set(),
    initiatives: new Set(),
    projects: new Set(),
    tasks: new Set(),
    rules: new Set(),
  };

  // Single-file problems keyed by relPath
  private fileProblems = new Map<string, Problem[]>();
  // Combined problems (single-file + cross-reference)
  private problems: Problem[] = [];

  // Active validated index
  private config?: WithEtag<Config>;
  private schedule?: WithEtag<Schedule>;
  private people = new Map<string, WithEtag<Person>>();
  private initiatives = new Map<string, WithEtag<Initiative>>();
  private projects = new Map<string, WithEtag<Project>>();
  private tasks = new Map<string, WithEtag<Task>>();
  private rules = new Map<string, WithEtag<RepeatRule>>();
  private dayStates = new Map<string, WithEtag<DayState>>();
  private taskNotes = new Map<string, MarkdownDoc>();
  private dayLogs = new Map<string, MarkdownDoc>();
  private etags = new Map<string, string>();

  // Secondary indexes
  private tasksByProject = new Map<string, Task[]>();
  private tasksByInitiative = new Map<string, Task[]>();
  private tasksByPerson = new Map<string, Task[]>();
  private tasksByStatus = new Map<TaskStatus, Task[]>();
  private tasksByDue = new Map<string, Task[]>();
  private tasksByRecurringId = new Map<string, Task[]>();

  private constructor(root: string, options: StoreOptions = {}) {
    this.root = root;
    this.options = options;
  }

  /** Opens a data folder, replays any pending intents, and builds the in-memory index. */
  static async open(root: string, options: StoreOptions = {}): Promise<DataStore> {
    const store = new DataStore(root, options);
    store.readOnly = store.detectReadOnlyOnDisk();
    if (!store.readOnly) {
      await store.replayPendingIntentsInternal(false);
      store.migrateProjects();
    }
    store.loadAll();
    return store;
  }

  /**
   * Brings an older folder up to "a project has no initiative" (see migrate.ts). Each file is written atomically
   * and the plan is recomputed on every open, so an interrupted run simply finishes next time.
   */
  private migrateProjects(): void {
    const files: MigrationFile[] = [];
    for (const folder of ["projects", "tasks", "rules"]) {
      const dir = join(this.root, folder);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).sort()) {
        if (!f.endsWith(".json")) continue;
        try {
          let text = readFileSync(join(dir, f), "utf8");
          if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
          const obj = JSON.parse(text);
          if (obj && typeof obj === "object" && !Array.isArray(obj)) files.push({ path: `${folder}/${f}`, obj });
        } catch {
          // A file that does not parse is reported by validation; leave it alone.
        }
      }
    }
    // Project files go last, so an interruption never loses an initiative.
    const rank = (w: { path: string }) => (w.path.startsWith("projects/") ? 1 : 0);
    const writes = planProjectMigration(files).sort((a, b) => rank(a) - rank(b));
    for (const w of writes) {
      mkdirSync(dirname(join(this.root, w.path)), { recursive: true });
      writeFileAtomic.sync(join(this.root, w.path), w.content, { encoding: "utf8" });
    }
  }

  // ---------- metadata & getters ----------

  getRoot(): string {
    return this.root;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getProblems(): Problem[] {
    return structuredClone(this.problems);
  }

  getBlockedIntents(): BlockedIntent[] {
    return structuredClone(this.blockedIntents);
  }

  getIndex(): StoreIndex {
    return {
      config: this.config ? structuredClone(this.config) : undefined,
      schedule: this.schedule ? structuredClone(this.schedule) : undefined,
      people: cloneMap(this.people),
      initiatives: cloneMap(this.initiatives),
      projects: cloneMap(this.projects),
      tasks: cloneMap(this.tasks),
      rules: cloneMap(this.rules),
      dayStates: cloneMap(this.dayStates),
      taskNotes: cloneMap(this.taskNotes),
      dayLogs: cloneMap(this.dayLogs),
      etags: new Map(this.etags),
    };
  }

  getConfig(): WithEtag<Config> | undefined {
    return this.config ? structuredClone(this.config) : undefined;
  }

  getSchedule(): WithEtag<Schedule> | undefined {
    return this.schedule ? structuredClone(this.schedule) : undefined;
  }

  getPerson(slug: string): WithEtag<Person> | undefined {
    const item = this.people.get(slug);
    return item ? structuredClone(item) : undefined;
  }

  listPeople(): WithEtag<Person>[] {
    return Array.from(this.people.values(), (x) => structuredClone(x));
  }

  getInitiative(slug: string): WithEtag<Initiative> | undefined {
    const item = this.initiatives.get(slug);
    return item ? structuredClone(item) : undefined;
  }

  listInitiatives(): WithEtag<Initiative>[] {
    return Array.from(this.initiatives.values(), (x) => structuredClone(x));
  }

  getProject(slug: string): WithEtag<Project> | undefined {
    const item = this.projects.get(slug);
    return item ? structuredClone(item) : undefined;
  }

  listProjects(): WithEtag<Project>[] {
    return Array.from(this.projects.values(), (x) => structuredClone(x));
  }

  getTask(id: string): WithEtag<Task> | undefined {
    const item = this.tasks.get(id);
    return item ? structuredClone(item) : undefined;
  }

  listTasks(): WithEtag<Task>[] {
    return Array.from(this.tasks.values(), (x) => structuredClone(x));
  }

  getRule(id: string): WithEtag<RepeatRule> | undefined {
    const item = this.rules.get(id);
    return item ? structuredClone(item) : undefined;
  }

  listRules(): WithEtag<RepeatRule>[] {
    return Array.from(this.rules.values(), (x) => structuredClone(x));
  }

  getDayState(date: string): WithEtag<DayState> | undefined {
    const item = this.dayStates.get(date);
    return item ? structuredClone(item) : undefined;
  }

  getTaskNote(id: string): MarkdownDoc {
    assertValidId("task", id);
    const doc = this.taskNotes.get(id);
    return doc ? structuredClone(doc) : { text: "", exists: false };
  }

  getDayLog(date: string): MarkdownDoc {
    assertValidDate(date);
    const doc = this.dayLogs.get(date);
    return doc ? structuredClone(doc) : { text: "", exists: false };
  }

  // ---------- secondary index lookups ----------

  byProject(slug: string): { tasks: Task[] } {
    return {
      tasks: structuredClone(this.tasksByProject.get(slug) ?? []),
    };
  }

  byInitiative(slug: string): { tasks: Task[] } {
    return {
      tasks: structuredClone(this.tasksByInitiative.get(slug) ?? []),
    };
  }

  byPerson(slug: string): { tasks: Task[] } {
    return {
      tasks: structuredClone(this.tasksByPerson.get(slug) ?? []),
    };
  }

  byStatus(status: TaskStatus): Task[] {
    return structuredClone(this.tasksByStatus.get(status) ?? []);
  }

  byDue(date: string): Task[] {
    return structuredClone(this.tasksByDue.get(date) ?? []);
  }

  byRecurringId(ruleId: string): Task[] {
    return structuredClone(this.tasksByRecurringId.get(ruleId) ?? []);
  }

  // ---------- write operations ----------

  async saveConfig(config: Config, etag?: string): Promise<WithEtag<Config>> {
    return this.saveJsonFile<Config>("config", "config.json", "config.json", config, etag);
  }

  async saveSchedule(schedule: Schedule, etag?: string): Promise<WithEtag<Schedule>> {
    return this.saveJsonFile<Schedule>("schedule", "schedule.json", "schedule.json", schedule, etag);
  }

  async createPerson(input: Person): Promise<WithEtag<Person>> {
    assertValidSlug(input.slug, "person");
    const relPath = `people/${input.slug}.json`;
    return this.createSlugItem<Person>("person", relPath, `${input.slug}.json`, input);
  }

  async updatePerson(slug: string, data: Person, etag: string): Promise<WithEtag<Person>> {
    assertValidSlug(slug, "person");
    const relPath = `people/${slug}.json`;
    return this.updateJsonItem<Person>("person", relPath, `${slug}.json`, data, etag);
  }

  async createInitiative(input: Initiative): Promise<WithEtag<Initiative>> {
    assertValidSlug(input.slug, "initiative");
    const relPath = `initiatives/${input.slug}.json`;
    return this.createSlugItem<Initiative>("initiative", relPath, `${input.slug}.json`, input);
  }

  async updateInitiative(
    slug: string,
    data: Initiative,
    etag: string,
  ): Promise<WithEtag<Initiative>> {
    assertValidSlug(slug, "initiative");
    const relPath = `initiatives/${slug}.json`;
    return this.updateJsonItem<Initiative>("initiative", relPath, `${slug}.json`, data, etag);
  }

  async createProject(input: Project): Promise<WithEtag<Project>> {
    assertValidSlug(input.slug, "project");
    const relPath = `projects/${input.slug}.json`;
    return this.createSlugItem<Project>("project", relPath, `${input.slug}.json`, input);
  }

  async updateProject(slug: string, data: Project, etag: string): Promise<WithEtag<Project>> {
    assertValidSlug(slug, "project");
    const relPath = `projects/${slug}.json`;
    return this.updateJsonItem<Project>("project", relPath, `${slug}.json`, data, etag);
  }

  async createTask(input: Omit<Task, "id"> & { id?: string }): Promise<WithEtag<Task>> {
    return this.createIdItem<Task>("task", input);
  }

  async updateTask(id: string, data: Task, etag: string): Promise<WithEtag<Task>> {
    assertValidId("task", id);
    const relPath = `tasks/${id}.json`;
    return this.updateJsonItem<Task>("task", relPath, `${id}.json`, data, etag);
  }

  async saveTaskNote(id: string, text: string, etag?: string): Promise<MarkdownDoc> {
    assertValidId("task", id);
    return this.saveMarkdown(`tasks/${id}.md`, text, etag);
  }

  async createRule(input: Omit<RepeatRule, "id"> & { id?: string }): Promise<WithEtag<RepeatRule>> {
    return this.createIdItem<RepeatRule>("rule", input);
  }

  async updateRule(id: string, data: RepeatRule, etag: string): Promise<WithEtag<RepeatRule>> {
    assertValidId("rule", id);
    const relPath = `rules/${id}.json`;
    return this.updateJsonItem<RepeatRule>("rule", relPath, `${id}.json`, data, etag);
  }

  async saveDayState(date: string, state: DayState, etag?: string): Promise<WithEtag<DayState>> {
    assertValidDate(date);
    const relPath = `${journalDir(date)}/day-state.json`;
    return this.saveJsonFile<DayState>("day-state", relPath, date, state, etag);
  }

  async saveDayLog(date: string, text: string, etag?: string): Promise<MarkdownDoc> {
    assertValidDate(date);
    return this.saveMarkdown(`${journalDir(date)}/day-log.md`, text, etag);
  }

  // ---------- formatting, reload, revalidation ----------

  async fixFormat(relPath: string): Promise<void> {
    this.assertWritable();
    const norm = normalizeRelPath(this.root, relPath);
    if (!norm.endsWith(".json")) {
      throw new InTheLoopError("invalid", `fixFormat requires a .json file: ${relPath}`, { path: norm });
    }
    await this.withPathLock(norm, async () => {
      await this.replayPendingIntentsForPath(norm);
      this.assertNotBlocked(norm);
      const absPath = join(this.root, norm);
      if (!existsSync(absPath)) {
        throw new InTheLoopError("not_found", `File not found: ${norm}`, { path: norm });
      }
      let text: string;
      try {
        text = readFileSync(absPath, "utf8");
      } catch (err) {
        wrapIoError(err, norm, "read");
      }
      const parsed = parseJsonText(norm, text);
      if (!parsed.obj) {
        throw new InTheLoopError("invalid", `Cannot fix formatting of invalid JSON: ${norm}`, {
          path: norm,
        });
      }
      const canon = canonicalJson(parsed.obj);
      await this.atomicWrite(absPath, norm, canon);
      this.reloadPathSync(norm);
      this.revalidate();
    });
  }

  /**
   * Gives an orphaned task or repeat rule (one whose file has no `project`) the chosen project. Only a task or rule
   * file that has no project is touched, and the project must exist. The file does not load until it has one, so this
   * works on the file itself rather than on the index.
   */
  async assignProject(relPath: string, projectSlug: string): Promise<void> {
    this.assertWritable();
    const norm = normalizeRelPath(this.root, relPath);
    const isTask = /^tasks\/t-[a-z0-9]{6}\.json$/.test(norm);
    const isRule = /^rules\/r-[a-z0-9]{6}\.json$/.test(norm);
    if (!isTask && !isRule) {
      throw new InTheLoopError("invalid", `assignProject needs a task or repeat rule file: ${relPath}`, { path: norm });
    }
    if (!this.projects.has(projectSlug)) {
      throw new InTheLoopError("invalid", `project: no project ${projectSlug}`, { path: norm });
    }
    await this.withPathLock(norm, async () => {
      await this.replayPendingIntentsForPath(norm);
      this.assertNotBlocked(norm);
      const absPath = join(this.root, norm);
      if (!existsSync(absPath)) {
        throw new InTheLoopError("not_found", `File not found: ${norm}`, { path: norm });
      }
      let text: string;
      try {
        text = readFileSync(absPath, "utf8");
      } catch (err) {
        wrapIoError(err, norm, "read");
      }
      const parsed = parseJsonText(norm, text);
      if (!parsed.obj) {
        throw new InTheLoopError("invalid", `Cannot read invalid JSON: ${norm}`, { path: norm });
      }
      const next: Obj = { ...parsed.obj };
      const holder: Obj | undefined = isRule ? (next.task as Obj | undefined) : next;
      if (!holder || typeof holder !== "object" || holder.project !== undefined) {
        throw new InTheLoopError("invalid", `${norm} already has a project`, { path: norm });
      }
      const withProject = { ...holder, project: projectSlug };
      const out = isRule ? { ...next, task: withProject } : withProject;
      const problems = validateObject(isRule ? "rule" : "task", out, norm, norm.split("/")[1]!);
      if (hasErrorProblem(problems)) {
        throw new InTheLoopError("invalid", formatErrorProblems(problems), { path: norm });
      }
      await this.atomicWrite(absPath, norm, canonicalJson(out));
      this.reloadPathSync(norm);
      this.revalidate();
    });
  }

  async reloadPath(
    relPath: string,
  ): Promise<{ kind: string; idOrDate?: string; path: string; removed: boolean }> {
    const norm = normalizeRelPath(this.root, relPath);
    return this.withPathLock(norm, async () => {
      const removed = !existsSync(join(this.root, norm));
      this.reloadPathSync(norm);
      this.revalidate();
      const cls = classifyRelPath(norm);
      switch (cls.category) {
        case "config":
          return { kind: "config", path: norm, removed };
        case "schedule":
          return { kind: "schedule", path: norm, removed };
        case "entity":
          return { kind: cls.kind, idOrDate: cls.key, path: norm, removed };
        case "task-note":
          return { kind: "task-note", idOrDate: cls.id, path: norm, removed };
        case "day-state":
          return { kind: "day-state", idOrDate: cls.date, path: norm, removed };
        case "day-log":
          return { kind: "day-log", idOrDate: cls.date, path: norm, removed };
        default:
          return { kind: "unknown", path: norm, removed };
      }
    });
  }

  revalidate(): void {
    this.people.clear();
    this.initiatives.clear();
    this.projects.clear();
    this.tasks.clear();
    this.rules.clear();
    this.dayStates.clear();

    this.config = this.rawConfig
      ? ({ data: structuredClone(this.rawConfig.data) as Config, etag: this.rawConfig.etag })
      : undefined;
    this.schedule = this.rawSchedule
      ? ({ data: structuredClone(this.rawSchedule.data) as Schedule, etag: this.rawSchedule.etag })
      : undefined;

    for (const [k, v] of this.rawPeople) {
      this.people.set(k, { data: structuredClone(v.data) as Person, etag: v.etag });
    }
    for (const [k, v] of this.rawInitiatives) {
      this.initiatives.set(k, { data: structuredClone(v.data) as Initiative, etag: v.etag });
    }
    for (const [k, v] of this.rawDayStates) {
      this.dayStates.set(k, { data: structuredClone(v.data) as DayState, etag: v.etag });
    }

    const refProblems: Problem[] = [];

    const checkRefMap = <T>(
      kind: ItemKind,
      prefix: string,
      rawMap: Map<string, WithEtag<Obj>>,
      targetMap: Map<string, WithEtag<T>>,
    ) => {
      for (const [key, item] of rawMap) {
        const probs = validateReferences(kind, item.data, `${prefix}${key}.json`, this.exists);
        refProblems.push(...probs);
        if (!hasErrorProblem(probs)) {
          targetMap.set(key, { data: structuredClone(item.data) as T, etag: item.etag });
        }
      }
    };

    checkRefMap<Project>("project", "projects/", this.rawProjects, this.projects);
    checkRefMap<Task>("task", "tasks/", this.rawTasks, this.tasks);
    const taskDataMap = new Map<string, Obj>();
    for (const [id, entry] of this.tasks) {
      taskDataMap.set(id, entry.data as Obj);
    }
    const cycleProblems = validateDependencyCycles(taskDataMap);
    refProblems.push(...cycleProblems);
    for (const p of cycleProblems) {
      if (p.severity === "error" && p.path.startsWith("tasks/") && p.path.endsWith(".json")) {
        this.tasks.delete(p.path.slice(6, -5));
      }
    }
    checkRefMap<RepeatRule>("rule", "rules/", this.rawRules, this.rules);

    for (const id of this.taskNotes.keys()) {
      if (!this.exists.tasks.has(id)) {
        refProblems.push({
          path: `tasks/${id}.md`,
          rule: "orphan-note",
          message: `no task ${id}.json for this note`,
          severity: "warning",
        });
      }
    }

    const combined: Problem[] = [];
    const sortedPaths = Array.from(this.fileProblems.keys()).sort();
    for (const path of sortedPaths) {
      combined.push(...(this.fileProblems.get(path) ?? []));
    }
    combined.push(...refProblems);
    this.problems = combined;

    this.rebuildSecondaryIndexes();
  }

  // ---------- multi-file intent log ----------

  async runIntent(operation: string, steps: IntentStep[]): Promise<void> {
    this.assertWritable();
    const normSteps = steps.map((s) => ({
      path: normalizeRelPath(this.root, s.path),
      beforeEtag: s.beforeEtag,
      afterContent: s.afterContent,
    }));

    const lockPaths = Array.from(new Set(normSteps.map((s) => s.path))).sort();
    await this.withPathLocks(lockPaths, async () => {
      for (const p of lockPaths) {
        await this.replayPendingIntentsForPath(p);
        this.assertNotBlocked(p);
      }

      // Check pre-conditions and validate post-intent JSON before creating tx file
      this.assertPreconditions(normSteps);
      this.validateIntentSteps(normSteps);

      const record: IntentRecord = {
        id: `tx-${Date.now()}-${randomBytes(4).toString("hex")}`,
        operation,
        timestamp: nowTimestamp(),
        steps: normSteps,
      };

      const txRel = `.intheloop/tx/${record.id}.json`;
      const txAbs = join(this.root, txRel);
      mkdirSync(dirname(txAbs), { recursive: true });
      await this.atomicWrite(txAbs, txRel, canonicalJson(record));

      for (let i = 0; i < record.steps.length; i++) {
        const step = record.steps[i];
        const outcome = await this.applyIntentStep(step);
        if (outcome.status === "blocked") {
          const blocked: BlockedIntent = {
            record,
            reason: outcome.reason,
            conflictingPath: step.path,
            currentContent: outcome.currentContent,
          };
          this.upsertBlockedIntent(blocked);
          throw new InTheLoopError("blocked", outcome.reason, { path: step.path });
        }
        this.options.onAfterIntentStep?.(i, structuredClone(step));
      }

      await this.removeFileIfExists(txAbs, txRel);
      for (const p of lockPaths) {
        this.reloadPathSync(p);
      }
      this.revalidate();
    });
  }

  async replayPendingIntents(): Promise<void> {
    this.assertWritable();
    await this.replayPendingIntentsInternal(true);
  }

  async retryIntent(id: string): Promise<void> {
    this.assertWritable();
    const record = this.loadIntentRecordById(id);
    const lockPaths = Array.from(new Set(record.steps.map((s) => normalizeRelPath(this.root, s.path)))).sort();

    await this.withPathLocks(lockPaths, async () => {
      const outcome = await this.replaySingleRecord(record);
      if (outcome.status === "blocked") {
        this.upsertBlockedIntent(outcome.blocked);
        throw new InTheLoopError("blocked", outcome.blocked.reason, {
          path: outcome.blocked.conflictingPath,
        });
      }
      this.removeBlockedIntent(record.id);
      for (const p of lockPaths) {
        this.reloadPathSync(p);
      }
      this.revalidate();
    });
  }

  async discardIntent(id: string): Promise<void> {
    this.assertWritable();
    const record = this.loadIntentRecordById(id);
    const lockPaths = Array.from(new Set(record.steps.map((s) => normalizeRelPath(this.root, s.path)))).sort();

    await this.withPathLocks(lockPaths, async () => {
      const txRel = `.intheloop/tx/${record.id}.json`;
      const txAbs = join(this.root, txRel);
      await this.removeFileIfExists(txAbs, txRel);
      this.removeBlockedIntent(record.id);
      for (const p of lockPaths) {
        this.reloadPathSync(p);
      }
      this.revalidate();
    });
  }

  // ---------- internal load / scan ----------

  private detectReadOnlyOnDisk(): boolean {
    const cfgAbs = join(this.root, "config.json");
    if (!existsSync(cfgAbs)) return false;
    try {
      const text = readFileSync(cfgAbs, "utf8").replace(/^\ufeff/, "");
      const parsed = JSON.parse(text) as unknown;
      if (
        parsed !== null &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        typeof (parsed as Obj).schemaVersion === "number" &&
        ((parsed as Obj).schemaVersion as number) > SCHEMA_VERSION
      ) {
        return true;
      }
    } catch {
      // Syntax errors handled during loadAll
    }
    return false;
  }

  private loadAll(): void {
    this.rawConfig = undefined;
    this.rawSchedule = undefined;
    this.rawPeople.clear();
    this.rawInitiatives.clear();
    this.rawProjects.clear();
    this.rawTasks.clear();
    this.rawRules.clear();
    this.rawDayStates.clear();
    this.taskNotes.clear();
    this.dayLogs.clear();
    this.etags.clear();
    this.fileProblems.clear();
    this.exists = {
      people: new Set(),
      initiatives: new Set(),
      projects: new Set(),
      tasks: new Set(),
      rules: new Set(),
    };

    if (!existsSync(this.root) || !statSync(this.root).isDirectory()) {
      this.fileProblems.set(".", [
        { path: ".", rule: "io", message: `data folder not found: ${this.root}`, severity: "error" },
      ]);
      this.revalidate();
      return;
    }

    this.reloadPathSync("config.json");
    this.reloadPathSync("schedule.json");

    for (const fk of FOLDER_KINDS) {
      const dir = join(this.root, fk.folder);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).sort()) {
        if (f.startsWith(".")) continue;
        this.reloadPathSync(`${fk.folder}/${f}`);
      }
    }

    this.scanJournalTree();
    this.revalidate();
  }

  private scanJournalTree(): void {
    const base = join(this.root, "journal");
    if (!existsSync(base)) return;
    const dirs = (p: string) =>
      readdirSync(p)
        .filter((n) => !n.startsWith(".") && statSync(join(p, n)).isDirectory())
        .sort();

    for (const y of dirs(base)) {
      for (const m of dirs(join(base, y))) {
        for (const d of dirs(join(base, y, m))) {
          const date = `${y}-${m}-${d}`;
          const rel = `journal/${y}/${m}/${d}`;
          if (!/^\d{4}$/.test(y) || !/^\d{2}$/.test(m) || !/^\d{2}$/.test(d) || !isValidDate(date)) {
            this.fileProblems.set(rel, [
              {
                path: rel,
                rule: "folder-date",
                message: "journal folders must be YYYY/MM/DD of a real date",
                severity: "error",
              },
            ]);
            continue;
          }
          for (const f of readdirSync(join(base, y, m, d)).sort()) {
            if (f.startsWith(".")) continue;
            const frel = `${rel}/${f}`;
            if ((LEGACY_DAY_FILES as readonly string[]).includes(f)) continue;
            if (!(DAY_FILES as readonly string[]).includes(f)) {
              this.fileProblems.set(frel, [
                {
                  path: frel,
                  rule: "unknown-file",
                  message: `not a journal file (${DAY_FILES.join(", ")})`,
                  severity: "warning",
                },
              ]);
              continue;
            }
            this.reloadPathSync(frel);
          }
        }
      }
    }
  }

  private reloadPathSync(relPath: string): void {
    const cls = classifyRelPath(relPath);
    const absPath = join(this.root, relPath);
    this.fileProblems.delete(relPath);

    if (!existsSync(absPath)) {
      this.etags.delete(relPath);
      this.removePathFromRaw(cls);
      return;
    }

    let bytes: Buffer;
    try {
      bytes = readFileSync(absPath);
    } catch (err) {
      this.etags.delete(relPath);
      this.removePathFromRaw(cls);
      this.fileProblems.set(relPath, [
        {
          path: relPath,
          rule: "io",
          message: `cannot read: ${(err as Error).message}`,
          severity: "error",
        },
      ]);
      return;
    }

    const etag = sha256Hex(bytes);
    const text = bytes.toString("utf8");
    this.etags.set(relPath, etag);

    switch (cls.category) {
      case "config": {
        const parsed = parseJsonText(relPath, text);
        const probs = [...parsed.problems];
        if (parsed.obj) {
          this.readOnly =
            typeof parsed.obj.schemaVersion === "number" &&
            parsed.obj.schemaVersion > SCHEMA_VERSION;
          const objProbs = validateObject("config", parsed.obj, relPath, "config.json");
          probs.push(...objProbs);
          this.rawConfig = hasErrorProblem(objProbs)
            ? undefined
            : { data: parsed.obj, etag };
        } else {
          this.rawConfig = undefined;
        }
        if (probs.length) this.fileProblems.set(relPath, probs);
        break;
      }

      case "schedule": {
        const parsed = parseJsonText(relPath, text);
        const probs = [...parsed.problems];
        if (parsed.obj) {
          const objProbs = validateObject("schedule", parsed.obj, relPath, "schedule.json");
          probs.push(...objProbs);
          this.rawSchedule = hasErrorProblem(objProbs)
            ? undefined
            : { data: parsed.obj, etag };
        } else {
          this.rawSchedule = undefined;
        }
        if (probs.length) this.fileProblems.set(relPath, probs);
        break;
      }

      case "entity": {
        if (cls.folder in this.exists) {
          this.exists[cls.folder as keyof ExistsSets].add(cls.key);
        }
        const rawMap = this.rawMapForKind(cls.kind);
        rawMap.delete(cls.key);
        const parsed = parseJsonText(relPath, text);
        const probs = [...parsed.problems];
        if (parsed.obj) {
          const objProbs = validateObject(cls.kind, parsed.obj, relPath, cls.file);
          probs.push(...objProbs);
          if (!hasErrorProblem(objProbs)) {
            const actualKey = parsed.obj[cls.keyField] as string;
            rawMap.set(actualKey, { data: parsed.obj, etag });
          }
        }
        if (probs.length) this.fileProblems.set(relPath, probs);
        break;
      }

      case "task-note": {
        if (!cls.validId) {
          this.fileProblems.set(relPath, [
            {
              path: relPath,
              rule: "file-name",
              message: "task notes must be named <task id>.md",
              severity: "warning",
            },
          ]);
          return;
        }
        this.taskNotes.set(cls.id, { text, exists: true, etag });
        break;
      }

      case "day-state": {
        this.rawDayStates.delete(cls.date);
        const parsed = parseJsonText(relPath, text);
        const probs = [...parsed.problems];
        if (parsed.obj) {
          const objProbs = validateObject("day-state", parsed.obj, relPath, cls.date);
          probs.push(...objProbs);
          if (!hasErrorProblem(objProbs)) {
            this.rawDayStates.set(cls.date, { data: parsed.obj, etag });
          }
        }
        if (probs.length) this.fileProblems.set(relPath, probs);
        break;
      }

      case "day-log": {
        this.dayLogs.set(cls.date, { text, exists: true, etag });
        break;
      }

      case "unknown-in-folder": {
        this.fileProblems.set(relPath, [
          {
            path: relPath,
            rule: "unknown-file",
            message: `unexpected file in ${cls.folder}/`,
            severity: "warning",
          },
        ]);
        break;
      }

      case "unknown-root":
        break;
    }
  }

  private removePathFromRaw(cls: ClassifiedPath): void {
    switch (cls.category) {
      case "config":
        this.rawConfig = undefined;
        this.readOnly = false;
        this.fileProblems.set("config.json", [
          {
            path: "config.json",
            rule: "missing",
            message: "config.json is missing; this is not an InTheLoop data folder yet",
            severity: "error",
          },
        ]);
        break;
      case "schedule":
        this.rawSchedule = undefined;
        this.fileProblems.set("schedule.json", [
          {
            path: "schedule.json",
            rule: "missing",
            message: "schedule.json is missing; the app creates the default day template",
            severity: "warning",
          },
        ]);
        break;
      case "entity":
        if (cls.folder in this.exists) {
          this.exists[cls.folder as keyof ExistsSets].delete(cls.key);
        }
        this.rawMapForKind(cls.kind).delete(cls.key);
        break;
      case "task-note":
        if (cls.validId) this.taskNotes.delete(cls.id);
        break;
      case "day-state":
        this.rawDayStates.delete(cls.date);
        break;
      case "day-log":
        this.dayLogs.delete(cls.date);
        break;
      case "unknown-in-folder":
      case "unknown-root":
        break;
    }
  }

  private rawMapForKind(kind: ItemKind): Map<string, WithEtag<Obj>> {
    switch (kind) {
      case "person":
        return this.rawPeople;
      case "initiative":
        return this.rawInitiatives;
      case "project":
        return this.rawProjects;
      case "task":
        return this.rawTasks;
      case "rule":
        return this.rawRules;
      default:
        throw new Error(`No entity map for kind: ${kind}`);
    }
  }

  private rebuildSecondaryIndexes(): void {
    this.tasksByProject.clear();
    this.tasksByInitiative.clear();
    this.tasksByPerson.clear();
    this.tasksByStatus.clear();
    this.tasksByDue.clear();
    this.tasksByRecurringId.clear();

    const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
      let arr = map.get(key);
      if (!arr) {
        arr = [];
        map.set(key, arr);
      }
      arr.push(value);
    };

    for (const { data: task } of this.tasks.values()) {
      if (task.project) push(this.tasksByProject, task.project, task);
      if (task.initiative) push(this.tasksByInitiative, task.initiative, task);
      const peopleSet = new Set<string>(task.people);
      if (task.waitingOn) peopleSet.add(task.waitingOn);
      for (const slug of peopleSet) push(this.tasksByPerson, slug, task);
      push(this.tasksByStatus, task.status, task);
      if (task.due) push(this.tasksByDue, task.due, task);
      if (task.recurringId) push(this.tasksByRecurringId, task.recurringId, task);
    }
  }

  // ---------- internal JSON & Markdown write helpers ----------

  private assertWritable(): void {
    if (this.readOnly) {
      throw new InTheLoopError(
        "readonly",
        "Data folder has a newer schemaVersion and is opened read-only",
      );
    }
  }

  private assertNotBlocked(relPath: string): void {
    const blocker = this.blockedIntents.find((b) =>
      b.record.steps.some((s) => s.path === relPath),
    );
    if (blocker) {
      throw new InTheLoopError(
        "blocked",
        `Path ${relPath} is blocked by pending intent ${blocker.record.id}`,
        { path: relPath, current: structuredClone(blocker) },
      );
    }
  }

  private validateCandidate(
    kind: ItemKind,
    obj: Obj,
    relPath: string,
    fileOrDate: string,
    existsOverride?: ExistsSets,
  ): void {
    const objProblems = validateObject(kind, obj, relPath, fileOrDate);
    const refProblems = validateReferences(kind, obj, relPath, existsOverride ?? this.exists);
    const all = [...objProblems, ...refProblems];
    if (hasErrorProblem(all)) {
      throw new InTheLoopError("invalid", formatErrorProblems(all), { path: relPath });
    }
  }

  private readCurrentJsonConflictPayload(absPath: string, diskBytes: Buffer): WithEtag<Obj> {
    const diskEtag = sha256Hex(diskBytes);
    try {
      const parsed = JSON.parse(diskBytes.toString("utf8").replace(/^\ufeff/, "")) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { data: parsed as Obj, etag: diskEtag };
      }
    } catch {
      // Unparseable JSON on disk
    }
    return { data: {}, etag: diskEtag };
  }

  private async saveJsonFile<T extends Obj>(
    kind: ItemKind,
    relPath: string,
    fileOrDate: string,
    data: T,
    etag?: string,
  ): Promise<WithEtag<T>> {
    this.assertWritable();
    return this.withPathLock(relPath, async () => {
      await this.replayPendingIntentsForPath(relPath);
      this.assertNotBlocked(relPath);

      const absPath = join(this.root, relPath);
      const existsOnDisk = existsSync(absPath);
      let existingObj: Obj | undefined;

      if (existsOnDisk) {
        const diskBytes = this.readBytesOrThrow(absPath, relPath);
        const diskEtag = sha256Hex(diskBytes);
        const current = this.readCurrentJsonConflictPayload(absPath, diskBytes);
        if (etag === undefined || etag !== diskEtag) {
          throw new InTheLoopError("conflict", `${relPath} changed on disk`, {
            path: relPath,
            current,
          });
        }
        existingObj = current.data;
      } else if (etag !== undefined) {
        throw new InTheLoopError("conflict", `${relPath} does not exist on disk`, {
          path: relPath,
          current: undefined,
        });
      }

      const candidate = existingObj
        ? mergeUnknownKeys(kind, existingObj, data)
        : stripUndefined(data);

      this.validateCandidate(kind, candidate, relPath, fileOrDate);
      const content = canonicalJson(candidate);
      mkdirSync(dirname(absPath), { recursive: true });
      await this.atomicWrite(absPath, relPath, content);
      this.reloadPathSync(relPath);
      this.revalidate();

      const newEtag = sha256Hex(content);
      return { data: structuredClone(candidate) as T, etag: newEtag };
    });
  }

  private async createSlugItem<T extends Obj>(
    kind: "person" | "initiative" | "project",
    relPath: string,
    fileName: string,
    input: T,
  ): Promise<WithEtag<T>> {
    this.assertWritable();
    return this.withPathLock(relPath, async () => {
      await this.replayPendingIntentsForPath(relPath);
      this.assertNotBlocked(relPath);

      const candidate = stripUndefined(input);
      this.validateCandidate(kind, candidate, relPath, fileName);
      const content = canonicalJson(candidate);
      const absPath = join(this.root, relPath);
      mkdirSync(dirname(absPath), { recursive: true });

      try {
        await withWindowsRetry(() => writeFileSync(absPath, content, { encoding: "utf8", flag: "wx" }));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "EEXIST") {
          const diskBytes = this.readBytesOrThrow(absPath, relPath);
          throw new InTheLoopError("conflict", `${relPath} already exists`, {
            path: relPath,
            current: this.readCurrentJsonConflictPayload(absPath, diskBytes),
          });
        }
        wrapIoError(err, relPath, "write");
      }

      this.reloadPathSync(relPath);
      this.revalidate();
      return { data: structuredClone(candidate) as T, etag: sha256Hex(content) };
    });
  }

  private async createIdItem<T extends Obj>(
    kind: IdKind,
    input: Omit<T, "id"> & { id?: string },
  ): Promise<WithEtag<T>> {
    this.assertWritable();
    const explicitId = input.id;
    const folder = ID_FOLDER[kind];
    const dirAbs = join(this.root, folder);

    if (explicitId !== undefined) {
      assertValidId(kind, explicitId);
      const relPath = `${folder}/${explicitId}.json`;
      return this.withPathLock(relPath, async () => {
        await this.replayPendingIntentsForPath(relPath);
        this.assertNotBlocked(relPath);

        const candidate = stripUndefined({ ...input, id: explicitId });
        this.validateCandidate(kind, candidate, relPath, `${explicitId}.json`);
        const content = canonicalJson(candidate);
        const absPath = join(this.root, relPath);
        mkdirSync(dirAbs, { recursive: true });

        try {
          await withWindowsRetry(() => writeFileSync(absPath, content, { encoding: "utf8", flag: "wx" }));
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EEXIST") {
            const diskBytes = this.readBytesOrThrow(absPath, relPath);
            throw new InTheLoopError("conflict", `${relPath} already exists`, {
              path: relPath,
              current: this.readCurrentJsonConflictPayload(absPath, diskBytes),
            });
          }
          wrapIoError(err, relPath, "write");
        }

        this.reloadPathSync(relPath);
        this.revalidate();
        return { data: structuredClone(candidate) as T, etag: sha256Hex(content) };
      });
    }

    mkdirSync(dirAbs, { recursive: true });
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = newId(kind, this.root);
      const relPath = `${folder}/${id}.json`;
      const result = await this.withPathLock(relPath, async () => {
        await this.replayPendingIntentsForPath(relPath);
        this.assertNotBlocked(relPath);

        const candidate = stripUndefined({ ...input, id });
        this.validateCandidate(kind, candidate, relPath, `${id}.json`);
        const content = canonicalJson(candidate);
        const absPath = join(this.root, relPath);

        try {
          await withWindowsRetry(() => writeFileSync(absPath, content, { encoding: "utf8", flag: "wx" }));
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EEXIST") return null;
          wrapIoError(err, relPath, "write");
        }

        this.reloadPathSync(relPath);
        this.revalidate();
        return { data: structuredClone(candidate) as T, etag: sha256Hex(content) };
      });
      if (result) return result;
    }

    throw new InTheLoopError("io", `Could not allocate a unique ${kind} id after retries`);
  }

  private async updateJsonItem<T extends Obj>(
    kind: ItemKind,
    relPath: string,
    fileName: string,
    data: T,
    etag: string,
  ): Promise<WithEtag<T>> {
    this.assertWritable();
    return this.withPathLock(relPath, async () => {
      await this.replayPendingIntentsForPath(relPath);
      this.assertNotBlocked(relPath);

      const absPath = join(this.root, relPath);
      if (!existsSync(absPath)) {
        throw new InTheLoopError("not_found", `Item not found: ${relPath}`, { path: relPath });
      }

      const diskBytes = this.readBytesOrThrow(absPath, relPath);
      const diskEtag = sha256Hex(diskBytes);
      const current = this.readCurrentJsonConflictPayload(absPath, diskBytes);
      if (etag !== diskEtag) {
        throw new InTheLoopError("conflict", `${relPath} changed on disk`, {
          path: relPath,
          current,
        });
      }

      const candidate = mergeUnknownKeys(kind, current.data, data);
      this.validateCandidate(kind, candidate, relPath, fileName);
      const content = canonicalJson(candidate);
      await this.atomicWrite(absPath, relPath, content);
      this.reloadPathSync(relPath);
      this.revalidate();

      return { data: structuredClone(candidate) as T, etag: sha256Hex(content) };
    });
  }

  private async saveMarkdown(relPath: string, text: string, etag?: string): Promise<MarkdownDoc> {
    this.assertWritable();
    return this.withPathLock(relPath, async () => {
      await this.replayPendingIntentsForPath(relPath);
      this.assertNotBlocked(relPath);

      const absPath = join(this.root, relPath);
      const existsOnDisk = existsSync(absPath);
      let useCrlf = false;

      if (existsOnDisk) {
        const diskBytes = this.readBytesOrThrow(absPath, relPath);
        const diskEtag = sha256Hex(diskBytes);
        const diskText = diskBytes.toString("utf8");
        if (etag === undefined || etag !== diskEtag) {
          throw new InTheLoopError("conflict", `${relPath} changed on disk`, {
            path: relPath,
            current: { text: diskText, exists: true, etag: diskEtag } satisfies MarkdownDoc,
          });
        }
        useCrlf = /\r\n/.test(diskText);
      } else if (etag !== undefined) {
        throw new InTheLoopError("conflict", `${relPath} does not exist on disk`, {
          path: relPath,
          current: { text: "", exists: false } satisfies MarkdownDoc,
        });
      }

      const lfText = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const finalText = useCrlf ? lfText.replace(/\n/g, "\r\n") : lfText;

      mkdirSync(dirname(absPath), { recursive: true });
      await this.atomicWrite(absPath, relPath, finalText);
      this.reloadPathSync(relPath);
      this.revalidate();

      return { text: finalText, exists: true, etag: sha256Hex(finalText) };
    });
  }

  // ---------- internal intent log helpers ----------

  private txDir(): string {
    return join(this.root, ".intheloop", "tx");
  }

  private listTxFiles(): string[] {
    const dir = this.txDir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .sort();
  }

  private loadIntentRecordById(id: string): IntentRecord {
    const blocked = this.blockedIntents.find((b) => b.record.id === id);
    if (blocked) return structuredClone(blocked.record);

    const txRel = `.intheloop/tx/${id}.json`;
    const txAbs = join(this.root, txRel);
    if (!existsSync(txAbs)) {
      throw new InTheLoopError("not_found", `Intent not found: ${id}`, { path: txRel });
    }
    const parsed = JSON.parse(readFileSync(txAbs, "utf8")) as IntentRecord;
    return parsed;
  }

  private upsertBlockedIntent(blocked: BlockedIntent): void {
    const idx = this.blockedIntents.findIndex((b) => b.record.id === blocked.record.id);
    if (idx >= 0) this.blockedIntents[idx] = blocked;
    else this.blockedIntents.push(blocked);
  }

  private removeBlockedIntent(id: string): void {
    this.blockedIntents = this.blockedIntents.filter((b) => b.record.id !== id);
  }

  private assertPreconditions(steps: IntentStep[]): void {
    for (const step of steps) {
      const absPath = join(this.root, step.path);
      const existsOnDisk = existsSync(absPath);
      if (step.beforeEtag === "absent") {
        if (existsOnDisk) {
          const diskBytes = this.readBytesOrThrow(absPath, step.path);
          throw new InTheLoopError("conflict", `${step.path} already exists on disk`, {
            path: step.path,
            current: step.path.endsWith(".md")
              ? { text: diskBytes.toString("utf8"), exists: true, etag: sha256Hex(diskBytes) }
              : this.readCurrentJsonConflictPayload(absPath, diskBytes),
          });
        }
      } else {
        if (!existsOnDisk) {
          throw new InTheLoopError("conflict", `${step.path} no longer exists on disk`, {
            path: step.path,
            current: step.path.endsWith(".md") ? { text: "", exists: false } : undefined,
          });
        }
        const diskBytes = this.readBytesOrThrow(absPath, step.path);
        const diskEtag = sha256Hex(diskBytes);
        if (diskEtag !== step.beforeEtag) {
          throw new InTheLoopError("conflict", `${step.path} changed on disk`, {
            path: step.path,
            current: step.path.endsWith(".md")
              ? { text: diskBytes.toString("utf8"), exists: true, etag: diskEtag }
              : this.readCurrentJsonConflictPayload(absPath, diskBytes),
          });
        }
      }
    }
  }

  private validateIntentSteps(steps: IntentStep[]): void {
    // Compute post-intent ExistsSets
    const postExists: ExistsSets = {
      people: new Set(this.exists.people),
      initiatives: new Set(this.exists.initiatives),
      projects: new Set(this.exists.projects),
      tasks: new Set(this.exists.tasks),
      rules: new Set(this.exists.rules),
    };
    for (const step of steps) {
      const cls = classifyRelPath(step.path);
      if (cls.category === "entity" && cls.folder in postExists) {
        const set = postExists[cls.folder as keyof ExistsSets];
        if (step.afterContent === "delete") set.delete(cls.key);
        else set.add(cls.key);
      }
    }

    for (const step of steps) {
      if (step.afterContent === "delete" || !step.path.endsWith(".json")) continue;
      const parsed = parseJsonText(step.path, step.afterContent);
      if (!parsed.obj) {
        throw new InTheLoopError("invalid", formatErrorProblems(parsed.problems), {
          path: step.path,
        });
      }
      const cls = classifyRelPath(step.path);
      if (cls.category === "config") {
        this.validateCandidate("config", parsed.obj, step.path, "config.json", postExists);
      } else if (cls.category === "schedule") {
        this.validateCandidate("schedule", parsed.obj, step.path, "schedule.json", postExists);
      } else if (cls.category === "entity") {
        this.validateCandidate(cls.kind, parsed.obj, step.path, cls.file, postExists);
      } else if (cls.category === "day-state") {
        this.validateCandidate("day-state", parsed.obj, step.path, cls.date, postExists);
      }
    }
  }

  private async replayPendingIntentsInternal(reloadIndex: boolean): Promise<void> {
    const files = this.listTxFiles();
    const touchedPaths = new Set<string>();

    for (const f of files) {
      const txRel = `.intheloop/tx/${f}`;
      const txAbs = join(this.root, txRel);
      if (!existsSync(txAbs)) continue;

      let record: IntentRecord;
      try {
        record = JSON.parse(readFileSync(txAbs, "utf8")) as IntentRecord;
      } catch (err) {
        this.fileProblems.set(txRel, [
          {
            path: txRel,
            rule: "json",
            message: `corrupt intent file: ${(err as Error).message}`,
            severity: "error",
          },
        ]);
        continue;
      }

      const outcome = await this.replaySingleRecord(record);
      if (outcome.status === "blocked") {
        this.upsertBlockedIntent(outcome.blocked);
      } else {
        this.removeBlockedIntent(record.id);
        for (const s of record.steps) touchedPaths.add(normalizeRelPath(this.root, s.path));
      }
    }

    if (reloadIndex && touchedPaths.size > 0) {
      for (const p of touchedPaths) this.reloadPathSync(p);
      this.revalidate();
    }
  }

  private async replayPendingIntentsForPath(relPath: string): Promise<void> {
    const files = this.listTxFiles();
    for (const f of files) {
      const txRel = `.intheloop/tx/${f}`;
      const txAbs = join(this.root, txRel);
      if (!existsSync(txAbs)) continue;

      let record: IntentRecord;
      try {
        record = JSON.parse(readFileSync(txAbs, "utf8")) as IntentRecord;
      } catch {
        continue;
      }
      const touches = record.steps.some((s) => s.path.replace(/\\/g, "/") === relPath);
      if (!touches) continue;
      // Skip already blocked intents here (assertNotBlocked will throw for them)
      if (this.blockedIntents.some((b) => b.record.id === record.id)) continue;

      const outcome = await this.replaySingleRecord(record);
      if (outcome.status === "blocked") {
        this.upsertBlockedIntent(outcome.blocked);
      } else {
        this.removeBlockedIntent(record.id);
        for (const s of record.steps) this.reloadPathSync(normalizeRelPath(this.root, s.path));
        this.revalidate();
      }
    }
  }

  private async replaySingleRecord(
    record: IntentRecord,
  ): Promise<{ status: "done" } | { status: "blocked"; blocked: BlockedIntent }> {
    for (let i = 0; i < record.steps.length; i++) {
      const step = record.steps[i];
      const normPath = normalizeRelPath(this.root, step.path);
      const outcome = await this.applyIntentStep({ ...step, path: normPath });
      if (outcome.status === "blocked") {
        return {
          status: "blocked",
          blocked: {
            record: structuredClone(record),
            reason: outcome.reason,
            conflictingPath: normPath,
            currentContent: outcome.currentContent,
          },
        };
      }
      this.options.onAfterIntentStep?.(i, structuredClone(step));
    }
    const txRel = `.intheloop/tx/${record.id}.json`;
    await this.removeFileIfExists(join(this.root, txRel), txRel);
    return { status: "done" };
  }

  private async applyIntentStep(
    step: IntentStep,
  ): Promise<{ status: "applied" | "skipped" } | { status: "blocked"; reason: string; currentContent?: string }> {
    const absPath = join(this.root, step.path);
    const existsOnDisk = existsSync(absPath);

    if (!existsOnDisk) {
      if (step.afterContent === "delete") {
        return { status: "skipped" };
      }
      if (step.beforeEtag === "absent") {
        mkdirSync(dirname(absPath), { recursive: true });
        try {
          await withWindowsRetry(() =>
            writeFileSync(absPath, step.afterContent, { encoding: "utf8", flag: "wx" }),
          );
          return { status: "applied" };
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EEXIST") {
            const diskBytes = this.readBytesOrThrow(absPath, step.path);
            const diskText = diskBytes.toString("utf8");
            if (sha256Hex(diskBytes) === sha256Hex(step.afterContent)) {
              return { status: "skipped" };
            }
            return {
              status: "blocked",
              reason: `Expected ${step.path} to be absent, but an external file was created`,
              currentContent: diskText,
            };
          }
          wrapIoError(err, step.path, "write");
        }
      }
      return {
        status: "blocked",
        reason: `Expected ${step.path} with etag ${step.beforeEtag}, but file is missing`,
      };
    }

    const diskBytes = this.readBytesOrThrow(absPath, step.path);
    const diskEtag = sha256Hex(diskBytes);
    const diskText = diskBytes.toString("utf8");

    if (step.afterContent !== "delete" && diskEtag === sha256Hex(step.afterContent)) {
      return { status: "skipped" };
    }

    if (step.beforeEtag !== "absent" && diskEtag === step.beforeEtag) {
      if (step.afterContent === "delete") {
        await this.removeFileIfExists(absPath, step.path);
      } else {
        await this.atomicWrite(absPath, step.path, step.afterContent);
      }
      return { status: "applied" };
    }

    return {
      status: "blocked",
      reason: `External edit changed ${step.path} (expected ${step.beforeEtag}, found ${diskEtag})`,
      currentContent: diskText,
    };
  }

  // ---------- low-level IO & lock helpers ----------

  private readBytesOrThrow(absPath: string, relPath: string): Buffer {
    try {
      return readFileSync(absPath);
    } catch (err) {
      wrapIoError(err, relPath, "read");
    }
  }

  private async atomicWrite(absPath: string, relPath: string, content: string): Promise<void> {
    try {
      await withWindowsRetry(() => writeFileAtomic.sync(absPath, content, { encoding: "utf8" }));
    } catch (err) {
      wrapIoError(err, relPath, "write");
    }
  }

  private async removeFileIfExists(absPath: string, relPath: string): Promise<void> {
    if (!existsSync(absPath)) return;
    try {
      await withWindowsRetry(() => unlinkSync(absPath));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") return;
      wrapIoError(err, relPath, "delete");
    }
  }

  private async withPathLock<T>(relPath: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(relPath) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(
      () => next,
      () => next,
    );
    this.locks.set(relPath, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(relPath) === tail) {
        this.locks.delete(relPath);
      }
    }
  }

  private async withPathLocks<T>(sortedPaths: string[], fn: () => Promise<T>): Promise<T> {
    const acquire = (idx: number): Promise<T> => {
      if (idx >= sortedPaths.length) return fn();
      return this.withPathLock(sortedPaths[idx], () => acquire(idx + 1));
    };
    return acquire(0);
  }
}
