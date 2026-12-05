import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useProblems, useProjects } from "../api/queries";
import { BackLink } from "../components/NavigationHistory";
import { formatErrorMessage } from "../utils/date";

/** Displays file validation problems, formatting fixes, and blocked multi-file intents. */
export function ProblemsScreen() {
  const queryClient = useQueryClient();
  const problemsQuery = useProblems();
  const [actionError, setActionError] = useState<string | null>(null);
  const [validateSummary, setValidateSummary] = useState<string | null>(null);
  const projectsQuery = useProjects();
  const [pickedProject, setPickedProject] = useState<Record<string, string>>({});
  const activeProjects = (projectsQuery.data ?? []).map((e) => e.data).filter((p) => !p.archived);

  const assignProjectMutation = useMutation({
    mutationFn: ({ path, project }: { path: string; project: string }) =>
      window.intheloop.meta.assignProject(path, project),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.problems });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const fixFormatMutation = useMutation({
    mutationFn: (path: string) => window.intheloop.meta.fixFormat(path),
    onSuccess: () => {
      setActionError(null);
      refreshAll();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const retryIntentMutation = useMutation({
    mutationFn: (id: string) => window.intheloop.meta.retryIntent(id),
    onSuccess: () => {
      setActionError(null);
      refreshAll();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const discardIntentMutation = useMutation({
    mutationFn: (id: string) => window.intheloop.meta.discardIntent(id),
    onSuccess: () => {
      setActionError(null);
      refreshAll();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const setupMutation = useMutation({
    mutationFn: () => window.intheloop.meta.repairDataFolder(),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const validateMutation = useMutation({
    mutationFn: () => window.intheloop.meta.validate(),
    onSuccess: (res) => {
      setActionError(null);
      setValidateSummary(
        `Checked ${res.filesChecked} files: ${res.errors} errors, ${res.warnings} warnings.`,
      );
      refreshAll();
    },
    onError: (err) => setActionError(formatErrorMessage(err)),
  });

  const problems = problemsQuery.data?.problems ?? [];
  const blockedIntents = problemsQuery.data?.blockedIntents ?? [];
  const missingStandardFiles = problems.filter(
    (p) => p.rule === "missing" && (p.path === "config.json" || p.path === "schedule.json"),
  );

  return (
    <main className="single-col">
      <div className="card-head">
        <div>
          <h1>Data folder problems</h1>
          <p className="sub">
            Invalid files are skipped so the rest of your workspace stays usable.
          </p>
        </div>
        <div className="welcome-actions">
          <button
            type="button"
            className="btn"
            disabled={validateMutation.isPending}
            onClick={() => validateMutation.mutate()}
          >
            Re-validate
          </button>
          <BackLink className="btn" />
        </div>
      </div>

      {validateSummary && (
        <div className="warn" role="status">
          {validateSummary}
        </div>
      )}

      {actionError && (
        <div className="err" role="alert">
          {actionError}
        </div>
      )}

      {problemsQuery.isLoading && <p className="muted">Checking problems…</p>}

      {missingStandardFiles.length > 0 && (
        <div className="card">
          <p>
            This folder is missing {missingStandardFiles.map((p) => p.path).join(" and ")}. Set up
            creates only the missing standard files and never overwrites an existing one.
          </p>
          <div className="welcome-actions">
            <button
              type="button"
              className="btn pri-b"
              disabled={setupMutation.isPending}
              onClick={() => setupMutation.mutate()}
            >
              Set up missing files
            </button>
          </div>
        </div>
      )}

      <section className="sec" aria-labelledby="file-problems-heading">
        <h2 id="file-problems-heading" className="sech">
          File problems ({problems.length})
        </h2>
        {problems.length === 0 ? (
          <div className="card">
            <span className="muted">No file problems found.</span>
          </div>
        ) : (
          <div className="problems-list">
            {problems.map((problem, idx) => (
              <div key={`${problem.path}-${problem.rule}-${idx}`} className="problem-item">
                <div className="problem-meta">
                  <div>
                    <strong className="mono">{problem.path}</strong>{" "}
                    <span className={problem.severity === "error" ? "badge-danger" : "chip c-gray"}>
                      {problem.severity}
                    </span>{" "}
                    <span className="chip c-gray">{problem.rule}</span>
                  </div>
                  <span>{problem.message}</span>
                </div>
                {problem.rule === "no-project" && (
                  <div className="problem-actions">
                    <label className="sr-only" htmlFor={`assign-project-${idx}`}>
                      Project for {problem.path}
                    </label>
                    <select
                      id={`assign-project-${idx}`}
                      className="input"
                      value={pickedProject[problem.path] ?? ""}
                      disabled={assignProjectMutation.isPending}
                      onChange={(e) =>
                        setPickedProject((prev) => ({ ...prev, [problem.path]: e.target.value }))
                      }
                    >
                      <option value="">Choose a project…</option>
                      {activeProjects.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn sm pri-b"
                      disabled={assignProjectMutation.isPending || !pickedProject[problem.path]}
                      onClick={() =>
                        assignProjectMutation.mutate({
                          path: problem.path,
                          project: pickedProject[problem.path]!,
                        })
                      }
                    >
                      Assign project
                    </button>
                  </div>
                )}
                {problem.rule === "format" && problem.severity === "warning" && (
                  <div className="problem-actions">
                    <button
                      type="button"
                      className="btn sm"
                      disabled={fixFormatMutation.isPending}
                      onClick={() => fixFormatMutation.mutate(problem.path)}
                    >
                      Fix formatting
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="sec" aria-labelledby="blocked-intents-heading">
        <h2 id="blocked-intents-heading" className="sech">
          Blocked operations ({blockedIntents.length})
        </h2>
        {blockedIntents.length === 0 ? (
          <div className="card">
            <span className="muted">No blocked operations.</span>
          </div>
        ) : (
          <div className="problems-list">
            {blockedIntents.map((intent) => (
              <div key={intent.record.id} className="problem-item">
                <div className="problem-meta">
                  <div>
                    <strong>{intent.record.operation}</strong>{" "}
                    <span className="mono small muted">{intent.record.id}</span>
                  </div>
                  <div className="small muted">
                    Conflicting file: <span className="mono">{intent.conflictingPath}</span>
                  </div>
                  <span>{intent.reason}</span>
                </div>
                <div className="problem-actions">
                  <button
                    type="button"
                    className="btn sm pri-b"
                    disabled={retryIntentMutation.isPending || discardIntentMutation.isPending}
                    onClick={() => retryIntentMutation.mutate(intent.record.id)}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    className="btn sm danger"
                    disabled={retryIntentMutation.isPending || discardIntentMutation.isPending}
                    onClick={() => discardIntentMutation.mutate(intent.record.id)}
                  >
                    Discard
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
