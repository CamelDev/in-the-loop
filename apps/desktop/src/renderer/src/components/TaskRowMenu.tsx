import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QuickMoveAction, Task, UpdateTaskPatch } from "../api/types";
import { queryKeys } from "../api/queries";
import { formatErrorMessage } from "../utils/date";

/** Approximate height of the row action menu, used to decide whether to open it upwards. */
const MENU_HEIGHT = 180;

export interface TaskRowMenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export interface TaskRowMenuProps {
  taskTitle: string;
  items: TaskRowMenuItem[];
  onOpenChange?: (open: boolean) => void;
}

/**
 * Hamburger button with a fixed-position popup, so scrolling panes cannot clip it.
 * Opens upwards near the bottom of the window; closes on outside click, Escape, scroll or resize.
 */
export function TaskRowMenu({ taskTitle, items, onOpenChange }: TaskRowMenuProps) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    let scrollAttached = false;
    const rafId = window.requestAnimationFrame(() => {
      scrollAttached = true;
      window.addEventListener("scroll", close, true);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      if (scrollAttached) {
        window.removeEventListener("scroll", close, true);
      }
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <div className="row-menu" ref={rootRef} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="row-menu-btn"
        aria-label={`Actions for ${taskTitle}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          if (open) {
            setPos(null);
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const right = Math.max(8, window.innerWidth - rect.right);
          const openUp = window.innerHeight - rect.bottom < MENU_HEIGHT + 12;
          setPos(
            openUp
              ? { bottom: window.innerHeight - rect.top + 4, right }
              : { top: rect.bottom + 4, right },
          );
        }}
      >
        <span aria-hidden="true">☰</span>
      </button>
      {open && (
        <div className="row-menu-pop" role="menu" style={pos}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className="row-menu-item"
              disabled={item.disabled}
              onClick={() => {
                setPos(null);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Quick-move and risk/blocked toggle mutations shared by the task row menus. */
export function useTaskRowActions(callbacks: {
  onError: (message: string) => void;
  onSuccess?: () => void;
}) {
  const queryClient = useQueryClient();
  const refresh = () => {
    callbacks.onSuccess?.();
    void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
  };

  const quickMove = useMutation({
    mutationFn: ({ id, action }: { id: string; action: QuickMoveAction }) =>
      window.intheloop.tasks.quickMove(id, action),
    onSuccess: refresh,
    onError: (err) => callbacks.onError(formatErrorMessage(err)),
  });

  const complete = useMutation({
    mutationFn: (id: string) => window.intheloop.tasks.complete(id),
    onSuccess: refresh,
    onError: (err) => callbacks.onError(formatErrorMessage(err)),
  });

  const toggleFlag = useMutation({
    mutationFn: async ({ id, flag }: { id: string; flag: "risk" | "blocked" }) => {
      const current = await window.intheloop.tasks.get(id);
      const patch: UpdateTaskPatch =
        flag === "risk"
          ? { risk: !current.data.risk }
          : { blocked: current.data.blocked ? undefined : true };
      return window.intheloop.tasks.update(id, patch, current.etag);
    },
    onSuccess: refresh,
    onError: (err) => callbacks.onError(formatErrorMessage(err)),
  });

  const flagItems = (task: Task, disabled: boolean): TaskRowMenuItem[] => [
    {
      label: task.risk ? "Remove risk" : "Risk",
      disabled: disabled || toggleFlag.isPending,
      onSelect: () => toggleFlag.mutate({ id: task.id, flag: "risk" }),
    },
    {
      label: task.blocked ? "Unblock" : "Blocked",
      disabled: disabled || toggleFlag.isPending,
      onSelect: () => toggleFlag.mutate({ id: task.id, flag: "blocked" }),
    },
  ];

  const moveItems = (task: Task, disabled: boolean): TaskRowMenuItem[] => [
    ...(task.status === "todo"
      ? [
          {
            label: "Start",
            disabled: disabled || quickMove.isPending,
            onSelect: () => quickMove.mutate({ id: task.id, action: "start" }),
          },
        ]
      : []),
    ...(task.status === "in_progress"
      ? [
          {
            label: "Done",
            disabled: disabled || complete.isPending,
            onSelect: () => complete.mutate(task.id),
          },
        ]
      : []),
    {
      label: "Next day",
      disabled: disabled || quickMove.isPending,
      onSelect: () => quickMove.mutate({ id: task.id, action: "next_day" }),
    },
  ];

  return { moveItems, flagItems };
}
