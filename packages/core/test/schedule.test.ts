import { describe, expect, test } from "bun:test";
import cases from "../../../fixtures/schedule-cases.json";
import { describeRule, latestOccurrence, nextOccurrence, planRun, type Rule } from "../src/schedule.ts";

describe("repeat engine", () => {
  for (const c of cases.cases) {
    test(c.name, () => {
      const rule = c.rule as Rule;
      const plan = planRun([rule], [], c.today);
      expect(plan.length ? plan[0].date : null).toBe(c.expectCreate);
      expect(nextOccurrence(rule, c.today)).toBe(c.expectNext);
    });
  }
  test("an existing task for the occurrence is only marked, never duplicated", () => {
    const rule = cases.cases[0].rule as Rule;
    const plan = planRun([rule], [{ id: "t-aaaaab", recurringId: rule.id, due: "2026-11-25" }], "2026-11-25");
    expect(plan).toEqual([{ rule: rule.id, date: "2026-11-25", action: "mark-only", existingTask: "t-aaaaab" }]);
  });
  test("latestOccurrence never returns a date after endDate", () => {
    const rule = { ...(cases.cases[0].rule as Rule), endDate: "2026-11-22" };
    expect(latestOccurrence(rule, "2026-11-30")).toBe("2026-11-22");
  });
  for (const d of cases.describe) test("describe: " + d.text, () => expect(describeRule(d.rule as Rule)).toBe(d.text));
});
