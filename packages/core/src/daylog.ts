import { isValidDate } from "./common.ts";
import type { DataStore } from "./store.ts";
import { InTheLoopError } from "./types.ts";

export interface DayLogGetResult {
  exists: boolean;
  date: string;
  text: string;
  etag?: string;
}

/** Returns the default Markdown template for a day's day-log.md. */
export function dayLogTemplate(date: string): string {
  return (
    `# Day log – ${date}\n\n` +
    `# Daily sync\n\n\n\n` +
    `## Breadcrumbs for next day\n` +
    `- \n\n` +
    `## Loose thoughts\n` +
    `- \n`
  );
}

function updateFenceState(
  trimmed: string,
  state: { char: string | null; len: number },
): boolean {
  const match = /^(`{3,}|~{3,})/.exec(trimmed);
  if (!match) return false;
  const ch = match[1][0];
  const len = match[1].length;
  if (state.char === null) {
    state.char = ch;
    state.len = len;
    return true;
  }
  if (state.char === ch && len >= state.len && trimmed.slice(len).trim() === "") {
    state.char = null;
    state.len = 0;
    return true;
  }
  return false;
}

/** Older day logs use "## Breadcrumbs for tomorrow"; any "## Breadcrumbs..." heading is the same section. */
function isLegacyBreadcrumbsHeading(trimmed: string, targetLower: string): boolean {
  return /^##\s+breadcrumbs\b/.test(targetLower) && /^##\s+breadcrumbs\b/i.test(trimmed);
}

/**
 * Inserts `linePrefix` at the end of the specified Markdown section (creating the
 * heading at the end if absent), preserving existing LF/CRLF line endings.
 */
export function insertSectionItem(
  text: string,
  heading: string,
  linePrefix: string,
): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const normalizedHeading = heading.trim().startsWith("#")
    ? heading.trim()
    : `## ${heading.trim()}`;
  const targetLower = normalizedHeading.toLowerCase();

  const lines = text.split(/\r?\n/);
  const fence = { char: null as string | null, len: 0 };
  let headingIdx = -1;
  let sectionEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (updateFenceState(trimmed, fence) || fence.char !== null) {
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      if (headingIdx !== -1) {
        sectionEnd = i;
        break;
      }
      if (trimmed.toLowerCase() === targetLower || isLegacyBreadcrumbsHeading(trimmed, targetLower)) {
        headingIdx = i;
      }
    }
  }

  if (headingIdx !== -1) {
    let insertAfter = headingIdx;
    for (let j = headingIdx + 1; j < sectionEnd; j++) {
      if (lines[j].trim().length > 0) {
        insertAfter = j;
      }
    }
    lines.splice(insertAfter + 1, 0, linePrefix);
    return lines.join(eol);
  }

  const hasTrailingNewline = /\r?\n$/.test(text);
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  if (lines.length > 0) {
    lines.push("");
  }
  lines.push(normalizedHeading, linePrefix);
  if (hasTrailingNewline || text.length === 0) {
    lines.push("");
  }
  return lines.join(eol);
}

/** Returns true when `text` contains any non-whitespace content beyond the template for `date`. */
export function hasContentBeyondTemplate(text: string, date: string): boolean {
  const norm = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (norm.trim().length === 0) return false;
  const tpl = dayLogTemplate(date);
  if (norm === tpl) return false;

  const templateLines = new Set(
    tpl
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0),
  );
  const nonEmptyLines = norm
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return nonEmptyLines.some((l) => !templateLines.has(l));
}

/**
 * Lists the dates that have a day log on disk, optionally limited to
 * `[from, to]`, newest first.
 */
export function listDayLogDates(store: DataStore, from?: string, to?: string): string[] {
  if (from !== undefined && !isValidDate(from)) {
    throw new InTheLoopError("invalid", `Invalid from date: ${from}`);
  }
  if (to !== undefined && !isValidDate(to)) {
    throw new InTheLoopError("invalid", `Invalid to date: ${to}`);
  }
  const dates: string[] = [];
  for (const [date, doc] of store.getIndex().dayLogs) {
    if (!doc.exists) continue;
    if (from !== undefined && date < from) continue;
    if (to !== undefined && date > to) continue;
    dates.push(date);
  }
  return dates.sort((a, b) => (b < a ? -1 : b > a ? 1 : 0));
}
