import {
  WEEKDAYS,
  addDays,
  minutesOf,
  timeIn,
  todayIn,
  weekdayIndex,
} from "./common.ts";
import type { BlockType, Schedule, TimeBlock, Weekday } from "./types.ts";

export interface CurrentBlockInfo {
  name: string;
  type: BlockType;
  start: string;
  end: string;
  notify: boolean;
  progress: number;
  minutesLeft: number;
}

export interface NextBlockInfo {
  name: string;
  type: BlockType;
  start: string;
  end: string;
  notify: boolean;
}

export interface ClockSnapshot {
  today: string;
  time: string;
  isWorkday: boolean;
  /** The next workday after `today` (Monday on a Friday). Derived, never stored. */
  nextWorkday: string;
  currentBlock: CurrentBlockInfo | null;
  nextBlock: NextBlockInfo | null;
}

function toNextBlockInfo(block: TimeBlock): NextBlockInfo {
  return {
    name: block.name,
    type: block.type,
    start: block.start,
    end: block.end,
    notify: block.notify,
  };
}

/**
 * Computes the local date, time, workday status, active block, and next block
 * for a schedule and IANA timezone at the given instant.
 */
export function computeClock(
  schedule: Schedule,
  timezone: string,
  now: Date = new Date(),
): ClockSnapshot {
  const today = todayIn(timezone, now);
  const time = timeIn(timezone, now);
  const weekday = WEEKDAYS[weekdayIndex(today)];
  const isWorkday = schedule.workdays.includes(weekday);
  const nextWorkdayDate = nextWorkday(today, schedule.workdays);

  if (!isWorkday) {
    return {
      today,
      time,
      isWorkday: false,
      nextWorkday: nextWorkdayDate,
      currentBlock: null,
      nextBlock: null,
    };
  }

  const nowMinutes = minutesOf(time);
  const sorted = [...schedule.blocks].sort((a, b) => minutesOf(a.start) - minutesOf(b.start));

  const current = sorted.find((b) => {
    const start = minutesOf(b.start);
    const end = minutesOf(b.end);
    return start <= nowMinutes && nowMinutes < end;
  });

  let currentBlock: CurrentBlockInfo | null = null;
  if (current) {
    const start = minutesOf(current.start);
    const end = minutesOf(current.end);
    const duration = end - start;
    const rawProgress = duration > 0 ? (nowMinutes - start) / duration : 0;
    const progress = Math.min(1, Math.max(0, rawProgress));
    const minutesLeft = Math.max(0, end - nowMinutes);
    currentBlock = {
      name: current.name,
      type: current.type,
      start: current.start,
      end: current.end,
      notify: current.notify,
      progress,
      minutesLeft,
    };
  }

  const next = sorted.find((b) => b !== current && minutesOf(b.start) > nowMinutes);

  return {
    today,
    time,
    isWorkday: true,
    nextWorkday: nextWorkdayDate,
    currentBlock,
    nextBlock: next ? toNextBlockInfo(next) : null,
  };
}

/** Default day template matching skills/intheloop-data/SKILL.md. */
export function defaultSchedule(): Schedule {
  return {
    blocks: [
      {
        end: "11:30",
        name: "Deep work",
        notify: true,
        start: "09:00",
        type: "deep_work",
      },
      {
        end: "12:00",
        name: "Inbox and messages",
        notify: true,
        start: "11:30",
        type: "communication",
      },
      {
        end: "12:45",
        name: "Lunch",
        notify: true,
        start: "12:00",
        type: "break",
      },
      {
        end: "15:30",
        name: "Deep work",
        notify: true,
        start: "12:45",
        type: "deep_work",
      },
      {
        end: "16:30",
        name: "1:1s and unblocking",
        notify: true,
        start: "15:30",
        type: "communication",
      },
      {
        end: "17:00",
        name: "Shutdown ritual",
        notify: true,
        start: "16:45",
        type: "shutdown",
      },
    ],
    focusTimer: {
      focusMinutes: 25,
      longBreakAfter: 4,
      longBreakMinutes: 15,
      shortBreakMinutes: 5,
    },
    notifications: {
      enabled: true,
      openShutdownRitual: true,
      sound: true,
    },
    workdays: ["mon", "tue", "wed", "thu", "fri"],
  };
}

/**
 * Returns the earliest calendar date strictly after `date` whose weekday is in `workdays`,
 * falling back to the next day when `workdays` is empty.
 */
export function nextWorkday(date: string, workdays: readonly Weekday[]): string {
  if (workdays.length === 0) return addDays(date, 1);
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = addDays(date, offset);
    const wd = WEEKDAYS[weekdayIndex(candidate)];
    if (workdays.includes(wd)) return candidate;
  }
  return addDays(date, 1);
}

/**
 * Returns true when transitioning into a notify-enabled block that started 0-5 minutes ago.
 * Drops notifications for blocks started more than 5 minutes ago (e.g. after sleep/wake).
 */
export function shouldNotifyBlockStart(
  prevBlock: CurrentBlockInfo | null,
  currentBlock: CurrentBlockInfo | null,
  nowTime: string,
): boolean {
  if (currentBlock === null || !currentBlock.notify) return false;
  if (
    prevBlock !== null &&
    prevBlock.start === currentBlock.start &&
    prevBlock.end === currentBlock.end &&
    prevBlock.name === currentBlock.name
  ) {
    return false;
  }
  const elapsed = minutesOf(nowTime) - minutesOf(currentBlock.start);
  return elapsed >= 0 && elapsed <= 5;
}
