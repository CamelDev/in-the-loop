/** Minimal close event surface: Electron's `close` event on a BrowserWindow. */
export interface CloseEventLike {
  preventDefault(): void;
}

/** Minimal BrowserWindow surface the close guard needs. */
export interface ClosableWindow {
  isDestroyed(): boolean;
  close(): void;
}

export interface CloseGuardOptions<W extends ClosableWindow> {
  /** Asks the user whether to close; resolves true to close. */
  confirm: (win: W) => Promise<boolean>;
  /** Asks whether to throw away unsaved text that is holding the page open; true discards. */
  confirmDiscard: (win: W) => boolean;
  platform?: NodeJS.Platform;
}

export interface CloseGuard<W extends ClosableWindow> {
  /** Handler for the window's `close` event. */
  handleClose(event: CloseEventLike, win: W): void;
  /** Lets every following close through without asking (explicit quit, OS shutdown). */
  allowClose(): void;
  /**
   * Handler for `will-prevent-unload`: the page has unsaved text. Prevents the
   * event (letting the page unload) only when the user chooses to discard it.
   */
  handleUnloadPrevented(event: CloseEventLike, win: W): void;
}

/**
 * Asks before the main window closes, so a stray click on the close button
 * does not quit the app. On macOS closing the window does not quit, so it
 * never asks there. If the question cannot be shown, the window closes.
 * Unsaved text is asked about on every platform, and kept if that question
 * cannot be shown.
 */
export function createCloseGuard<W extends ClosableWindow>(
  options: CloseGuardOptions<W>,
): CloseGuard<W> {
  const platform = options.platform ?? process.platform;
  let allowed = false;
  let asking = false;

  const finish = (win: W, close: boolean): void => {
    asking = false;
    if (!close || win.isDestroyed()) return;
    allowed = true;
    win.close();
  };

  return {
    handleClose(event, win) {
      if (platform === "darwin" || allowed) return;
      event.preventDefault();
      if (asking) return;
      asking = true;
      options.confirm(win).then(
        (close) => finish(win, close),
        () => finish(win, true),
      );
    },
    allowClose() {
      allowed = true;
    },
    handleUnloadPrevented(event, win) {
      let discard: boolean;
      try {
        discard = options.confirmDiscard(win);
      } catch {
        discard = false;
      }
      if (discard) {
        event.preventDefault();
        return;
      }
      // The window stays open with the text, so the next close asks again.
      allowed = false;
    },
  };
}
