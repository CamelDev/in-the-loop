import { useState } from "react";
import type {
  BlockType,
  ClockSnapshot,
  FocusSnapshot,
  ShutdownStateResult,
} from "../api/types";
import { formatTimeInZone } from "../utils/date";
import { FocusTimer } from "./FocusTimer";

const BLOCK_CLASS: Record<BlockType, string> = {
  deep_work: "b-deep",
  communication: "b-comm",
  break: "b-break",
  shutdown: "b-shut",
  custom: "b-custom",
};

export interface TimeGuardianBarProps {
  clock?: ClockSnapshot | null;
  focus?: FocusSnapshot | null;
  shutdownState?: ShutdownStateResult | null;
  timezone?: string;
  noticeMessage?: string | null;
  readOnly?: boolean;
  onFocusChange?: (snapshot: FocusSnapshot) => void;
  onStartFocus?: () => Promise<FocusSnapshot | void> | void;
  onPauseFocus?: () => Promise<FocusSnapshot | void> | void;
  onResumeFocus?: () => Promise<FocusSnapshot | void> | void;
  onResetFocus?: () => Promise<FocusSnapshot | void> | void;
  onSkipBreak?: () => Promise<FocusSnapshot | void> | void;
  onOpenShutdown?: () => void;
  onReopenWorkday?: () => Promise<void> | void;
}

function renderBlockSection(clock?: ClockSnapshot | null) {
  if (!clock) {
    return (
      <div className="blk">
        <div className="line">
          <span>Loading schedule…</span>
        </div>
      </div>
    );
  }

  if (!clock.isWorkday) {
    return (
      <div className="blk">
        <div className="line">
          <span>Not a workday</span>
        </div>
      </div>
    );
  }

  const { currentBlock, nextBlock } = clock;
  if (!currentBlock) {
    return (
      <div className="blk">
        <div className="line">
          {nextBlock ? (
            <span>
              No block right now · Next: <strong>{nextBlock.name}</strong> at {nextBlock.start}
            </span>
          ) : (
            <span>No block right now · No more blocks today</span>
          )}
        </div>
      </div>
    );
  }

  const percent = Math.max(0, Math.min(100, Math.round(currentBlock.progress * 100)));
  return (
    <div className="blk">
      <div className="line">
        <span className={`blockpill ${BLOCK_CLASS[currentBlock.type]}`}>{currentBlock.name}</span>
        <strong className="tg-range">
          {currentBlock.start}–{currentBlock.end}
        </strong>
        <span>{currentBlock.minutesLeft} min left</span>
        <span className="tg-next">
          {nextBlock ? (
            <>
              Next: <strong>{nextBlock.name}</strong> at {nextBlock.start}
            </>
          ) : (
            "No more blocks today"
          )}
        </span>
      </div>
      <div
        className="bar"
        role="progressbar"
        aria-label="Block progress"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <progress className="tg-progress" value={percent} max={100} aria-hidden="true" />
      </div>
    </div>
  );
}

/** Displays the active or upcoming Time Guardian block, live focus timer, shutdown control, and notice banner. */
export function TimeGuardianBar({
  clock,
  focus,
  shutdownState,
  timezone,
  noticeMessage,
  readOnly = false,
  onFocusChange,
  onStartFocus,
  onPauseFocus,
  onResumeFocus,
  onResetFocus,
  onSkipBreak,
  onOpenShutdown,
  onReopenWorkday,
}: TimeGuardianBarProps) {
  const [reopening, setReopening] = useState(false);
  const completedAt = shutdownState?.dayState.shutdown.completedAt;

  const handleReopen = async () => {
    if (reopening || readOnly || !onReopenWorkday) return;
    setReopening(true);
    try {
      await onReopenWorkday();
    } finally {
      setReopening(false);
    }
  };

  return (
    <header className="tg" role="banner" aria-label="Time Guardian">
      <div className="tg-row">
        {renderBlockSection(clock)}

        <FocusTimer
          focus={focus}
          readOnly={readOnly}
          variant="bar"
          onFocusChange={onFocusChange}
          onStartFocus={onStartFocus}
          onPauseFocus={onPauseFocus}
          onResumeFocus={onResumeFocus}
          onResetFocus={onResetFocus}
          onSkipBreak={onSkipBreak}
        />

        {completedAt ? (
          <div className="tg-shutdown-closed">
            <span className="tg-closed-label">
              Workday closed at {formatTimeInZone(completedAt, timezone)}
            </span>
            {onReopenWorkday && (
              <button
                type="button"
                className="btn sm"
                disabled={readOnly || reopening}
                onClick={() => void handleReopen()}
              >
                Reopen
              </button>
            )}
          </div>
        ) : (
          onOpenShutdown && (
            <button type="button" className="btn tg-end-workday" onClick={onOpenShutdown}>
              End workday
            </button>
          )
        )}
      </div>

      {noticeMessage && (
        <div className="tg-notice warn" role="status">
          {noticeMessage}
        </div>
      )}
    </header>
  );
}
