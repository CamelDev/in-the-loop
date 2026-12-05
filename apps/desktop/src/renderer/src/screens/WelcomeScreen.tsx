import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { FolderInspection } from "@intheloop/core/ipc-contract";
import { queryKeys, useWorkspaces } from "../api/queries";
import { BrandMark } from "../components/BrandMark";
import { FolderInspectionCard } from "../components/FolderInspectionCard";
import { formatErrorMessage } from "../utils/date";

/** First-run and missing-folder screen allowing the user to open or initialize a data folder. */
export function WelcomeScreen() {
  const queryClient = useQueryClient();
  const workspacesQuery = useWorkspaces();
  const savedWorkspaces = workspacesQuery.data?.workspaces ?? [];

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<FolderInspection | null>(null);

  const handleSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.intheloop.meta.repairDataFolder();
      if (res.changed) {
        setInspection(null);
        await queryClient.invalidateQueries({ queryKey: queryKeys.meta });
        await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleChoose = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.intheloop.meta.chooseDataFolder();
      setInspection(res.inspection ?? null);
      if (res.changed) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.meta });
        await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    setInspection(null);
    try {
      const res = await window.intheloop.meta.createDataFolder();
      if (res.changed) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.meta });
        await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSaved = async (id: string) => {
    if (!window.intheloop?.workspaces?.switch) return;
    setBusy(true);
    setError(null);
    setInspection(null);
    try {
      const next = await window.intheloop.workspaces.switch(id);
      queryClient.setQueryData(queryKeys.workspaces, next);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveSaved = async (id: string) => {
    if (!window.intheloop?.workspaces?.remove) return;
    setBusy(true);
    setError(null);
    try {
      const next = await window.intheloop.workspaces.remove(id);
      queryClient.setQueryData(queryKeys.workspaces, next);
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="welcome-page">
      <section className="welcome-card" aria-labelledby="welcome-heading">
        <div className="brand">
          <BrandMark />
          InTheLoop
        </div>
        <h1 id="welcome-heading">Choose a data folder</h1>
        <p className="sub">
          InTheLoop stores your tasks, notes, day logs, and schedule as plain JSON and Markdown
          files in a folder you control.
        </p>

        {error && (
          <div className="err" role="alert">
            {error}
          </div>
        )}

        {savedWorkspaces.length > 0 && (
          <section className="card" aria-labelledby="saved-workspaces-heading">
            <h2 id="saved-workspaces-heading" className="sech">
              Saved workspaces
            </h2>
            <div className="workspace-list">
              {savedWorkspaces.map((ws) => (
                <div key={ws.id} className="workspace-row">
                  <div className="workspace-row-meta">
                    <div className="workspace-row-title-line">
                      <strong>{ws.name}</strong>
                      {!ws.exists && <span className="chip c-orange">Missing</span>}
                    </div>
                    <span className="mono small muted workspace-row-path">{ws.path}</span>
                  </div>
                  <div className="workspace-row-actions">
                    {ws.exists && (
                      <button
                        type="button"
                        className="btn sm pri-b"
                        aria-label={`Open ${ws.name}`}
                        disabled={busy}
                        onClick={() => void handleOpenSaved(ws.id)}
                      >
                        Open
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Remove ${ws.name}`}
                      disabled={busy}
                      onClick={() => void handleRemoveSaved(ws.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {inspection && (
          <FolderInspectionCard
            inspection={inspection}
            busy={busy}
            onSetup={() => void handleSetup()}
          />
        )}

        <div className="welcome-actions">
          <button
            type="button"
            className="btn pri-b"
            disabled={busy}
            onClick={() => void handleChoose()}
          >
            Choose data folder
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void handleCreate()}
          >
            Create data folder
          </button>
        </div>
      </section>
    </main>
  );
}
