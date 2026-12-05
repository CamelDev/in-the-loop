import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type { DayLogGetResult, MarkdownDoc } from "../api/types";
import { queryKeys, useDayLog, useClock, useMeta, usePeople } from "../api/queries";
import { DayLogEditor } from "../components/DayLogEditor";
import {
  addDays,
  formatErrorMessage,
  formatLongDate,
  getErrorCode,
  isValidCalendarDate,
} from "../utils/date";
import { extractMarkdownConflict } from "../utils/ui";

interface ServerDocState {
  date: string;
  exists: boolean;
  text: string;
  etag?: string;
}

function formatDayLogRelPath(date: string): string {
  const [year, month, day] = date.split("-");
  return `journal/${year}/${month}/${day}/day-log.md`;
}

/** Daily day log Markdown editor. */
export function DayLogScreen() {
  const { date: dateParam } = useParams<{ date?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const peopleQuery = usePeople();

  const readOnly = Boolean(metaQuery.data?.readOnly);
  const today = clockQuery.data?.today ?? metaQuery.data?.today;
  const activeDate = dateParam ?? today;
  const isDateValid = Boolean(activeDate && isValidCalendarDate(activeDate));

  const dayLogQuery = useDayLog(isDateValid ? activeDate : undefined);

  const [serverDoc, setServerDoc] = useState<ServerDocState | null>(null);
  const [draft, setDraft] = useState("");
  const [conflictDoc, setConflictDoc] = useState<MarkdownDoc | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingNavPath, setPendingNavPath] = useState<string | null>(null);

  const saveRef = useRef<(() => Promise<MarkdownDoc | null>) | null>(null);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const conflictRef = useRef(conflictDoc);
  conflictRef.current = conflictDoc;
  const serverDocRef = useRef(serverDoc);
  serverDocRef.current = serverDoc;

  const activePeople = useMemo(
    () => (peopleQuery.data ?? []).map((entry) => entry.data).filter((p) => !p.archived),
    [peopleQuery.data],
  );

  // Reset local editor state when switching dates.
  useEffect(() => {
    setServerDoc(null);
    setDraft("");
    setConflictDoc(null);
    setIsDirty(false);
    setActionError(null);
    setPendingNavPath(null);
  }, [activeDate]);

  // Sync loaded data unless the user has unsaved edits or an unresolved conflict.
  useEffect(() => {
    const data = dayLogQuery.data;
    if (!data || !activeDate || data.date !== activeDate) return;
    const currentServer = serverDocRef.current;
    if (currentServer && currentServer.date === activeDate && (isDirtyRef.current || conflictRef.current)) {
      return;
    }

    setServerDoc({
      date: data.date,
      exists: data.exists,
      text: data.text,
      etag: data.etag,
    });
    setDraft(data.text);
  }, [activeDate, dayLogQuery.data]);

  // Guard in-app link navigation while there are unsaved changes.
  useEffect(() => {
    if (!isDirty) return;
    const currentFull = `${location.pathname}${location.search}`;
    const onDocumentClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const target = e.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!anchor || anchor.getAttribute("target") === "_blank") return;
      const rawHref = anchor.getAttribute("href");
      if (!rawHref) return;
      if (/^https?:\/\//i.test(rawHref)) return;
      const nextPath = rawHref.startsWith("#") ? rawHref.slice(1) : rawHref;
      if (!nextPath.startsWith("/") || nextPath === currentFull) return;

      e.preventDefault();
      e.stopPropagation();
      setPendingNavPath(nextPath);
    };

    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, [isDirty, location.pathname, location.search]);

  const handleSavedDoc = useCallback(
    (doc: MarkdownDoc) => {
      if (!activeDate) return;
      setServerDoc({
        date: activeDate,
        exists: doc.exists,
        text: doc.text,
        etag: doc.etag,
      });
      setConflictDoc(null);
      queryClient.setQueryData<DayLogGetResult | undefined>(
        queryKeys.dayLogDay(activeDate),
        (prev) =>
          prev
            ? {
                ...prev,
                exists: doc.exists,
                text: doc.text,
                etag: doc.etag,
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogListRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.breadcrumbsRoot });
    },
    [activeDate, queryClient],
  );

  const handleConflict = useCallback((current: MarkdownDoc) => {
    setConflictDoc(current);
  }, []);

  const handleResolveReload = useCallback(() => {
    const current = conflictDoc;
    setConflictDoc(null);
    setActionError(null);
    if (current && activeDate) {
      setServerDoc({
        date: activeDate,
        exists: current.exists,
        text: current.text,
        etag: current.etag,
      });
      setDraft(current.text);
      queryClient.setQueryData<DayLogGetResult | undefined>(
        queryKeys.dayLogDay(activeDate),
        (prev) =>
          prev
            ? {
                ...prev,
                exists: current.exists,
                text: current.text,
                etag: current.etag,
              }
            : prev,
      );
    }
    if (activeDate) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.dayLogDay(activeDate) });
    }
  }, [activeDate, conflictDoc, queryClient]);

  const handleResolveKeepMine = useCallback(async () => {
    if (!activeDate || readOnly) return;
    try {
      const saved = await window.intheloop.dayLog.save(activeDate, draft, conflictDoc?.etag);
      setActionError(null);
      handleSavedDoc(saved);
    } catch (err) {
      if (getErrorCode(err) === "conflict") {
        setConflictDoc(extractMarkdownConflict(err) ?? { exists: true, text: "", etag: undefined });
      } else {
        setActionError(formatErrorMessage(err));
      }
    }
  }, [activeDate, conflictDoc?.etag, draft, handleSavedDoc, readOnly]);

  const navigateWithGuard = (targetPath: string) => {
    if (isDirty) {
      setPendingNavPath(targetPath);
      return;
    }
    navigate(targetPath);
  };

  const handleSaveAndLeave = async () => {
    const target = pendingNavPath;
    if (!target) return;
    if (isDirty) {
      const saved = await saveRef.current?.();
      if (!saved) {
        setPendingNavPath(null);
        return;
      }
    }
    setPendingNavPath(null);
    navigate(target);
  };

  const handleDiscardAndLeave = () => {
    const target = pendingNavPath;
    if (!target) return;
    if (serverDoc) {
      setDraft(serverDoc.text);
    }
    setIsDirty(false);
    setPendingNavPath(null);
    navigate(target);
  };

  if (!activeDate || (metaQuery.isLoading && !dateParam)) {
    return (
      <main className="single-col">
        <p className="muted">Loading day log…</p>
      </main>
    );
  }

  if (!isDateValid) {
    return (
      <main className="single-col">
        <div className="card">
          <h1>Invalid day log date</h1>
          <p className="muted">"{activeDate}" is not a valid YYYY-MM-DD date.</p>
          <div>
            <Link to="/day-log" className="btn">
              Go to today
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const editorInitialData: DayLogGetResult | null =
    serverDoc && serverDoc.date === activeDate
      ? {
          exists: serverDoc.exists,
          date: activeDate,
          text: serverDoc.text,
          etag: serverDoc.etag,
        }
      : dayLogQuery.data && dayLogQuery.data.date === activeDate
        ? dayLogQuery.data
        : null;

  return (
    <main>
      <section className="mainc">
        <div className="day-log-header">
          <header className="day-log-header-text">
            <h1>Day log</h1>
            <p className="sub">
              {formatLongDate(activeDate)} ·{" "}
              <span className="mono">{formatDayLogRelPath(activeDate)}</span>
            </p>
          </header>
          <div className="day-log-header-actions">
            <button
              type="button"
              className="btn"
              onClick={() => navigateWithGuard(`/day-log/${addDays(activeDate, -1)}`)}
            >
              Previous day
            </button>
            <button
              type="button"
              className="btn"
              disabled={!today || activeDate === today}
              onClick={() => navigateWithGuard("/day-log")}
            >
              Today
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => navigateWithGuard(`/day-log/${addDays(activeDate, 1)}`)}
            >
              Next day
            </button>
          </div>
        </div>

        {pendingNavPath && (
          <div className="warn banner" role="alertdialog" aria-label="Unsaved changes">
            <span>You have unsaved changes. Leave without saving?</span>
            <div className="panel-actions">
              <button
                type="button"
                className="btn sm pri-b"
                onClick={() => void handleSaveAndLeave()}
              >
                Save and leave
              </button>
              <button type="button" className="btn sm danger" onClick={handleDiscardAndLeave}>
                Discard
              </button>
              <button type="button" className="btn sm" onClick={() => setPendingNavPath(null)}>
                Stay
              </button>
            </div>
          </div>
        )}

        {actionError && (
          <div className="err" role="alert">
            {actionError}
          </div>
        )}

        {dayLogQuery.isError && (
          <div className="err" role="alert">
            {formatErrorMessage(dayLogQuery.error)}
          </div>
        )}

        {dayLogQuery.isLoading || !editorInitialData ? (
          <p className="muted">Loading day log…</p>
        ) : (
          <DayLogEditor
            date={activeDate}
            initialData={editorInitialData}
            draft={draft}
            onDraftChange={setDraft}
            onSavedDoc={handleSavedDoc}
            onConflict={handleConflict}
            conflictDoc={conflictDoc}
            onResolveReload={handleResolveReload}
            onResolveKeepMine={handleResolveKeepMine}
            saveRef={saveRef}
            onDirtyChange={setIsDirty}
            readOnly={readOnly}
            people={activePeople}
          />
        )}
      </section>

    </main>
  );
}
