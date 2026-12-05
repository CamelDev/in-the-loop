import {
  computeClock,
  defaultSchedule,
  isValidTimeZone,
  type ClockSnapshot,
  type CoreBlockChangedEvent,
  type CurrentBlockInfo,
  type DataStore,
} from "@intheloop/core";

export interface DayChangedInfo {
  today: string;
  previousToday: string;
}

export interface DayClockOptions {
  getStore: () => DataStore | undefined;
  now?: () => Date;
  intervalMs?: number;
  onClock: (snapshot: ClockSnapshot) => void;
  onDayChanged?: (event: DayChangedInfo) => void;
  onBlockChanged?: (event: CoreBlockChangedEvent) => void;
}

const DEFAULT_INTERVAL_MS = 15_000;

function sameBlock(a: CurrentBlockInfo | null, b: CurrentBlockInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.name === b.name && a.type === b.type && a.start === b.start && a.end === b.end;
}

/**
 * Periodic clock driver that computes the current day, time, and active schedule
 * block in the store's configured timezone and notifies listeners on transitions.
 */
export class DayClock {
  private readonly getStore: () => DataStore | undefined;
  private readonly now: () => Date;
  private readonly intervalMs: number;
  private readonly onClock: (snapshot: ClockSnapshot) => void;
  private readonly onDayChanged?: (event: DayChangedInfo) => void;
  private readonly onBlockChanged?: (event: CoreBlockChangedEvent) => void;

  private timer: ReturnType<typeof setInterval> | undefined;
  private hasTicked = false;
  private lastToday: string | undefined;
  private lastBlock: CurrentBlockInfo | null = null;

  constructor(options: DayClockOptions) {
    this.getStore = options.getStore;
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.onClock = options.onClock;
    this.onDayChanged = options.onDayChanged;
    this.onBlockChanged = options.onBlockChanged;
  }

  /** Computes the current clock snapshot and emits `clock`, `dayChanged`, and `blockChanged` events. */
  tick(): ClockSnapshot {
    const store = this.getStore();
    const schedule = store?.getSchedule()?.data ?? defaultSchedule();
    const configuredTz = store?.getConfig()?.data.timezone;
    const systemTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const timezone = configuredTz && isValidTimeZone(configuredTz) ? configuredTz : systemTz;

    const snapshot = computeClock(schedule, timezone, this.now());
    this.onClock(snapshot);

    if (this.lastToday !== undefined && snapshot.today !== this.lastToday) {
      this.onDayChanged?.({ today: snapshot.today, previousToday: this.lastToday });
    }

    if (this.hasTicked && !sameBlock(this.lastBlock, snapshot.currentBlock)) {
      this.onBlockChanged?.({
        block: snapshot.currentBlock,
        previousBlock: this.lastBlock,
        today: snapshot.today,
        time: snapshot.time,
      });
    }

    this.lastToday = snapshot.today;
    this.lastBlock = snapshot.currentBlock;
    this.hasTicked = true;
    return snapshot;
  }

  /** Resets tracked day and block transition state (e.g. when switching workspaces). */
  reset(): void {
    this.hasTicked = false;
    this.lastToday = undefined;
    this.lastBlock = null;
  }

  /** Starts the 15-second interval and triggers an immediate tick. */
  start(): void {
    if (this.timer !== undefined) return;
    this.tick();
    this.timer = setInterval(() => {
      this.tick();
    }, this.intervalMs);
  }

  /** Stops the interval timer. */
  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
