import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkTree, summarize } from "../src/validate.ts";
import { canonicalJson, rankAfter, rankBetween, RANK_RE } from "../src/common.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

function withCopy(mutate: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "um2-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try { mutate(root); return checkTree(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
const edit = (root: string, rel: string, f: (o: any) => any) => {
  const p = join(root, rel);
  writeFileSync(p, canonicalJson(f(JSON.parse(readFileSync(p, "utf8")))));
};
const rules = (t: ReturnType<typeof checkTree>, sev = "error") => t.problems.filter((p) => p.severity === sev).map((p) => p.rule);

describe("data.example", () => {
  test("is valid with no warnings", () => {
    const t = checkTree(EXAMPLE);
    expect(t.problems).toEqual([]);
    expect(t.tasks.size).toBe(20);
    expect(t.rules.size).toBe(4);
    expect(t.dayStates.size).toBe(2);
    expect(t.dayLogs.size).toBe(2);
  });
});

describe("validator catches", () => {
  const cases: [string, (root: string) => void, string, string?][] = [
    ["done without completedAt", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, status: "done" })), "done-needs-completedAt"],
    ["completedAt on an open task", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, completedAt: "2026-11-24T10:00:00Z" })), "completedAt-needs-done"],
    ["archived on an open task", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, archived: true })), "archived-needs-done"],
    ["non-boolean archived flag", (r) => edit(r, "tasks/t-g0h5mv.json", (o) => ({ ...o, archived: "yes" })), "type"],
    ["repeat rule template without a project", (r) => edit(r, "rules/r-s7d3nq.json", (o) => { const { project: _p, ...rest } = o.task; return { ...o, task: rest }; }), "no-project"],
    ["initiative set on a project", (r) => edit(r, "projects/website.json", (o) => ({ ...o, initiative: "website-relaunch" })), "unknown-key", "warning"],
    ["unknown project", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, project: "nope" })), "reference"],
    ["unknown person in people", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, people: ["ghost"] })), "reference"],
    ["bad priority", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, priority: "urgent" })), "enum"],
    ["retired in_review status", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, status: "in_review" })), "enum"],
    ["retired triage status", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, status: "triage" })), "enum"],
    ["bad initiative due date", (r) => edit(r, "initiatives/website-relaunch.json", (o) => ({ ...o, due: "2026-02-30" })), "date"],
    ["missing initiative active flag", (r) => edit(r, "initiatives/website-relaunch.json", (o) => { const { active: _active, ...rest } = o; return rest; }), "required"],
    ["non-boolean initiative active flag", (r) => edit(r, "initiatives/website-relaunch.json", (o) => ({ ...o, active: "yes" })), "type"],
    ["non-boolean blocked flag", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, blocked: "yes" })), "type"],
    ["null instead of a missing key", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, due: null })), "no-null"],
    ["file name that does not match the id", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, id: "t-zzzzzz" })), "file-name"],
    ["rank ending in a", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, rank: "ba" })), "format"],
    ["reserved slug risk", (r) => { writeFileSync(join(r, "people/risk.json"), canonicalJson({ slug: "risk", name: "Risk", createdAt: "2026-11-01T09:00:00Z" })); }, "slug-reserved"],
    ["reserved slug blocked", (r) => { writeFileSync(join(r, "people/blocked.json"), canonicalJson({ slug: "blocked", name: "Blocked", createdAt: "2026-11-01T09:00:00Z" })); }, "slug-reserved"],
    ["overlapping time blocks", (r) => edit(r, "schedule.json", (o) => ({ ...o, blocks: [...o.blocks, { name: "Extra", type: "custom", start: "11:00", end: "11:45", notify: false }] })), "block-overlap"],
    ["two shutdown blocks", (r) => edit(r, "schedule.json", (o) => ({ ...o, blocks: [...o.blocks, { name: "Late", type: "shutdown", start: "18:00", end: "18:15", notify: true }] })), "block-shutdown"],
    ["newer schema", (r) => edit(r, "config.json", (o) => ({ ...o, schemaVersion: 2 })), "schema-newer"],
    ["bad time zone", (r) => edit(r, "config.json", (o) => ({ ...o, timezone: "Mars/Olympus" })), "timezone"],
    ["day-state date not matching its folder", (r) => edit(r, "journal/2026/11/24/day-state.json", (o) => ({ ...o, date: "2026-11-23" })), "folder-date"],
    ["weekly rule without weekdays", (r) => edit(r, "rules/r-s7d3nq.json", (o) => { const { weekdays: _weekdays, ...rest } = o; return rest; }), "weekdays"],
    ["invalid JSON", (r) => writeFileSync(join(r, "tasks/t-p0q7ze.json"), "{ not json"), "json"],
    ["paused focus session with endsAt too", (r) => edit(r, "journal/2026/11/24/day-state.json", (o) => ({ ...o, focus: { completed: 1, session: { phase: "focus", startedAt: "2026-11-24T09:00:00Z", endsAt: "2026-11-24T09:25:00Z", pausedRemainingSeconds: 60 } } })), "focus-session"],
    ["dependsOn not a list", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: "t-f3g8sj" })), "type"],
    ["dependsOn bad task id", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["not-a-task"] })), "format"],
    ["dependsOn duplicate task id", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["t-f3g8sj", "t-f3g8sj"] })), "duplicate"],
    ["dependsOn self-dependency", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["t-p0q7ze"] })), "self-dependency"],
    ["dependsOn unknown task reference", (r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["t-000000"] })), "reference"],
    ["dependsOn 2-task circular dependency", (r) => {
      edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["t-f3g8sj"] }));
      edit(r, "tasks/t-f3g8sj.json", (o) => ({ ...o, dependsOn: ["t-p0q7ze"] }));
    }, "dependency-cycle"],
    ["dependsOn 3-task circular dependency", (r) => {
      edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, dependsOn: ["t-f3g8sj"] }));
      edit(r, "tasks/t-f3g8sj.json", (o) => ({ ...o, dependsOn: ["t-k3j9x2"] }));
      edit(r, "tasks/t-k3j9x2.json", (o) => ({ ...o, dependsOn: ["t-p0q7ze"] }));
    }, "dependency-cycle"],
  ];
  for (const [name, mutate, rule, sev] of cases) test(name, () => expect(rules(withCopy(mutate), sev ?? "error")).toContain(rule));

  test("an invalid file is left out of the index and the rest still loads", () => {
    const t = withCopy((r) => writeFileSync(join(r, "tasks/t-p0q7ze.json"), "{ not json"));
    expect(t.tasks.has("t-p0q7ze")).toBe(false);
    expect(t.tasks.size).toBe(19);
  });
  test("CRLF is a formatting warning, not an error", () => {
    const t = withCopy((r) => { const p = join(r, "tasks/t-p0q7ze.json"); writeFileSync(p, readFileSync(p, "utf8").replace(/\n/g, "\r\n")); });
    expect(rules(t, "warning")).toContain("format");
    expect(summarize(t).errors).toBe(0);
    expect(t.tasks.has("t-p0q7ze")).toBe(true);
  });
  test("unknown keys are kept and reported as a warning", () => {
    const t = withCopy((r) => edit(r, "tasks/t-p0q7ze.json", (o) => ({ ...o, estimate: 3 })));
    expect(rules(t, "warning")).toContain("unknown-key");
    expect(t.tasks.get("t-p0q7ze")!.estimate).toBe(3);
  });
  test("a leftover journal.json from the removed Journal feature is ignored without any problem", () => {
    const t = withCopy((r) => writeFileSync(join(r, "journal/2026/11/24/journal.json"), canonicalJson({ date: "2026-11-24", done: [], plan: [], blockers: [], createdAt: "2026-11-24T09:00:00Z", updatedAt: "2026-11-24T09:00:00Z" })));
    expect(t.problems).toEqual([]);
  });
  test("a task-id marker left in a day log by an older version is not a problem", () => {
    const t = withCopy((r) => { const p = join(r, "journal/2026/11/24/day-log.md"); writeFileSync(p, readFileSync(p, "utf8") + "- [x] Gone <!-- t-000000 -->\n"); });
    expect(t.problems).toEqual([]);
  });
  test("day-state files from older versions (promoteTasks, promoted, step 4) still validate", () => {
    const t = withCopy((r) => edit(r, "journal/2026/11/24/day-state.json", (o) => ({ ...o, shutdown: { ...o.shutdown, step: 4, promoted: ["t-k3j9x2"], checklist: { ...o.shutdown.checklist, promoteTasks: true } } })));
    expect(t.problems).toEqual([]);
  });
  test("day-state shutdown step above 4 is an error", () => {
    const t = withCopy((r) => edit(r, "journal/2026/11/24/day-state.json", (o) => ({ ...o, shutdown: { ...o.shutdown, step: 5 } })));
    expect(rules(t)).toContain("shutdown-step");
  });
  test("day-state needs only reviewRisks, dayLog and breadcrumbs in the shutdown checklist", () => {
    const t = withCopy((r) => edit(r, "journal/2026/11/24/day-state.json", (o) => ({ ...o, shutdown: { ...o.shutdown, checklist: { reviewRisks: true, dayLog: true } } })));
    expect(rules(t)).toContain("shutdown-checklist");
  });
  test("bad person color", () => {
    const t = withCopy((r) => edit(r, "people/anna-m.json", (o) => ({ ...o, color: "crimson" })));
    expect(rules(t)).toContain("format");
  });
  test("bad initiative color", () => {
    const t = withCopy((r) => edit(r, "initiatives/website-relaunch.json", (o) => ({ ...o, color: "crimson" })));
    expect(rules(t)).toContain("format");
  });
  test("bad hex color formats on project, person, and initiative", () => {
    for (const bad of ["#fff", "#AABBCC", "#12345g", "2457d6"]) {
      const t = withCopy((r) => edit(r, "projects/website.json", (o) => ({ ...o, color: bad })));
      expect(rules(t)).toContain("format");
    }
  });
  test("accepts lowercase 6-digit hex colors on person, initiative, and project", () => {
    const t = withCopy((r) => {
      edit(r, "people/anna-m.json", (o) => ({ ...o, color: "#e11d48" }));
      edit(r, "initiatives/website-relaunch.json", (o) => ({ ...o, color: "#0ea5e9" }));
      edit(r, "projects/website.json", (o) => ({ ...o, color: "#16a34a" }));
    });
    expect(t.problems).toEqual([]);
  });
});

describe("rankBetween", () => {
  test("is strictly between, lowercase, never ends in a (random walk)", () => {
    const ranks = [rankBetween()];
    for (let i = 0; i < 2000; i++) {
      const at = Math.floor(Math.random() * (ranks.length + 1));
      const r = rankBetween(ranks[at - 1], ranks[at]);
      if (at > 0) expect(r > ranks[at - 1]).toBe(true);
      if (at < ranks.length) expect(r < ranks[at]).toBe(true);
      expect(RANK_RE.test(r)).toBe(true);
      ranks.splice(at, 0, r);
    }
    expect([...ranks].sort()).toEqual(ranks);
  });
  test("rankAfter appends with short ranks", () => {
    let r: string | undefined;
    const seen: string[] = [];
    for (let i = 0; i < 300; i++) { const n = rankAfter(r); if (r) expect(n > r).toBe(true); expect(RANK_RE.test(n)).toBe(true); seen.push(n); r = n; }
    expect(r!.length).toBeLessThanOrEqual(26);
    expect(rankAfter("n")).toBe("o");
    expect(rankAfter("zz")).toBe("zzn");
  });
});
