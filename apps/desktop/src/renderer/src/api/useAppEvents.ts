import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { playChime } from "../utils/chime";
import { queryKeys, type AboutSignal, type ShutdownDueSignal } from "./queries";
import type { CoreNoticeEvent, FocusSnapshot, ShutdownDueEvent } from "./types";

const NOTICE_BANNER_TIMEOUT_MS = 10_000;

export interface UseAppEventsOptions {
  onShutdownDue?: (payload: ShutdownDueEvent) => void;
}

/**
 * Subscribes once per main-process IPC event and keeps TanStack Query caches
 * synchronized with disk changes, scheduler runs, day transitions, clock ticks,
 * focus timer updates, shutdown prompts, and notification notices.
 */
export function useAppEvents(options?: UseAppEventsOptions): void {
  const queryClient = useQueryClient();
  const onShutdownDueRef = useRef(options?.onShutdownDue);
  onShutdownDueRef.current = options?.onShutdownDue;

  useEffect(() => {
    const events = window.intheloop?.events;
    if (!events) return;

    let noticeTimer: ReturnType<typeof setTimeout> | undefined;

    const unsubChanged = events.on("changed", (ev) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.rulesRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });

      if (ev.kind === "person") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.people });
      } else if (ev.kind === "project") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      } else if (ev.kind === "initiative") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.initiatives });
      } else if (ev.kind === "task" || ev.kind === "rule") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.people });
        void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      } else if (ev.kind === "config") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.clock });
        void queryClient.invalidateQueries({ queryKey: queryKeys.settingsRoot });
      } else if (ev.kind === "schedule") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.clock });
        void queryClient.invalidateQueries({ queryKey: queryKeys.settingsRoot });
        void queryClient.invalidateQueries({ queryKey: queryKeys.focusState });
      } else if (ev.kind === "day-state") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.focusState });
        void queryClient.invalidateQueries({ queryKey: queryKeys.dayStateRoot });
      }
    });

    const unsubProblems = events.on("problems", (payload) => {
      queryClient.setQueryData(queryKeys.problems, payload);
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
    });

    const unsubScheduled = events.on("scheduled", () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.rulesRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
    });

    const unsubDataFolder = events.on("dataFolderChanged", () => {
      const isDataQuery = (q: { queryKey: readonly unknown[] }) =>
        q.queryKey[0] !== "theme" &&
        q.queryKey[0] !== "about" &&
        q.queryKey[0] !== "workspaces";

      // Evict only inactive queries from the previous workspace; removing active
      // queries detaches mounted observers (such as useMeta) so invalidateQueries
      // can no longer refetch them.
      queryClient.removeQueries({
        type: "inactive",
        predicate: isDataQuery,
      });
      queryClient.setQueryData(queryKeys.noticeBanner, null);
      void queryClient.invalidateQueries({ predicate: isDataQuery });
    });

    const unsubWorkspaces = events.on("workspaces", (state) => {
      queryClient.setQueryData(queryKeys.workspaces, state);
    });

    const unsubDayChanged = events.on("dayChanged", () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.rulesRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clock });
      void queryClient.invalidateQueries({ queryKey: queryKeys.focusState });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayStateRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
    });

    const unsubClock = events.on("clock", (snapshot) => {
      queryClient.setQueryData(queryKeys.clock, snapshot);
    });

    const unsubBlockChanged = events.on("blockChanged", () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
    });

    const unsubFocus = events.on("focus", (payload) => {
      queryClient.setQueryData(queryKeys.focusState, payload as unknown as FocusSnapshot);
    });

    const unsubShutdownDue = events.on("shutdownDue", (rawPayload) => {
      const payload = rawPayload as ShutdownDueEvent;
      void queryClient.invalidateQueries({ queryKey: queryKeys.shutdownRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayStateRoot });
      onShutdownDueRef.current?.(payload);
      if (payload.autoOpen === true || (payload.autoOpen === undefined && !payload.late)) {
        queryClient.setQueryData<ShutdownDueSignal | null>(queryKeys.shutdownDueSignal, (prev) => ({
          date: payload.date,
          seq: (prev?.seq ?? 0) + 1,
        }));
      }
    });

    const unsubNotice = events.on("notice", (rawPayload) => {
      const payload = rawPayload as CoreNoticeEvent;
      if (payload.playSound) {
        playChime();
      }
      const isFallback =
        payload.fallback === true || (payload.fallback === undefined && !payload.playSound);
      if (isFallback && payload.message) {
        queryClient.setQueryData(queryKeys.noticeBanner, payload.message);
        if (noticeTimer !== undefined) {
          clearTimeout(noticeTimer);
        }
        noticeTimer = setTimeout(() => {
          noticeTimer = undefined;
          queryClient.setQueryData(queryKeys.noticeBanner, null);
        }, NOTICE_BANNER_TIMEOUT_MS);
      }
    });

    const unsubAbout = events.on("about", (info) => {
      queryClient.setQueryData<AboutSignal | null>(queryKeys.aboutSignal, (prev) => ({
        info,
        seq: (prev?.seq ?? 0) + 1,
      }));
    });

    const unsubTheme = events.on("theme", (state) => {
      queryClient.setQueryData(queryKeys.theme, state);
    });

    return () => {
      if (noticeTimer !== undefined) {
        clearTimeout(noticeTimer);
      }
      unsubChanged();
      unsubProblems();
      unsubScheduled();
      unsubDataFolder();
      unsubDayChanged();
      unsubClock();
      unsubBlockChanged();
      unsubFocus();
      unsubShutdownDue();
      unsubNotice();
      unsubAbout();
      unsubTheme();
      unsubWorkspaces();
    };
  }, [queryClient]);
}
