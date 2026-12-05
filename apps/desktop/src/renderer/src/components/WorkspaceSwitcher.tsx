import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type { FolderInspection } from "@intheloop/core/ipc-contract";
import { queryKeys, useMeta, useWorkspaces } from "../api/queries";
import type { WorkspaceSummary } from "../api/types";
import { formatErrorMessage } from "../utils/date";
import { FolderInspectionCard } from "./FolderInspectionCard";
import { NavIcon } from "./NavIcon";

function pathBasename(folderPath: string): string {
  const parts = folderPath.split(/[/\\]+/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : folderPath;
}

/** Sidebar workspace switcher dropdown supporting switching, adding, creating, and managing workspaces. */
export function WorkspaceSwitcher() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const metaQuery = useMeta();
  const workspacesQuery = useWorkspaces();

  const data = workspacesQuery.data;
  const workspaces = data?.workspaces ?? [];
  const activeId = data?.activeId ?? null;
  const currentPath = data?.currentPath ?? metaQuery.data?.dataPath ?? null;
  const activeWs = activeId ? workspaces.find((w) => w.id === activeId) : undefined;
  const displayName =
    activeWs?.name ?? (currentPath ? pathBasename(currentPath) : "No workspace");
  const badgeLetter = Array.from(displayName.trim())[0]?.toUpperCase() ?? "U";

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<FolderInspection | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const getEnabledMenuItems = (): HTMLButtonElement[] => {
    if (!menuRef.current) return [];
    return Array.from(
      menuRef.current.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)'),
    );
  };

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const items = getEnabledMenuItems();
    const activeItem = items.find((el) => el.getAttribute("aria-checked") === "true");
    (activeItem ?? items[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!inspection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        e.stopPropagation();
        setInspection(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [inspection, busy]);

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = getEnabledMenuItems();
    if (items.length === 0) return;
    const idx = items.findIndex((el) => el === document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const handleSwitch = async (ws: WorkspaceSummary) => {
    setOpen(false);
    triggerRef.current?.focus();
    if (ws.isActive || !ws.exists || busy || !window.intheloop?.workspaces?.switch) return;
    setBusy(true);
    setError(null);
    try {
      const nextState = await window.intheloop.workspaces.switch(ws.id);
      queryClient.setQueryData(queryKeys.workspaces, nextState);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddExisting = async () => {
    setOpen(false);
    if (busy || !window.intheloop?.workspaces?.addExisting) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.intheloop.workspaces.addExisting();
      queryClient.setQueryData(queryKeys.workspaces, res.state);
      if (res.inspection) {
        setInspection(res.inspection);
      } else if (res.changed) {
        await queryClient.invalidateQueries();
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setOpen(false);
    if (busy || !window.intheloop?.workspaces?.create) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.intheloop.workspaces.create();
      queryClient.setQueryData(queryKeys.workspaces, res.state);
      if (res.changed) {
        await queryClient.invalidateQueries();
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRepair = async () => {
    if (busy || !window.intheloop?.meta?.repairDataFolder) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.intheloop.meta.repairDataFolder();
      if (res.changed) {
        setInspection(null);
        await queryClient.invalidateQueries();
      }
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleManage = () => {
    setOpen(false);
    navigate("/settings/data");
  };

  return (
    <div className="workspace-switcher" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="workspace-trigger"
        title={currentPath ?? displayName}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setError(null);
          setOpen((prev) => !prev);
        }}
      >
        <span className="sr-only">Workspace: </span>
        <span className="workspace-badge" aria-hidden="true">
          {badgeLetter}
        </span>
        <span className="workspace-trigger-name">{displayName}</span>
        <NavIcon name="chevronDown" size={14} className="workspace-chevron" />
      </button>

      {error && (
        <div className="err workspace-error" role="alert">
          {error}
        </div>
      )}

      {open && (
        <div
          ref={menuRef}
          className="workspace-menu"
          role="menu"
          aria-label="Workspaces"
          onKeyDown={handleMenuKeyDown}
        >
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              type="button"
              role="menuitemradio"
              aria-checked={ws.isActive}
              disabled={!ws.exists || busy}
              className={ws.isActive ? "workspace-menu-item on" : "workspace-menu-item"}
              title={ws.path}
              onClick={() => void handleSwitch(ws)}
            >
              <span className="workspace-menu-meta">
                <span className="workspace-menu-title">{ws.name}</span>
                <span className="workspace-menu-path mono small muted">{ws.path}</span>
              </span>
              {!ws.exists ? (
                <span className="chip c-orange">Missing</span>
              ) : (
                ws.isActive && (
                  <span className="workspace-menu-check" aria-hidden="true">
                    ✓
                  </span>
                )
              )}
            </button>
          ))}

          {activeId === null && currentPath && (
            <div className="workspace-menu-note small muted" title={currentPath}>
              External folder: <span className="mono">{pathBasename(currentPath)}</span>
            </div>
          )}

          {(workspaces.length > 0 || (activeId === null && currentPath)) && (
            <div className="workspace-menu-divider" role="separator" />
          )}

          <button
            type="button"
            role="menuitem"
            className="workspace-menu-item workspace-menu-action"
            disabled={busy}
            onClick={() => void handleAddExisting()}
          >
            <NavIcon name="workspace" size={16} className="nav-icon" />
            <span>Open existing folder…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="workspace-menu-item workspace-menu-action"
            disabled={busy}
            onClick={() => void handleCreate()}
          >
            <span>+ Create new workspace…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="workspace-menu-item workspace-menu-action"
            onClick={handleManage}
          >
            <NavIcon name="settings" size={16} className="nav-icon" />
            <span>Manage workspaces…</span>
          </button>
        </div>
      )}

      {inspection && (
        <div className="modal-backdrop">
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-folder-check-heading"
          >
            <FolderInspectionCard
              inspection={inspection}
              busy={busy}
              headingId="workspace-folder-check-heading"
              onSetup={() => void handleRepair()}
              onCancel={() => setInspection(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
