import type { MarkdownDoc, ProjectColor, WithEtag } from "../api/types";
import { avatarProps, COLOR_LABELS, PROJECT_COLORS } from "./colors";

export { COLOR_LABELS, PROJECT_COLORS };
export {
  avatarProps,
  chipProps,
  colorLabel,
  colorToHex,
  contrastInk,
  dotProps,
  ganttBarProps,
  hexToHsv,
  hsvToHex,
  isHexColor,
  isNamedColor,
  NAMED_COLOR_HEX,
  NAMED_COLORS,
  normalizeHexColor,
  PALETTE_PRESETS,
  personChipProps,
  personDotProps,
  type ColorPreset,
  type HsvColor,
  type NamedColor,
} from "./colors";

const SLUG_MAX = 40;
const RESERVED_SLUGS = new Set(["risk", "blocked"]);

/** Computes avatar color class from an explicit color or deterministically from a slug/ID. */
export function avatarClass(slug: string, color?: ProjectColor): string {
  return avatarProps(slug, color).className;
}

/** Extracts an uppercase initial from a person's display name. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "?";
  return parts[0][0].toUpperCase();
}

/** Converts arbitrary text into a valid InTheLoop kebab-case slug base (max 40 chars). */
export function toSlugBase(raw: string): string {
  const normalized = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) return "";
  const clipped = normalized.slice(0, SLUG_MAX).replace(/-+$/g, "");
  if (!clipped || RESERVED_SLUGS.has(clipped)) {
    return clipped === "risk" ? "risk-1" : "";
  }
  return clipped;
}

function deduplicateSlug(base: string, taken: Set<string>): string {
  if (!base) return "";
  if (!taken.has(base) && !RESERVED_SLUGS.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const trimmed = base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, "");
    const candidate = `${trimmed}${suffix}`;
    if (candidate && !taken.has(candidate) && !RESERVED_SLUGS.has(candidate)) {
      return candidate;
    }
  }
  return base;
}

/** Suggests a unique slug for a project or initiative from its display name. */
export function suggestEntitySlug(name: string, existingSlugs: Iterable<string>): string {
  const base = toSlugBase(name);
  if (!base) return "";
  return deduplicateSlug(base, new Set(existingSlugs));
}

/**
 * Suggests a unique person handle from a name, preferring first name (`anna`)
 * and falling back to `anna-k`, `anna-kowalska`, or numbered suffixes if taken.
 */
export function suggestPersonSlug(name: string, existingSlugs: Iterable<string>): string {
  const taken = new Set(existingSlugs);
  const tokens = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  if (tokens.length === 0) return "";
  const first = tokens[0].slice(0, SLUG_MAX);
  if (first && !taken.has(first) && !RESERVED_SLUGS.has(first)) {
    return first;
  }

  if (tokens.length > 1) {
    const initial = tokens[1][0];
    if (initial) {
      const firstInitial = `${first.slice(0, SLUG_MAX - 2)}-${initial}`;
      if (!taken.has(firstInitial) && !RESERVED_SLUGS.has(firstInitial)) {
        return firstInitial;
      }
    }
    const full = toSlugBase(name);
    if (full && !taken.has(full) && !RESERVED_SLUGS.has(full)) {
      return full;
    }
  }

  return deduplicateSlug(first, taken);
}

/** Extracts `WithEtag<T>` from an InTheLoopError `conflict` payload when present. */
export function extractConflictPayload<T>(err: unknown): WithEtag<T> | undefined {
  if (!err || typeof err !== "object" || !("current" in err)) return undefined;
  const current = (err as { current?: unknown }).current;
  if (!current || typeof current !== "object") return undefined;
  const obj = current as Record<string, unknown>;
  if (typeof obj.etag === "string" && obj.data && typeof obj.data === "object") {
    return current as WithEtag<T>;
  }
  return undefined;
}

/** Extracts `MarkdownDoc` from an InTheLoopError `conflict` payload when present. */
export function extractMarkdownConflict(err: unknown): MarkdownDoc | undefined {
  if (!err || typeof err !== "object" || !("current" in err)) return undefined;
  const current = (err as { current?: unknown }).current;
  if (!current || typeof current !== "object") return undefined;
  const obj = current as Record<string, unknown>;
  if (typeof obj.text === "string" && typeof obj.exists === "boolean") {
    return current as MarkdownDoc;
  }
  return undefined;
}
