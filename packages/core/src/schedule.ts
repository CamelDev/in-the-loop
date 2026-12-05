// schedule.ts: the repeat engine for InTheLoop repeat rules.
// Rule: at most one task per rule per run, for the most recent occurrence on or before today.
// Missed occurrences are skipped, never backfilled. Running twice creates nothing the second time.
// The app imports these functions; Claude runs: bun schedule.ts <data folder> [--today YYYY-MM-DD] [--write]
// Imports only node: built-ins.
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as C from "./common.ts";
import { checkTree, summarize } from "./validate.ts";

export interface Rule {
  id: string;
  task: { title: string; priority: string; risk: boolean; people: string[]; project: string; initiative?: string };
  frequency: "daily" | "weekly" | "monthly";
  interval: number;
  weekdays?: string[];
  dayOfMonth?: number;
  startDate: string;
  endDate?: string;
  paused: boolean;
  lastGeneratedFor?: string;
  createdAt: string;
}

function monthIndex(date: string): number {
  const [y, m] = date.split("-").map(Number);
  return y * 12 + (m - 1);
}

function dateInMonth(index: number, day: number): string {
  const y = Math.floor(index / 12), m = (index % 12) + 1;
  const d = Math.min(day, C.daysInMonth(y, m));
  return String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}

/** Is date an occurrence of the rule (ignoring paused and lastGeneratedFor)? */
export function isOccurrence(rule: Rule, date: string): boolean {
  if (date < rule.startDate) return false;
  if (rule.endDate && date > rule.endDate) return false;
  const n = rule.interval;
  if (rule.frequency === "daily") return (C.toDayNumber(date) - C.toDayNumber(rule.startDate)) % n === 0;
  if (rule.frequency === "weekly") {
    const week0 = C.toDayNumber(rule.startDate) - C.weekdayIndex(rule.startDate);
    const week = Math.floor((C.toDayNumber(date) - week0) / 7);
    return week % n === 0 && (rule.weekdays ?? []).includes(C.WEEKDAYS[C.weekdayIndex(date)]);
  }
  const offset = monthIndex(date) - monthIndex(rule.startDate);
  return offset % n === 0 && date === dateInMonth(monthIndex(date), rule.dayOfMonth ?? 1);
}

/** The most recent occurrence on or before `until`, or null. */
export function latestOccurrence(rule: Rule, until: string): string | null {
  const end = rule.endDate && rule.endDate < until ? rule.endDate : until;
  if (end < rule.startDate) return null;
  if (rule.frequency === "daily") {
    const k = Math.floor((C.toDayNumber(end) - C.toDayNumber(rule.startDate)) / rule.interval);
    return C.addDays(rule.startDate, k * rule.interval);
  }
  if (rule.frequency === "weekly") {
    for (let i = 0, d = end; i <= 7 * rule.interval + 7 && d >= rule.startDate; i++, d = C.addDays(d, -1)) if (isOccurrence(rule, d)) return d;
    return null;
  }
  const start = monthIndex(rule.startDate);
  for (let mi = monthIndex(end); mi >= start; mi--) {
    if ((mi - start) % rule.interval !== 0) continue;
    const d = dateInMonth(mi, rule.dayOfMonth ?? 1);
    if (d <= end && d >= rule.startDate) return d;
  }
  return null;
}

/** The earliest occurrence on or after `from`, or null when the rule has ended. */
export function nextOccurrenceFrom(rule: Rule, from: string): string | null {
  const begin = from < rule.startDate ? rule.startDate : from;
  if (rule.endDate && begin > rule.endDate) return null;
  let found: string | null = null;
  if (rule.frequency === "daily") {
    const diff = C.toDayNumber(begin) - C.toDayNumber(rule.startDate);
    const k = Math.ceil(diff / rule.interval);
    found = C.addDays(rule.startDate, k * rule.interval);
  } else if (rule.frequency === "weekly") {
    for (let i = 0, d = begin; i <= 7 * rule.interval + 7; i++, d = C.addDays(d, 1)) if (isOccurrence(rule, d)) { found = d; break; }
  } else {
    const start = monthIndex(rule.startDate);
    for (let mi = monthIndex(begin); mi <= monthIndex(begin) + 12 * rule.interval + 1; mi++) {
      if ((mi - start) % rule.interval !== 0) continue;
      const d = dateInMonth(mi, rule.dayOfMonth ?? 1);
      if (d >= begin) { found = d; break; }
    }
  }
  if (found && rule.endDate && found > rule.endDate) return null;
  return found;
}

/** What the Recurring screen shows as "Next": the first occurrence not generated yet, on or after today. */
export function nextOccurrence(rule: Rule, today: string): string | null {
  if (rule.paused) return null;
  const afterLast = rule.lastGeneratedFor ? C.addDays(rule.lastGeneratedFor, 1) : rule.startDate;
  return nextOccurrenceFrom(rule, afterLast > today ? afterLast : today);
}

const DAY_NAMES: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return n + s;
}
function joinAnd(items: string[]): string {
  return items.length <= 1 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
}

/** Plain-language description, e.g. "Every week on Monday and Thursday". */
export function describeRule(rule: Rule): string {
  const n = rule.interval;
  if (rule.frequency === "daily") return n === 1 ? "Every day" : "Every " + n + " days";
  if (rule.frequency === "weekly") {
    const days = C.WEEKDAYS.filter((d) => (rule.weekdays ?? []).includes(d)).map((d) => DAY_NAMES[d]);
    return (n === 1 ? "Every week" : "Every " + n + " weeks") + " on " + joinAnd(days);
  }
  const day = rule.dayOfMonth ?? 1;
  const on = day >= 29 ? "the " + ordinal(day) + " (or the month's last day)" : "the " + ordinal(day);
  return (n === 1 ? "Every month" : "Every " + n + " months") + " on " + on;
}

export interface PlannedRun { rule: string; date: string; action: "create" | "mark-only"; existingTask?: string }

/** Decide what a scheduler run on `today` does, without touching files. */
export function planRun(rules: Rule[], tasks: { id: string; recurringId?: string; due?: string }[], today: string): PlannedRun[] {
  const out: PlannedRun[] = [];
  for (const rule of rules) {
    if (rule.paused) continue;
    const date = latestOccurrence(rule, today);
    if (!date) continue;
    if (rule.lastGeneratedFor && rule.lastGeneratedFor >= date) continue;
    const existing = tasks.find((t) => t.recurringId === rule.id && t.due === date);
    out.push(existing ? { rule: rule.id, date, action: "mark-only", existingTask: existing.id } : { rule: rule.id, date, action: "create" });
  }
  return out;
}

function writeAtomic(path: string, text: string) {
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, text, { encoding: "utf8", flag: "wx" });
  renameSync(tmp, path);
}

/** Run the scheduler against a data folder. Writes only when write is true. */
export function run(root: string, today: string, write: boolean, now: Date = new Date()) {
  const tree = checkTree(root);
  const rules = [...tree.rules.values()] as unknown as Rule[];
  const tasks = [...tree.tasks.values()] as unknown as { id: string; recurringId?: string; due?: string; status: string; rank: string }[];
  const plan = planRun(rules, tasks, today);
  const created: string[] = [];
  if (write) {
    let lastTodo = tasks.filter((t) => t.status === "todo").map((t) => t.rank).sort().pop();
    for (const p of plan) {
      const rule = rules.find((r) => r.id === p.rule)!;
      if (p.action === "create") {
        const id = C.newId("task", root);
        const rank = C.rankAfter(lastTodo);
        lastTodo = rank;
        const task: Record<string, unknown> = {
          id, title: rule.task.title, status: "todo", priority: rule.task.priority, risk: rule.task.risk,
          rank, people: rule.task.people, subtasks: [], createdAt: C.nowTimestamp(now), due: p.date,
          project: rule.task.project, initiative: rule.task.initiative, recurringId: rule.id,
        };
        writeFileSync(join(root, "tasks", id + ".json"), C.canonicalJson(task), { encoding: "utf8", flag: "wx" });
        created.push(id);
      }
      const updated = { ...(tree.rules.get(rule.id) as Record<string, unknown>), lastGeneratedFor: p.date };
      writeAtomic(join(root, "rules", rule.id + ".json"), C.canonicalJson(updated));
    }
  }
  return { today, plan, created, problems: summarize(tree) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const root = args.find((a) => !a.startsWith("--") && !/^\d{4}-\d{2}-\d{2}$/.test(a));
  const ti = args.indexOf("--today");
  if (!root) { console.error("usage: bun schedule.ts <data folder> [--today YYYY-MM-DD] [--write]"); process.exit(2); }
  const today = ti >= 0 ? args[ti + 1] : C.todayIn(C.configTimeZone(root));
  if (!C.isValidDate(today)) { console.error("--today must be YYYY-MM-DD"); process.exit(2); }
  const write = args.includes("--write");
  const r = run(root, today, write);
  if (r.plan.length === 0) console.log("Nothing to create for " + today + ".");
  for (const p of r.plan) console.log((write ? "" : "would ") + (p.action === "create" ? "create a task" : "mark existing " + p.existingTask) + " for " + p.rule + " due " + p.date);
  if (!write && r.plan.length) console.log("Dry run. Add --write to apply.");
  if (r.created.length) console.log("Created: " + r.created.join(", "));
  if (r.problems.errors) console.log("Note: the data folder has " + r.problems.errors + " validation error(s); invalid rules and tasks were skipped. Run validate.ts.");
}
