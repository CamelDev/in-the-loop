import { describe, expect, test } from "bun:test";
import { isTriageTask } from "../src/query.ts";
import type { Task } from "../src/types.ts";

function task(over: Partial<Task> = {}): Task {
  const base: Task = {
    id: "t-triage",
    title: "Something",
    status: "todo",
    priority: "normal",
    risk: false,
    rank: "a",
    people: [],
    subtasks: [],
    createdAt: "2026-11-25T09:00:00Z",
  };
  return { ...base, ...over };
}

describe("isTriageTask: an open task with no project is in Triage", () => {
  test("no project, nothing else", () => {
    expect(isTriageTask(task())).toBe(true);
  });

  test("still in Triage with a person, an initiative or waitingOn but no project", () => {
    expect(isTriageTask(task({ people: ["sam"] }))).toBe(true);
    expect(isTriageTask(task({ initiative: "website-relaunch" }))).toBe(true);
    expect(isTriageTask(task({ waitingOn: "sam" }))).toBe(true);
  });

  test("a project takes it out of Triage", () => {
    expect(isTriageTask(task({ project: "website" }))).toBe(false);
    expect(isTriageTask(task({ project: "website", people: ["sam"] }))).toBe(false);
  });

  test("a done task is never in Triage", () => {
    expect(isTriageTask(task({ status: "done" }))).toBe(false);
  });
});
