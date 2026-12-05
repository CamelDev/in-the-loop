import { describe, expect, test } from "bun:test";
import {
  bringWindowToTop,
  setupSingleInstance,
  type FocusableWindow,
  type SingleInstanceApp,
} from "../src/main/single-instance.ts";

function createFakeWindow(overrides: Partial<FocusableWindow> = {}): {
  win: FocusableWindow;
  calls: string[];
} {
  const calls: string[] = [];
  let minimized = false;
  let visible = true;
  let alwaysOnTop = false;
  const destroyed = false;

  const win: FocusableWindow = {
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore: () => {
      minimized = false;
      calls.push("restore");
    },
    isVisible: () => visible,
    show: () => {
      visible = true;
      calls.push("show");
    },
    isAlwaysOnTop: () => alwaysOnTop,
    setAlwaysOnTop: (flag: boolean) => {
      alwaysOnTop = flag;
      calls.push(`setAlwaysOnTop(${flag})`);
    },
    moveTop: () => {
      calls.push("moveTop");
    },
    focus: () => {
      calls.push("focus");
    },
    ...overrides,
  };

  return { win, calls };
}

describe("setupSingleInstance", () => {
  test("quits immediately and skips listener when lock is not acquired", () => {
    const events: string[] = [];
    let quitCount = 0;
    let secondInstanceCalls = 0;

    const app: SingleInstanceApp = {
      requestSingleInstanceLock: () => false,
      quit: () => {
        quitCount++;
      },
      on: (event) => {
        events.push(event);
      },
    };

    const gotLock = setupSingleInstance(app, () => {
      secondInstanceCalls++;
    });

    expect(gotLock).toBe(false);
    expect(quitCount).toBe(1);
    expect(events).toEqual([]);
    expect(secondInstanceCalls).toBe(0);
  });

  test("registers second-instance listener and invokes callback when lock is acquired", () => {
    let quitCount = 0;
    let secondInstanceCalls = 0;
    let listener: (() => void) | undefined;

    const app: SingleInstanceApp = {
      requestSingleInstanceLock: () => true,
      quit: () => {
        quitCount++;
      },
      on: (_event, cb) => {
        listener = cb;
      },
    };

    const gotLock = setupSingleInstance(app, () => {
      secondInstanceCalls++;
    });

    expect(gotLock).toBe(true);
    expect(quitCount).toBe(0);
    expect(listener).toBeDefined();

    listener?.();
    listener?.();
    expect(secondInstanceCalls).toBe(2);
  });
});

describe("bringWindowToTop", () => {
  test("returns false when window is null, undefined, or destroyed", () => {
    expect(bringWindowToTop(null)).toBe(false);
    expect(bringWindowToTop(undefined)).toBe(false);

    const { win, calls } = createFakeWindow({ isDestroyed: () => true });
    expect(bringWindowToTop(win)).toBe(false);
    expect(calls).toEqual([]);
  });

  test("restores minimized and hidden window and raises to top on win32", () => {
    const { win, calls } = createFakeWindow({
      isMinimized: () => true,
      isVisible: () => false,
    });

    const ok = bringWindowToTop(win, { platform: "win32" });
    expect(ok).toBe(true);
    expect(calls).toEqual([
      "restore",
      "show",
      "setAlwaysOnTop(true)",
      "setAlwaysOnTop(false)",
      "moveTop",
      "focus",
    ]);
  });

  test("does not toggle alwaysOnTop if window is already alwaysOnTop", () => {
    const { win, calls } = createFakeWindow({
      isAlwaysOnTop: () => true,
    });

    const ok = bringWindowToTop(win, { platform: "win32" });
    expect(ok).toBe(true);
    expect(calls).toEqual(["moveTop", "focus"]);
  });

  test("calls focusApp on darwin without toggling alwaysOnTop", () => {
    const { win, calls } = createFakeWindow();
    let appFocused = 0;

    const ok = bringWindowToTop(win, {
      platform: "darwin",
      focusApp: () => {
        appFocused++;
      },
    });

    expect(ok).toBe(true);
    expect(calls).toEqual(["moveTop", "focus"]);
    expect(appFocused).toBe(1);
  });
});
