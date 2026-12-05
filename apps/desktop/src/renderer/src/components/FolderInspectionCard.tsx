import type { FolderInspection } from "@intheloop/core/ipc-contract";
import { pluralize } from "../utils/date";

const STATE_MESSAGE: Record<FolderInspection["state"], string> = {
  empty: "This folder is empty. Set it up as an InTheLoop data folder? Nothing else is changed.",
  incomplete:
    "Some standard files are missing. Setting up creates only the missing ones; your existing files are not changed.",
  invalid:
    "Some files could not be read. Fix them in a text editor, then choose the folder again.",
  ready: "This folder is ready to open.",
};

function countsLine(counts: Record<string, number>): string {
  const parts: [string, string, string?][] = [
    ["people", "person", "people"],
    ["initiatives", "initiative"],
    ["projects", "project"],
    ["tasks", "task"],
    ["rules", "repeat rule"],
  ];
  return parts
    .map(([key, one, many]) => {
      const n = counts[key] ?? 0;
      return `${n} ${pluralize(n, one, many)}`;
    })
    .join(" · ");
}

export interface FolderInspectionCardProps {
  inspection: FolderInspection;
  busy?: boolean;
  headingId?: string;
  onSetup: () => void;
  onCancel?: () => void;
}

/** Reusable folder inspection summary showing missing/invalid standard files and setup action. */
export function FolderInspectionCard({
  inspection,
  busy = false,
  headingId = "folder-check-heading",
  onSetup,
  onCancel,
}: FolderInspectionCardProps) {
  const canSetup = inspection.state === "empty" || inspection.state === "incomplete";

  return (
    <section className="card" aria-labelledby={headingId}>
      <h2 id={headingId} className="sech">
        Folder check
      </h2>
      <p className="mono small">{inspection.path}</p>
      <p>{STATE_MESSAGE[inspection.state]}</p>
      <div className="problems-list">
        {inspection.files.map((f) => (
          <div key={f.path} className="problem-item">
            <div className="problem-meta">
              <strong className="mono">{f.path}</strong>
              {f.message && <span className="small">{f.message}</span>}
            </div>
            <span
              className={
                f.status === "ok"
                  ? "chip c-green"
                  : f.status === "missing"
                    ? "chip c-orange"
                    : "badge-danger"
              }
            >
              {f.status === "ok" ? "Found" : f.status === "missing" ? "Missing" : "Invalid"}
            </span>
          </div>
        ))}
      </div>
      <p className="small muted">
        {countsLine(inspection.counts)} · {inspection.filesChecked}{" "}
        {pluralize(inspection.filesChecked, "file")} checked
        {inspection.errors > 0 &&
          ` · ${inspection.errors} ${pluralize(inspection.errors, "error")}`}
      </p>
      {inspection.problems
        .filter((p) => p.severity === "error" && !inspection.files.some((f) => f.path === p.path))
        .slice(0, 5)
        .map((p, i) => (
          <div key={`${p.path}-${i}`} className="err">
            <span className="mono">{p.path}</span>: {p.message}
          </div>
        ))}
      {(canSetup || onCancel) && (
        <div className="welcome-actions">
          {canSetup && (
            <button type="button" className="btn pri-b" disabled={busy} onClick={onSetup}>
              Set up missing files
            </button>
          )}
          {onCancel && (
            <button type="button" className="btn" disabled={busy} onClick={onCancel}>
              Close
            </button>
          )}
        </div>
      )}
    </section>
  );
}
