import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Asks before the window's close button quits the app. Main sends
 * `closeRequested`; the answer goes back through `meta.answerClose`.
 */
export function CloseAppDialog() {
  const [open, setOpen] = useState(false);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const events = window.intheloop?.events;
    if (!events) return undefined;
    return events.on("closeRequested", () => setOpen(true));
  }, []);

  const answer = useCallback((close: boolean) => {
    setOpen(false);
    void window.intheloop?.meta?.answerClose(close);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    cancelButtonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        answer(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, answer]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop close-app-backdrop"
      data-testid="close-app-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div
        className="modal-dialog close-app-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="close-app-heading"
        aria-describedby="close-app-detail"
        data-testid="close-app-dialog"
      >
        <h2 id="close-app-heading">Close InTheLoop?</h2>
        <p id="close-app-detail" className="muted">
          You won't get focus timer or day-block notifications until you open it again.
        </p>
        <div className="close-app-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="btn sm"
            data-testid="close-app-cancel"
            onClick={() => answer(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn sm pri-b"
            data-testid="close-app-confirm"
            onClick={() => answer(true)}
          >
            Close InTheLoop
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
