import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MarkdownDoc } from "../api/types";
import { queryKeys, useDayLog, useMeta } from "../api/queries";
import { formatLongDate } from "../utils/date";
import { renderSafeMarkdown } from "../utils/markdown";
import { DayLogEditor } from "./DayLogEditor";

export interface DayEventModalProps {
  open: boolean;
  date: string;
  onClose: () => void;
}

/**
 * View/Edit modal for a day's day log (day-log.md).
 */
export function DayEventModal({ open, date, onClose }: DayEventModalProps) {
  const queryClient = useQueryClient();
  const metaQuery = useMeta();
  const readOnly = Boolean(metaQuery.data?.readOnly);

  // Always open the editor; fall back to read-only view only when the data folder is read-only.
  const mode = readOnly ? "view" : "edit";
  const requestCloseRef = useRef<() => void>(onClose);
  requestCloseRef.current = onClose;

  // ---------- Day log state ----------
  const dayLogQuery = useDayLog(date, { enabled: open });
  const [dumpDraft, setDumpDraft] = useState("");
  const [dumpConflict, setDumpConflict] = useState<MarkdownDoc | null>(null);
  const saveDumpRef = useRef<(() => Promise<MarkdownDoc | null>) | null>(null);

  useEffect(() => {
    if (!open) return;
    setDumpConflict(null);
  }, [open, date]);

  // Sync loaded day log data
  useEffect(() => {
    if (!open || !dayLogQuery.data) return;
    setDumpDraft(dayLogQuery.data.text);
  }, [open, date, dayLogQuery.data]);

  // Escape to close (yield when a nested task detail dialog is open on top)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (document.querySelector(".task-detail-modal")) {
          return;
        }
        e.preventDefault();
        requestCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestCloseRef.current();
      }}
    >
      <div
        className="modal-dialog day-event-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-event-modal-title"
      >
        <div className="day-event-modal-head">
          <div>
            <h2 id="day-event-modal-title">Day log · {formatLongDate(date)}</h2>
            <p className="muted small" style={{ margin: "2px 0 0" }}>
              End-of-day routine note · Breadcrumbs &amp; thoughts
            </p>
          </div>
          <div className="day-event-modal-head-actions">
            <button
              type="button"
              className="btn sm"
              aria-label="Close modal"
              onClick={() => requestCloseRef.current()}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="day-event-modal-body">
          {dayLogQuery.isLoading ? (
            <p className="muted">Loading day log…</p>
          ) : dayLogQuery.data ? (
            mode === "view" ? (
              <div className="day-event-markdown-view">
                {dayLogQuery.data.exists || dumpDraft !== dayLogQuery.data.text ? (
                  <div
                    className="markdown-preview"
                    dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(dumpDraft) }}
                  />
                ) : (
                  <p className="muted">
                    No day log written for {formatLongDate(date)} yet. Switch to{" "}
                    <strong>Edit</strong> to start one.
                  </p>
                )}
              </div>
            ) : (
              <DayLogEditor
                date={date}
                initialData={dayLogQuery.data}
                draft={dumpDraft}
                onDraftChange={setDumpDraft}
                onSavedDoc={(saved) => {
                  setDumpConflict(null);
                  queryClient.setQueryData(queryKeys.dayLogDay(date), {
                    ...dayLogQuery.data,
                    exists: saved.exists,
                    text: saved.text,
                    etag: saved.etag,
                  });
                  void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogListRoot });
                  void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
                }}
                onConflict={(current) => setDumpConflict(current)}
                conflictDoc={dumpConflict}
                onResolveReload={() => {
                  if (!dumpConflict) return;
                  setDumpDraft(dumpConflict.text);
                  setDumpConflict(null);
                  void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogDay(date) });
                }}
                onResolveKeepMine={async () => {
                  if (!dumpConflict) return;
                  const saved = await window.intheloop.dayLog.save(
                    date,
                    dumpDraft,
                    dumpConflict.etag,
                  );
                  setDumpConflict(null);
                  queryClient.setQueryData(queryKeys.dayLogDay(date), {
                    ...dayLogQuery.data,
                    exists: saved.exists,
                    text: saved.text,
                    etag: saved.etag,
                  });
                  void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogListRoot });
                }}
                saveRef={saveDumpRef}
                readOnly={readOnly}
              />
            )
          ) : null}

        </div>
      </div>
    </div>
  );
}
