import type { Task } from "../api/types";

export interface DependencyBadgeProps {
  task: Task;
  tasksById?: ReadonlyMap<string, Task>;
}

function ChainLinkIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="dep-icon"
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/**
 * Compact yellow chain-link icon indicator for a task's `dependsOn` prerequisites.
 * When `tasksById` is supplied, distinguishes unfinished prerequisites from completed ones
 * and lists prerequisite titles in the tooltip.
 */
export function DependencyBadge({ task, tasksById }: DependencyBadgeProps) {
  const deps = task.dependsOn;
  if (!deps || deps.length === 0) return null;

  if (tasksById) {
    const resolved = deps.map((id) => ({ id, task: tasksById.get(id) }));
    const open = resolved.filter((r) => r.task?.status !== "done");
    const titles = resolved.map((r) => r.task?.title ?? r.id);
    if (open.length === 0) {
      return (
        <span
          className="dep-chip dep-chip-ready"
          role="img"
          title={`Dependencies done: ${titles.join(", ")}`}
          aria-label={`${deps.length} ${deps.length === 1 ? "dependency" : "dependencies"} done`}
        >
          <ChainLinkIcon />
        </span>
      );
    }
    const openTitles = open.map((r) => r.task?.title ?? r.id);
    return (
      <span
        className="dep-chip"
        role="img"
        title={`Depends on: ${openTitles.join(", ")}`}
        aria-label={`Depends on ${open.length} open ${open.length === 1 ? "task" : "tasks"}`}
      >
        <ChainLinkIcon />
      </span>
    );
  }

  return (
    <span
      className="dep-chip"
      role="img"
      title={`Depends on ${deps.length} ${deps.length === 1 ? "task" : "tasks"}`}
      aria-label={`Depends on ${deps.length} ${deps.length === 1 ? "task" : "tasks"}`}
    >
      <ChainLinkIcon />
    </span>
  );
}
