const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Returns true if `dateStr` is a valid `YYYY-MM-DD` calendar date. */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Shifts a `YYYY-MM-DD` date string by `days` calendar days. */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Returns the full English month name for a 1-based month number (1..12). */
export function getMonthName(monthNumber: number): string {
  return MONTH_NAMES[monthNumber - 1] ?? "";
}

/** Returns whole calendar days from `fromDate` to `toDate` (YYYY-MM-DD). */
export function diffDays(fromDate: string, toDate: string): number {
  const ms = parseUtcDate(toDate).getTime() - parseUtcDate(fromDate).getTime();
  return Math.round(ms / 86_400_000);
}

/** Formats `YYYY-MM-DD` as `"Wednesday 25 November"`. */
export function formatLongDate(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  return `${WEEKDAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`;
}

/** Formats `YYYY-MM-DD` as `"Tuesday 24 Nov"`. */
export function formatShortDayDate(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  return `${WEEKDAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}`;
}

/** Formats `YYYY-MM-DD` as `"Thu 26 Nov"`. */
export function formatAbbrevDayDate(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  return `${SHORT_WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}`;
}

/** Formats a due date relative to `today` (e.g. `"Today"`, `"Tomorrow"`, `"2 days ago"`, `"Fri"`). */
export function formatDueDate(due: string, today: string): string {
  const delta = diffDays(today, due);
  if (delta === 0) return "Today";
  if (delta === 1) return "Tomorrow";
  if (delta === -1) return "Yesterday";
  if (delta < -1) return `${Math.abs(delta)} days ago`;
  if (delta > 1 && delta <= 6) {
    return SHORT_WEEKDAYS[parseUtcDate(due).getUTCDay()];
  }
  const d = parseUtcDate(due);
  return `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}`;
}

/** Computes a time-of-day greeting prefix from `"HH:MM"` or local clock. */
export function getGreetingPrefix(clockTime?: string): string {
  let hour: number;
  if (clockTime && /^\d{2}:\d{2}$/.test(clockTime)) {
    hour = Number(clockTime.slice(0, 2));
  } else {
    hour = new Date().getHours();
  }
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Formats an ISO UTC timestamp as `"HH:MM"` in the configured IANA timezone. */
export function formatTimeInZone(timestamp: string, timezone?: string): string {
  try {
    const dt = new Date(timestamp);
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
  } catch {
    return timestamp.slice(11, 16);
  }
}

/** Formats plural count helper (`1 task`, `2 tasks`). */
export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : (plural ?? `${singular}s`);
}

/** Extracts an actionable message from an unknown IPC or JS error. */
export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
}

/** Reads structured error code if present on a thrown or serialized error. */
export function getErrorCode(err: unknown): string | undefined {
  if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return undefined;
}
