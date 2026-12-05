// common.ts: shared rules for InTheLoop data files.
// Used unchanged by the app (packages/core) and by the intheloop-data skill.
// Imports only node: built-ins so Bun runs it with no install step.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomInt } from "node:crypto";

export const SCHEMA_VERSION = 1;

export const ID_PATTERNS = {
  task: /^t-[a-z0-9]{6}$/,
  rule: /^r-[a-z0-9]{6}$/,
} as const;
export type IdKind = keyof typeof ID_PATTERNS;
export const ID_PREFIX: Record<IdKind, string> = { task: "t-", rule: "r-" };
export const ID_FOLDER: Record<IdKind, string> = { task: "tasks", rule: "rules" };

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX = 40;
/** Slugs that quick add treats as keywords. No person, project or initiative may use them. */
export const RESERVED_SLUGS = new Set(["risk", "blocked"]);
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Ranks are lowercase letters and never end in "a", so a rank can always be placed before another. */
export const RANK_RE = /^[a-z]*[b-z]$/;

export const TASK_STATUSES = ["todo", "in_progress", "done"] as const;
export const PRIORITIES = ["later", "normal", "high"] as const;
export const PROJECT_COLORS = ["blue", "orange", "green", "purple", "teal", "pink", "gray"] as const;
export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;
export const EXTERNAL_PROVIDER_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const EXTERNAL_KEY_MAX = 64;
export const LINK_LABEL_MAX = 120;
export const LINK_URL_MAX = 2000;

export function isValidHttpsUrl(s: unknown): s is string {
  if (typeof s !== "string" || s.length === 0 || s.length > LINK_URL_MAX || /\s/.test(s)) {
    return false;
  }
  try {
    const parsed = new URL(s);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isValidColor(s: unknown): s is string {
  return (
    typeof s === "string" &&
    ((PROJECT_COLORS as readonly string[]).includes(s) || HEX_COLOR_RE.test(s))
  );
}
export const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const BLOCK_TYPES = ["deep_work", "communication", "break", "shutdown", "custom"] as const;
export const FOCUS_PHASES = ["focus", "short_break", "long_break"] as const;

export const FOLDERS = ["people", "initiatives", "projects", "tasks", "rules", "journal"] as const;
export const DAY_FILES = ["day-state.json", "day-log.md"] as const;
/** Files an earlier version wrote in a day folder; they are ignored without any problem. */
export const LEGACY_DAY_FILES = ["journal.json"] as const;

// ---------- canonical JSON ----------

export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as object).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

/** The only way any InTheLoop code turns an object into file text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}

export function isCanonical(text: string): boolean {
  try {
    return canonicalJson(JSON.parse(text)) === text;
  } catch {
    return false;
  }
}

// ---------- dates and times ----------

const DAY_MS = 86_400_000;

export function isValidDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isValidTimestamp(s: unknown): s is string {
  if (typeof s !== "string" || !TIMESTAMP_RE.test(s)) return false;
  return !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 19) + "Z" === s;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Days since 1970-01-01 for a calendar date string. */
export function toDayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDayNumber(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(toDayNumber(date) + days);
}

/** 0 = Monday ... 6 = Sunday */
export function weekdayIndex(date: string): number {
  return (new Date(toDayNumber(date) * DAY_MS).getUTCDay() + 6) % 7;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's calendar date in the given IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return get("year") + "-" + get("month") + "-" + get("day");
}

/** Local wall-clock time "HH:MM" in the given time zone. */
export function timeIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return get("hour") + ":" + get("minute");
}

export function nowTimestamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19) + "Z";
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** journal/YYYY/MM/DD for a date */
export function journalDir(date: string): string {
  const [y, m, d] = date.split("-");
  return "journal/" + y + "/" + m + "/" + d;
}

// ---------- ids and ranks ----------

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

export function randomId(kind: IdKind): string {
  let s = ID_PREFIX[kind];
  for (let i = 0; i < 6; i++) s += ID_CHARS[randomInt(ID_CHARS.length)];
  return s;
}

/** A fresh id whose file does not exist yet in the data folder. */
export function newId(kind: IdKind, root?: string): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    const id = randomId(kind);
    if (!root || !existsSync(join(root, ID_FOLDER[kind], id + ".json"))) return id;
  }
  throw new Error("could not find a free " + kind + " id");
}

/**
 * A rank strictly between a and b (either may be missing), as lowercase letters.
 * Midpoint in base 26 ("a" = 0). Never renumbers other items and never ends in "a".
 */
export function rankBetween(a?: string, b?: string): string {
  const lo = a ?? "";
  let hi = b;
  if (lo !== "" && !RANK_RE.test(lo)) throw new Error("invalid rank: " + lo);
  if (hi !== undefined && !RANK_RE.test(hi)) throw new Error("invalid rank: " + hi);
  if (hi !== undefined && lo >= hi) throw new Error("rank " + lo + " must sort before " + hi);
  let out = "";
  for (let i = 0; ; i++) {
    const ca = i < lo.length ? lo.charCodeAt(i) - 97 : 0;
    let cb = 26;
    if (hi !== undefined) {
      if (i >= hi.length) throw new Error("no rank fits between " + lo + " and " + hi);
      cb = hi.charCodeAt(i) - 97;
    }
    if (ca === cb) { out += String.fromCharCode(ca + 97); continue; }
    const mid = Math.floor((ca + cb) / 2);
    if (mid > ca) return out + String.fromCharCode(mid + 97);
    out += String.fromCharCode(ca + 97);
    hi = undefined; // out is now below hi; only lo still constrains the rest
  }
}

/**
 * A short rank after a (or the first rank when a is missing). Used to append at the end of a column.
 * Increments the last letter that is not "z", so ranks stay short; all-"z" ranks grow by one letter.
 */
export function rankAfter(a?: string): string {
  if (!a) return "n";
  if (!RANK_RE.test(a)) throw new Error("invalid rank: " + a);
  for (let i = a.length - 1; i >= 0; i--) {
    if (a[i] !== "z") return a.slice(0, i) + String.fromCharCode(a.charCodeAt(i) + 1);
  }
  return a + "n";
}

// ---------- small file helpers for the command line ----------

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function listJson(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
}

export function configTimeZone(root: string): string {
  const cfg = readJson(join(root, "config.json")) as { timezone?: string };
  if (!isValidTimeZone(cfg.timezone)) throw new Error("config.json has no valid timezone");
  return cfg.timezone;
}

function lastRank(root: string, status: string): string | undefined {
  let max: string | undefined;
  for (const f of listJson(join(root, "tasks"))) {
    try {
      const t = readJson(join(root, "tasks", f)) as { status?: string; rank?: string };
      if (t.status === status && typeof t.rank === "string" && (max === undefined || t.rank > max)) max = t.rank;
    } catch { /* invalid files are the validator's job */ }
  }
  return max;
}

/** Rank that places a new task at the end of its status column. */
export function rankAtEnd(root: string, status: string): string {
  return rankAfter(lastRank(root, status));
}

// ---------- command line ----------
// bun common.ts new-id <task|rule> [data folder]
// bun common.ts rank-end <data folder> <status>
// bun common.ts today <data folder>
// bun common.ts now
if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  try {
    if (cmd === "new-id" && args[0] && args[0] in ID_PATTERNS) {
      console.log(newId(args[0] as IdKind, args[1]));
    } else if (cmd === "rank-end" && args.length === 2) {
      console.log(rankAtEnd(args[0], args[1]));
    } else if (cmd === "today" && args.length === 1) {
      console.log(todayIn(configTimeZone(args[0])));
    } else if (cmd === "now") {
      console.log(nowTimestamp());
    } else {
      console.error("usage:\n  bun common.ts new-id <task|rule> [data folder]\n  bun common.ts rank-end <data folder> <status>\n  bun common.ts today <data folder>\n  bun common.ts now");
      process.exit(2);
    }
  } catch (e) {
    console.error(String((e as Error).message ?? e));
    process.exit(1);
  }
}
