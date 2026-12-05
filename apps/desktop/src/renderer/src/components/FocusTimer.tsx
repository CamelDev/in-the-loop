import { useEffect, useState } from "react";
import type { FocusSnapshot } from "../api/types";

export interface FocusTimerProps {
  focus?: FocusSnapshot | null;
  readOnly?: boolean;
  variant?: "sidebar" | "bar";
  onFocusChange?: (snapshot: FocusSnapshot) => void;
  onStartFocus?: () => Promise<FocusSnapshot | void> | void;
  onPauseFocus?: () => Promise<FocusSnapshot | void> | void;
  onResumeFocus?: () => Promise<FocusSnapshot | void> | void;
  onResetFocus?: () => Promise<FocusSnapshot | void> | void;
  onSkipBreak?: () => Promise<FocusSnapshot | void> | void;
}

function formatTimerClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getPhaseLabel(focus: FocusSnapshot): string {
  const done = focus.completed;
  if (focus.status === "idle" || focus.phase === null) {
    return `Ready · ${done} done today`;
  }
  if (focus.phase === "short_break") {
    return `Short break · ${done} done today`;
  }
  if (focus.phase === "long_break") {
    return `Long break · ${done} done today`;
  }
  return `Focus · session ${focus.sessionNumber} of ${focus.longBreakAfter} · ${done} done today`;
}

/** Live Pomodoro focus timer with Start, Pause, Resume, Skip, and Reset controls. */
export function FocusTimer({
  focus,
  readOnly = false,
  variant = "sidebar",
  onFocusChange,
  onStartFocus,
  onPauseFocus,
  onResumeFocus,
  onResetFocus,
  onSkipBreak,
}: FocusTimerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const isRunning = focus?.status === "running" && Boolean(focus.endsAt);

  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [isRunning, focus?.endsAt]);

  if (!focus) return null;

  const remainingSeconds =
    focus.status === "running" && focus.endsAt
      ? Math.max(0, Math.ceil((Date.parse(focus.endsAt) - nowMs) / 1000))
      : Math.max(0, focus.remainingSeconds);

  const runAction = async (
    customHandler: (() => Promise<FocusSnapshot | void> | void) | undefined,
    fallbackMethod: (() => Promise<FocusSnapshot>) | undefined,
  ) => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const result = customHandler ? await customHandler() : await fallbackMethod?.();
      if (result) {
        onFocusChange?.(result);
      }
    } finally {
      setBusy(false);
    }
  };

  const isBreak = focus.phase === "short_break" || focus.phase === "long_break";
  const phaseLabel = getPhaseLabel(focus);

  if (variant === "sidebar") {
    return (
      <div className="side-timer" role="timer" aria-label="Focus timer">
        <span className="side-timer-lbl" aria-live="polite">
          {phaseLabel}
        </span>
        <div className="side-timer-main">
          <span className="side-timer-clock">{formatTimerClock(remainingSeconds)}</span>
          <div className="side-timer-actions">
            {focus.status === "idle" || focus.phase === null ? (
              <button
                type="button"
                className="btn sm pri-b"
                disabled={busy || readOnly}
                onClick={() => void runAction(onStartFocus, () => window.intheloop.focus.start())}
              >
                Start
              </button>
            ) : (
              <>
                {focus.status === "running" ? (
                  <button
                    type="button"
                    className="btn sm"
                    disabled={busy || readOnly}
                    onClick={() =>
                      void runAction(onPauseFocus, () => window.intheloop.focus.pause())
                    }
                  >
                    Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn sm pri-b"
                    disabled={busy || readOnly}
                    onClick={() =>
                      void runAction(onResumeFocus, () => window.intheloop.focus.resume())
                    }
                  >
                    Resume
                  </button>
                )}

                {isBreak && (
                  <button
                    type="button"
                    className="btn sm"
                    disabled={busy || readOnly}
                    onClick={() =>
                      void runAction(onSkipBreak, () => window.intheloop.focus.skip())
                    }
                  >
                    Skip
                  </button>
                )}

                <button
                  type="button"
                  className="btn sm"
                  disabled={busy || readOnly}
                  onClick={() =>
                    void runAction(onResetFocus, () => window.intheloop.focus.reset())
                  }
                >
                  Reset
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="timer" role="timer" aria-label="Focus timer">
      <div className="timer-meta">
        <span className="lbl" aria-live="polite">
          {phaseLabel}
        </span>
        <span className="clock">{formatTimerClock(remainingSeconds)}</span>
      </div>

      <div className="timer-actions">
        {focus.status === "idle" || focus.phase === null ? (
          <button
            type="button"
            className="btn sm pri-b"
            disabled={busy || readOnly}
            onClick={() => void runAction(onStartFocus, () => window.intheloop.focus.start())}
          >
            Start
          </button>
        ) : (
          <>
            {focus.status === "running" ? (
              <button
                type="button"
                className="btn sm"
                disabled={busy || readOnly}
                onClick={() => void runAction(onPauseFocus, () => window.intheloop.focus.pause())}
              >
                Pause
              </button>
            ) : (
              <button
                type="button"
                className="btn sm pri-b"
                disabled={busy || readOnly}
                onClick={() =>
                  void runAction(onResumeFocus, () => window.intheloop.focus.resume())
                }
              >
                Resume
              </button>
            )}

            {isBreak && (
              <button
                type="button"
                className="btn sm"
                disabled={busy || readOnly}
                onClick={() => void runAction(onSkipBreak, () => window.intheloop.focus.skip())}
              >
                Skip
              </button>
            )}

            <button
              type="button"
              className="btn sm"
              disabled={busy || readOnly}
              onClick={() => void runAction(onResetFocus, () => window.intheloop.focus.reset())}
            >
              Reset
            </button>
          </>
        )}
      </div>
    </div>
  );
}
