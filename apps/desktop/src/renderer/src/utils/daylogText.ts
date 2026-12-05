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

/**
 * Inserts `prefix` at the end of the specified Markdown section (creating the
 * heading at the end if absent), preserving existing LF/CRLF line endings.
 */
export function insertDayLogSectionItem(
  text: string,
  heading: string,
  prefix: string,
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
      if (
        trimmed.toLowerCase() === targetLower ||
        // Older day logs say "Breadcrumbs for tomorrow"; any "## Breadcrumbs..." heading is the same section.
        (/^##\s+breadcrumbs\b/.test(targetLower) && /^##\s+breadcrumbs\b/i.test(trimmed))
      ) {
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
    lines.splice(insertAfter + 1, 0, prefix);
    return lines.join(eol);
  }

  const hasTrailingNewline = /\r?\n$/.test(text);
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  if (lines.length > 0) {
    lines.push("");
  }
  lines.push(normalizedHeading, prefix);
  if (hasTrailingNewline || text.length === 0) {
    lines.push("");
  }
  return lines.join(eol);
}

/**
 * Finds the character offset at the end of a newly inserted or last non-empty
 * item line under `heading` (used to place the cursor after section inserts).
 */
export function findSectionInsertCursor(text: string, heading: string): number {
  const eolLen = text.includes("\r\n") ? 2 : 1;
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
      if (
        trimmed.toLowerCase() === targetLower ||
        // Older day logs say "Breadcrumbs for tomorrow"; any "## Breadcrumbs..." heading is the same section.
        (/^##\s+breadcrumbs\b/.test(targetLower) && /^##\s+breadcrumbs\b/i.test(trimmed))
      ) {
        headingIdx = i;
      }
    }
  }

  let targetLineIdx = lines.length - 1;
  if (headingIdx !== -1) {
    targetLineIdx = headingIdx;
    for (let j = headingIdx + 1; j < sectionEnd; j++) {
      if (lines[j].trim().length > 0) {
        targetLineIdx = j;
      }
    }
  }

  let offset = 0;
  for (let i = 0; i < targetLineIdx; i++) {
    offset += lines[i].length + eolLen;
  }
  return offset + (lines[targetLineIdx]?.length ?? 0);
}

/**
 * Inserts `token` at `[selStart, selEnd]` with smart whitespace padding around
 * adjacent non-space characters, returning the updated text and cursor offset.
 */
export function insertTokenAtCursor(
  text: string,
  selStart: number | null | undefined,
  selEnd: number | null | undefined,
  token: string,
): { text: string; cursor: number } {
  const len = text.length;
  const rawStart = typeof selStart === "number" && Number.isFinite(selStart) ? selStart : len;
  const rawEnd = typeof selEnd === "number" && Number.isFinite(selEnd) ? selEnd : rawStart;
  const start = Math.max(0, Math.min(len, rawStart));
  const end = Math.max(start, Math.min(len, rawEnd));

  const before = text.slice(0, start);
  const after = text.slice(end);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);

  const inserted = `${needsLeadingSpace ? " " : ""}${token}${needsTrailingSpace ? " " : ""}`;
  const nextText = `${before}${inserted}${after}`;
  const cursor = start + (needsLeadingSpace ? 1 : 0) + token.length;
  return { text: nextText, cursor };
}
