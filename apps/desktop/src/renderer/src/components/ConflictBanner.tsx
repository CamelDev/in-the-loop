import { useState } from "react";

export interface ConflictBannerProps {
  message?: string;
  onReload: () => void;
  onKeepMine: () => void;
  onCopyText?: () => void;
  busy?: boolean;
}

/** Displays a disk conflict alert with Reload, confirmed Keep mine, and optional Copy my text actions. */
export function ConflictBanner({
  message,
  onReload,
  onKeepMine,
  onCopyText,
  busy = false,
}: ConflictBannerProps) {
  const [confirmingOverwrite, setConfirmingOverwrite] = useState(false);

  return (
    <div className="err conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <strong>This changed on disk.</strong>
        {message && <span> {message}</span>}
      </div>

      {confirmingOverwrite ? (
        <div className="conflict-banner-actions">
          <span className="conflict-confirm-prompt">Overwrite the version on disk?</span>
          <button
            type="button"
            className="btn sm danger"
            disabled={busy}
            onClick={() => {
              setConfirmingOverwrite(false);
              onKeepMine();
            }}
          >
            Confirm overwrite
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => setConfirmingOverwrite(false)}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="conflict-banner-actions">
          <button type="button" className="btn sm" disabled={busy} onClick={onReload}>
            Reload
          </button>
          <button
            type="button"
            className="btn sm danger"
            disabled={busy}
            onClick={() => setConfirmingOverwrite(true)}
          >
            Keep mine
          </button>
          {onCopyText && (
            <button type="button" className="btn sm" disabled={busy} onClick={onCopyText}>
              Copy my text
            </button>
          )}
        </div>
      )}
    </div>
  );
}
