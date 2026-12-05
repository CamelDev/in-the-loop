import { describe, expect, test } from "bun:test";
import {
  createCloseGuard as createGuard,
  type CloseGuardOptions,
  type ClosableWindow,
} from "../src/main/close-guard.ts";

function createCloseGuard(
  options: Omit<CloseGuardOptions<ClosableWindow>, "confirmDiscard"> &
    Partial<Pick<CloseGuardOptions<ClosableWindow>, "confirmDiscard">>,
) {
  return createGuard({ confirmDiscard: () => false, ...options });
}

function createFakeWindow(): {
  win: ClosableWindow;
  closeCalls: () => number;
  destroy: () => void;
} {
  let closes = 0;
  let destroyed = false;
  return {
    win: {
      isDestroyed: () => destroyed,
      close: () => {
        closes++;
      },
    },
    closeCalls: () => closes,
    destroy: () => {
      destroyed = true;
    },
  };
}

function createCloseEvent(): {
  event: { preventDefault(): void };
  prevented: () => boolean;
} {
  let prevented = false;
  return {
    event: {
      preventDefault: () => {
        prevented = true;
      },
    },
    prevented: () => prevented,
  };
}

function deferred(): {
  promise: Promise<boolean>;
  resolve: (v: boolean) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: boolean) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<boolean>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("createCloseGuard", () => {
  test("holds the close and asks once", () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: () => {
        asks++;
        return new Promise<boolean>(() => {});
      },
    });
    const { win } = createFakeWindow();
    const close = createCloseEvent();

    guard.handleClose(close.event, win);

    expect(close.prevented()).toBe(true);
    expect(asks).toBe(1);
  });

  test("closes the window when the user confirms, without asking again", async () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => {
        asks++;
        return true;
      },
    });
    const { win, closeCalls } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    await flush();
    expect(closeCalls()).toBe(1);

    const second = createCloseEvent();
    guard.handleClose(second.event, win);
    expect(second.prevented()).toBe(false);
    expect(asks).toBe(1);
  });

  test("keeps the window open when the user cancels, and asks again next time", async () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => {
        asks++;
        return false;
      },
    });
    const { win, closeCalls } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    await flush();
    expect(closeCalls()).toBe(0);

    const second = createCloseEvent();
    guard.handleClose(second.event, win);
    expect(second.prevented()).toBe(true);
    expect(asks).toBe(2);
  });

  test("ignores repeated close requests while the question is open", async () => {
    let asks = 0;
    const answer = deferred();
    const guard = createCloseGuard({
      platform: "win32",
      confirm: () => {
        asks++;
        return answer.promise;
      },
    });
    const { win, closeCalls } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    const repeat = createCloseEvent();
    guard.handleClose(repeat.event, win);

    expect(repeat.prevented()).toBe(true);
    expect(asks).toBe(1);

    answer.resolve(true);
    await flush();
    expect(closeCalls()).toBe(1);
  });

  test("lets the close through without asking after allowClose", () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => {
        asks++;
        return false;
      },
    });
    const { win } = createFakeWindow();

    guard.allowClose();
    const close = createCloseEvent();
    guard.handleClose(close.event, win);

    expect(close.prevented()).toBe(false);
    expect(asks).toBe(0);
  });

  test("lets the page unload when the user discards unsaved text", async () => {
    let discardAsks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => true,
      confirmDiscard: () => {
        discardAsks++;
        return true;
      },
    });
    const { win } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    await flush();
    const unload = createCloseEvent();
    guard.handleUnloadPrevented(unload.event, win);

    expect(discardAsks).toBe(1);
    expect(unload.prevented()).toBe(true);
  });

  test("keeps unsaved text when the user stays, and asks again on the next close", async () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => {
        asks++;
        return true;
      },
      confirmDiscard: () => false,
    });
    const { win } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    await flush();
    const unload = createCloseEvent();
    guard.handleUnloadPrevented(unload.event, win);
    expect(unload.prevented()).toBe(false);

    const next = createCloseEvent();
    guard.handleClose(next.event, win);
    expect(next.prevented()).toBe(true);
    expect(asks).toBe(2);
  });

  test("keeps unsaved text if the question about it cannot be shown", () => {
    const guard = createCloseGuard({
      platform: "win32",
      confirm: async () => true,
      confirmDiscard: () => {
        throw new Error("dialog unavailable");
      },
    });
    const { win } = createFakeWindow();
    const unload = createCloseEvent();

    guard.handleUnloadPrevented(unload.event, win);

    expect(unload.prevented()).toBe(false);
  });

  test("asks about unsaved text on macOS too", () => {
    let discardAsks = 0;
    const guard = createCloseGuard({
      platform: "darwin",
      confirm: async () => true,
      confirmDiscard: () => {
        discardAsks++;
        return true;
      },
    });
    const { win } = createFakeWindow();
    const unload = createCloseEvent();

    guard.handleUnloadPrevented(unload.event, win);

    expect(discardAsks).toBe(1);
    expect(unload.prevented()).toBe(true);
  });

  test("never asks on macOS, where closing the window does not quit", () => {
    let asks = 0;
    const guard = createCloseGuard({
      platform: "darwin",
      confirm: async () => {
        asks++;
        return false;
      },
    });
    const { win } = createFakeWindow();
    const close = createCloseEvent();

    guard.handleClose(close.event, win);

    expect(close.prevented()).toBe(false);
    expect(asks).toBe(0);
  });

  test("closes anyway if the question cannot be shown", async () => {
    const guard = createCloseGuard({
      platform: "linux",
      confirm: async () => {
        throw new Error("dialog unavailable");
      },
    });
    const { win, closeCalls } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    await flush();

    expect(closeCalls()).toBe(1);
  });

  test("does not touch a window destroyed while the question was open", async () => {
    const answer = deferred();
    const guard = createCloseGuard({
      platform: "win32",
      confirm: () => answer.promise,
    });
    const { win, closeCalls, destroy } = createFakeWindow();

    guard.handleClose(createCloseEvent().event, win);
    destroy();
    answer.resolve(true);
    await flush();

    expect(closeCalls()).toBe(0);
  });
});
