export interface ClosePromptOptions {
  /** True when the page is loaded and can show the close question itself. */
  canAsk: () => boolean;
  /** Tells the page to show the close question. */
  request: () => void;
  /** Asks some other way (a native dialog) when the page cannot. */
  fallback: () => Promise<boolean>;
}

export interface ClosePrompt {
  /** Resolves true to close the window. */
  ask(): Promise<boolean>;
  /** The page's answer; ignored when nothing is being asked. */
  answer(close: boolean): void;
}

/**
 * Shows the close question inside the app window and waits for the page to
 * answer. Falls back to another way of asking when the page is not ready.
 */
export function createClosePrompt(options: ClosePromptOptions): ClosePrompt {
  let pending: ((close: boolean) => void) | undefined;

  return {
    ask() {
      if (!options.canAsk()) return options.fallback();
      pending?.(false);
      return new Promise<boolean>((resolve) => {
        pending = resolve;
        try {
          options.request();
        } catch {
          pending = undefined;
          resolve(options.fallback());
        }
      });
    },
    answer(close) {
      const resolve = pending;
      pending = undefined;
      resolve?.(close);
    },
  };
}
