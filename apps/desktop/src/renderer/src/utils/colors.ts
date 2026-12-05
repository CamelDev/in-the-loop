import type { CSSProperties } from "react";
import type { ProjectColor } from "../api/types";

export const NAMED_COLORS = [
  "blue",
  "orange",
  "green",
  "purple",
  "teal",
  "pink",
  "gray",
] as const;

export type NamedColor = (typeof NAMED_COLORS)[number];

export const PROJECT_COLORS: readonly NamedColor[] = NAMED_COLORS;

export const COLOR_LABELS: Record<NamedColor, string> = {
  blue: "Blue",
  orange: "Orange",
  green: "Green",
  purple: "Purple",
  teal: "Teal",
  pink: "Pink",
  gray: "Gray",
};

export const NAMED_COLOR_HEX: Record<NamedColor, `#${string}`> = {
  blue: "#2457d6",
  orange: "#d9822b",
  green: "#2f8f5b",
  purple: "#7a5ac8",
  teal: "#0f766e",
  pink: "#be185d",
  gray: "#5f6368",
};

export interface ColorPreset {
  /** Persisted value: named token for the 7 built-ins, or lowercase #rrggbb hex. */
  value: ProjectColor;
  /** Hex color used for rendering the swatch. */
  hex: `#${string}`;
  /** Accessible display name. */
  label: string;
}

/** 20 Paint-inspired predefined swatches (2 rows of 10), including all 7 named colors. */
export const PALETTE_PRESETS: readonly ColorPreset[] = [
  // Row 1: Classic / Primary
  { value: "gray", hex: "#5f6368", label: "Gray" },
  { value: "#dc2626", hex: "#dc2626", label: "Red" },
  { value: "orange", hex: "#d9822b", label: "Orange" },
  { value: "#ca8a04", hex: "#ca8a04", label: "Gold" },
  { value: "green", hex: "#2f8f5b", label: "Green" },
  { value: "teal", hex: "#0f766e", label: "Teal" },
  { value: "#0284c7", hex: "#0284c7", label: "Sky" },
  { value: "blue", hex: "#2457d6", label: "Blue" },
  { value: "purple", hex: "#7a5ac8", label: "Purple" },
  { value: "pink", hex: "#be185d", label: "Pink" },
  // Row 2: Extended
  { value: "#1f2937", hex: "#1f2937", label: "Charcoal" },
  { value: "#991b1b", hex: "#991b1b", label: "Crimson" },
  { value: "#ea580c", hex: "#ea580c", label: "Tangerine" },
  { value: "#65a30d", hex: "#65a30d", label: "Lime" },
  { value: "#10b981", hex: "#10b981", label: "Emerald" },
  { value: "#06b6d4", hex: "#06b6d4", label: "Cyan" },
  { value: "#4f46e5", hex: "#4f46e5", label: "Indigo" },
  { value: "#9333ea", hex: "#9333ea", label: "Violet" },
  { value: "#e11d48", hex: "#e11d48", label: "Rose" },
  { value: "#92400e", hex: "#92400e", label: "Brown" },
];

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;
const SHORT_HEX_RE = /^#?([0-9a-f]{3})$/i;
const FULL_HEX_RE = /^#?([0-9a-f]{6})$/i;

export function isNamedColor(color?: string): color is NamedColor {
  return typeof color === "string" && (NAMED_COLORS as readonly string[]).includes(color);
}

export function isHexColor(color?: string): color is `#${string}` {
  return typeof color === "string" && HEX_COLOR_RE.test(color);
}

/** Normalizes user-entered hex strings (#abc, abc, #AABBCC, aabbcc) to lowercase #rrggbb. */
export function normalizeHexColor(raw: string): `#${string}` | null {
  const trimmed = raw.trim();
  const full = FULL_HEX_RE.exec(trimmed);
  if (full) {
    return `#${full[1].toLowerCase()}`;
  }
  const short = SHORT_HEX_RE.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

/** Resolves any ProjectColor to a #rrggbb hex string for swatches and color editors. */
export function colorToHex(color?: ProjectColor | ""): `#${string}` {
  if (!color) return NAMED_COLOR_HEX.blue;
  if (isNamedColor(color)) return NAMED_COLOR_HEX[color];
  if (isHexColor(color)) return color;
  return NAMED_COLOR_HEX.blue;
}

/** Human-readable label for a color value (preset name, "Auto", or hex code). */
export function colorLabel(color?: ProjectColor | ""): string {
  if (!color) return "Auto";
  if (isNamedColor(color)) return COLOR_LABELS[color];
  const preset = PALETTE_PRESETS.find((p) => p.value === color || p.hex === color);
  if (preset) return preset.label;
  return color.toUpperCase();
}

export interface HsvColor {
  /** Hue in [0, 360]. */
  h: number;
  /** Saturation in [0, 1]. */
  s: number;
  /** Value (brightness) in [0, 1]. */
  v: number;
}

export function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeHexColor(hex) ?? NAMED_COLOR_HEX.blue;
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : d / max;
  return { h: Math.round(h), s, v: max };
}

export function hsvToHex(h: number, s: number, v: number): `#${string}` {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(1, s));
  const vv = Math.max(0, Math.min(1, v));

  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;

  let r: number;
  let g: number;
  let b: number;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Returns high-contrast ink color (#111827 or #ffffff) for text on a solid hex background. */
export function contrastInk(hex: string): "#111827" | "#ffffff" {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return "#ffffff";
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.45 ? "#111827" : "#ffffff";
}

function customColorStyle(hex: string, extra?: CSSProperties): CSSProperties {
  return { ...extra, "--custom-color": hex } as CSSProperties;
}

function joinClasses(...parts: Array<string | undefined | false>): string {
  return parts.filter(Boolean).join(" ");
}

/** Class & style props for a project/initiative color dot. */
export function dotProps(
  color?: ProjectColor,
  extraClass?: string,
): { className: string; style?: CSSProperties } {
  if (isHexColor(color)) {
    return {
      className: joinClasses("dot", extraClass),
      style: { backgroundColor: color },
    };
  }
  const named: NamedColor = isNamedColor(color) ? color : "blue";
  return {
    className: joinClasses("dot", `dot-${named}`, extraClass),
  };
}

/** Class & style props for a colored chip (e.g. project chip). */
export function chipProps(
  color?: ProjectColor,
  extraClass?: string,
): { className: string; style?: CSSProperties } {
  if (isHexColor(color)) {
    return {
      className: joinClasses("chip", "chip-custom", extraClass),
      style: customColorStyle(color),
    };
  }
  const named: NamedColor = isNamedColor(color) ? color : "blue";
  return {
    className: joinClasses("chip", `c-${named}`, extraClass),
  };
}

function slugHashIndex(slug: string): number {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 6;
}

const AUTO_AVATAR_DOT_COLORS: readonly NamedColor[] = [
  "blue",
  "orange",
  "green",
  "purple",
  "pink",
  "teal",
];

/** Class & style props for a person color dot (explicit color or deterministic auto color). */
export function personDotProps(
  slug: string,
  color?: ProjectColor,
  extraClass?: string,
): { className: string; style?: CSSProperties } {
  if (color) return dotProps(color, extraClass);
  return dotProps(AUTO_AVATAR_DOT_COLORS[slugHashIndex(slug)], extraClass);
}

/** Class & style props for a person avatar. */
export function avatarProps(
  slug: string,
  color?: ProjectColor,
  extraClass?: string,
): { className: string; style?: CSSProperties } {
  if (isHexColor(color)) {
    return {
      className: joinClasses("av", "av-custom", extraClass),
      style: customColorStyle(color),
    };
  }
  if (isNamedColor(color)) {
    return {
      className: joinClasses("av", `av-${color}`, extraClass),
    };
  }
  return {
    className: joinClasses("av", `av-${slugHashIndex(slug)}`, extraClass),
  };
}

/** Class & style props for a person chip (used in DayLog & Shutdown candidate previews). */
export function personChipProps(
  slug: string,
  color?: ProjectColor,
  extraClass?: string,
): { className: string; style?: CSSProperties } {
  if (isHexColor(color)) {
    return {
      className: joinClasses("chip", "chip-custom", extraClass),
      style: customColorStyle(color),
    };
  }
  if (isNamedColor(color)) {
    return {
      className: joinClasses("chip", `av-${color}`, extraClass),
    };
  }
  return {
    className: joinClasses("chip", `av-${slugHashIndex(slug)}`, extraClass),
  };
}

/** Class & style props for a timeline Gantt bar (solid initiative or soft project/task). */
export function ganttBarProps(
  color: ProjectColor | undefined,
  variant: "solid" | "soft",
  baseClass: string,
  extraStyle?: CSSProperties,
): { className: string; style?: CSSProperties } {
  if (isHexColor(color)) {
    if (variant === "solid") {
      return {
        className: joinClasses(baseClass, "gbar-custom"),
        style: {
          ...extraStyle,
          backgroundColor: color,
          color: contrastInk(color),
        },
      };
    }
    return {
      className: joinClasses(baseClass, "gbar-soft-custom"),
      style: customColorStyle(color, extraStyle),
    };
  }
  const named: NamedColor = isNamedColor(color) ? color : "blue";
  return {
    className: joinClasses(baseClass, variant === "solid" ? `gbar-${named}` : `gbar-soft-${named}`),
    style: extraStyle,
  };
}
