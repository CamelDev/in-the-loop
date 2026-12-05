/** Minimal Electron BrowserWindow surface needed to raise and focus the main window. */
export interface FocusableWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  isVisible(): boolean;
  show(): void;
  isAlwaysOnTop(): boolean;
  setAlwaysOnTop(flag: boolean): void;
  moveTop(): void;
  focus(): void;
}

/** Minimal Electron app surface needed to enforce single-instance execution. */
export interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean;
  quit(): void;
  on(event: "second-instance", listener: () => void): void;
}

export interface BringWindowToTopOptions {
  platform?: NodeJS.Platform;
  focusApp?: () => void;
}

/**
 * Restores, shows, raises to the top of the Z-order, and focuses the given window.
 * On Windows, briefly toggling alwaysOnTop ensures the window rises above the
 * current foreground window even when Windows' foreground-lock would otherwise
 * only flash the taskbar button.
 */
export function bringWindowToTop(
  win: FocusableWindow | null | undefined,
  options?: BringWindowToTopOptions,
): boolean {
  if (!win || win.isDestroyed()) {
    return false;
  }
  if (win.isMinimized()) {
    win.restore();
  }
  if (!win.isVisible()) {
    win.show();
  }
  const platform = options?.platform ?? process.platform;
  if (platform === "win32" && !win.isAlwaysOnTop()) {
    win.setAlwaysOnTop(true);
    win.setAlwaysOnTop(false);
  }
  win.moveTop();
  win.focus();
  if (platform === "darwin") {
    options?.focusApp?.();
  }
  return true;
}

/**
 * Acquires the single-instance lock for the Electron app.
 * If another instance already holds the lock, quits this instance and returns false.
 * Otherwise registers the `second-instance` handler and returns true.
 */
export function setupSingleInstance(
  app: SingleInstanceApp,
  onSecondInstance: () => void,
): boolean {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return false;
  }
  app.on("second-instance", () => {
    onSecondInstance();
  });
  return true;
}
