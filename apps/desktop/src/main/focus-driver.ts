import {
  addDays,
  isValidTimeZone,
  reconcileFocusTimer,
  todayIn,
  type DataStore,
  type FocusSnapshot,
} from "@intheloop/core";

export interface FocusDriverOptions {
  getStore: () => DataStore | undefined;
  clock?: () => Date;
  intervalMs?: number;
  onFocus: (snapshot: FocusSnapshot) => void;
  onFocusEnded?: (snapshot: FocusSnapshot) => void;
  onBreakEnded?: (snapshot: FocusSnapshot) => void;
}

const DEFAULT_INTERVAL_MS = 1000;

/**
 * Deadline-driven focus timer coordinator in the main process.
 * Polls in memory every second and only persists `day-state.json` when a running deadline passes.
 */
export class FocusDriver {
  private readonly getStore: () => DataStore | undefined;
  private readonly clock: () => Date;
  private readonly intervalMs: number;
  private readonly onFocus: (snapshot: FocusSnapshot) => void;
  private readonly onFocusEnded?: (snapshot: FocusSnapshot) => void;
  private readonly onBreakEnded?: (snapshot: FocusSnapshot) => void;

  private timer: ReturnType<typeof setInterval> | undefined;
  private inFlight: Promise<void> | undefined;

  constructor(options: FocusDriverOptions) {
    this.getStore = options.getStore;
    this.clock = options.clock ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.onFocus = options.onFocus;
    this.onFocusEnded = options.onFocusEnded;
    this.onBreakEnded = options.onBreakEnded;
  }

  /**
   * Reconciles any active or overdue focus session when opening a data folder.
   * Overdue focus sessions finish without auto-starting a break (`fromRestart: true`).
   */
  async reconcileOnStartup(): Promise<FocusSnapshot | undefined> {
    const store = this.getStore();
    if (!store) return undefined;

    const now = this.clock();
    const res = await reconcileFocusTimer(store, now, { fromRestart: true });
    if (res.event) {
      this.onFocus(res.snapshot);
    }
    return res.snapshot;
  }

  /**
   * Checks whether an active running session's `endsAt` deadline has passed and reconciles it.
   * Never writes to `day-state.json` when idle, paused, or still before `endsAt`.
   */
  async tick(): Promise<void> {
    if (this.inFlight) {
      await this.inFlight;
      return;
    }

    const store = this.getStore();
    if (!store) return;

    const now = this.clock();
    if (!this.hasExpiredRunningSession(store, now)) {
      return;
    }

    this.inFlight = (async () => {
      try {
        const res = await reconcileFocusTimer(store, now);
        if (!res.event) return;

        this.onFocus(res.snapshot);
        if (res.event === "focus_ended") {
          this.onFocusEnded?.(res.snapshot);
        } else if (res.event === "break_ended") {
          this.onBreakEnded?.(res.snapshot);
        }
      } finally {
        this.inFlight = undefined;
      }
    })();

    await this.inFlight;
  }

  /** Starts the 1-second deadline check interval. */
  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  /** Stops the 1-second deadline check interval. */
  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private hasExpiredRunningSession(store: DataStore, now: Date): boolean {
    const configuredTz = store.getConfig()?.data.timezone;
    const tz =
      configuredTz && isValidTimeZone(configuredTz)
        ? configuredTz
        : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const today = todayIn(tz, now);

    const session =
      store.getDayState(today)?.data.focus.session ??
      store.getDayState(addDays(today, -1))?.data.focus.session;
    if (!session || session.endsAt === undefined) {
      return false;
    }

    return now.getTime() >= Date.parse(session.endsAt);
  }
}
