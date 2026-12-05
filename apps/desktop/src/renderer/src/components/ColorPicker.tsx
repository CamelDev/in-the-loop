import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ProjectColor } from "../api/types";
import {
  colorLabel,
  colorToHex,
  contrastInk,
  hexToHsv,
  hsvToHex,
  normalizeHexColor,
  PALETTE_PRESETS,
  type HsvColor,
} from "../utils/colors";

export interface ColorPickerProps {
  id?: string;
  value: ProjectColor | "";
  onChange: (color: ProjectColor | "") => void;
  /** When true, displays an "Auto" option that emits "". */
  allowAuto?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  /** Horizontal alignment of the popover relative to the trigger. */
  align?: "left" | "right";
  /** Trigger visual style: full form field ("default") or compact large dot with color-change icon ("dot"). */
  variant?: "default" | "dot";
}

function isCustomColor(value: ProjectColor | ""): boolean {
  if (!value) return false;
  return !PALETTE_PRESETS.some((p) => p.value === value || p.hex === value);
}

/**
 * Paint-inspired color picker with a 20-swatch predefined grid plus an expandable
 * "More colors" HSV spectrum pad, hue slider, hex input, and native system color picker.
 */
export function ColorPicker({
  id,
  value,
  onChange,
  allowAuto = false,
  disabled = false,
  ariaLabel,
  title,
  align = "left",
  variant = "default",
}: ColorPickerProps) {
  const autoId = useId();
  const triggerId = id ?? autoId;
  const rootRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);

  const resolvedHex = useMemo(() => colorToHex(value), [value]);
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(resolvedHex));
  const [hexInput, setHexInput] = useState<string>(resolvedHex);

  // Sync draft editor state whenever the popover opens or the external value changes.
  useEffect(() => {
    if (!open) return;
    const hex = colorToHex(value);
    setHsv(hexToHsv(hex));
    setHexInput(hex);
    setShowMore(isCustomColor(value));
  }, [open, value]);

  // Close on outside click or Escape key.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const draftHex = useMemo(() => normalizeHexColor(hexInput), [hexInput]);
  const previewHex = draftHex ?? hsvToHex(hsv.h, hsv.s, hsv.v);
  const pureHueHex = useMemo(() => hsvToHex(hsv.h, 1, 1), [hsv.h]);

  const updateFromHsv = useCallback((next: HsvColor) => {
    setHsv(next);
    setHexInput(hsvToHex(next.h, next.s, next.v));
  }, []);

  const pickPreset = (presetValue: ProjectColor | "") => {
    onChange(presetValue);
    setOpen(false);
  };

  const applyCustom = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) return;
    const matchingPreset = PALETTE_PRESETS.find((p) => p.hex === normalized);
    onChange(matchingPreset ? matchingPreset.value : normalized);
    setOpen(false);
  };

  const updateSvFromClientPoint = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    updateFromHsv({ h: hsv.h, s, v });
  };

  const handlePadPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    updateSvFromClientPoint(e.clientX, e.clientY);
  };

  const handlePadPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 && e.pressure === 0) return;
    updateSvFromClientPoint(e.clientX, e.clientY);
  };

  const handlePadKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.03;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      updateFromHsv({ ...hsv, s: Math.min(1, hsv.s + step) });
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      updateFromHsv({ ...hsv, s: Math.max(0, hsv.s - step) });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      updateFromHsv({ ...hsv, v: Math.min(1, hsv.v + step) });
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      updateFromHsv({ ...hsv, v: Math.max(0, hsv.v - step) });
    } else if (e.key === "Enter") {
      e.preventDefault();
      applyCustom();
    }
  };

  const labelText = colorLabel(value);

  return (
    <div ref={rootRef} className={`color-picker${variant === "dot" ? " color-picker-dot" : ""}`}>
      {variant === "dot" ? (
        <button
          id={triggerId}
          type="button"
          className="cp-dot-trigger"
          disabled={disabled}
          aria-label={ariaLabel ?? `Change color (${labelText})`}
          title={title ?? ariaLabel ?? "Change color"}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-color-value={value}
          onClick={() => setOpen((prev) => !prev)}
        >
          {value ? (
            <span
              className="cp-dot-large"
              style={{ backgroundColor: resolvedHex }}
              aria-hidden="true"
            />
          ) : (
            <span className="cp-dot-large cp-swatch-auto" aria-hidden="true" />
          )}
          <svg
            className="cp-dot-edit-icon"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M8 2a6 6 0 1 0 3.7 10.72c.66-.52.4-1.52-.43-1.64l-.65-.1a1.2 1.2 0 0 1-.96-1.56c.22-.64.86-1.02 1.53-.92h.31A2.5 2.5 0 0 0 14 6a4 4 0 0 0-6-4Z"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="5.5" cy="6.2" r="0.85" fill="currentColor" />
            <circle cx="8" cy="4.7" r="0.85" fill="currentColor" />
            <circle cx="10.7" cy="6" r="0.85" fill="currentColor" />
            <circle cx="5.3" cy="9.2" r="0.85" fill="currentColor" />
          </svg>
        </button>
      ) : (
        <button
          id={triggerId}
          type="button"
          className="cp-trigger"
          disabled={disabled}
          aria-label={ariaLabel}
          title={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-color-value={value}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="cp-trigger-main">
            {value ? (
              <span
                className="cp-swatch-dot"
                style={{ backgroundColor: resolvedHex }}
                aria-hidden="true"
              />
            ) : (
              <span className="cp-swatch-dot cp-swatch-auto" aria-hidden="true" />
            )}
            <span className="cp-trigger-label">{labelText}</span>
          </span>
          <svg
            className="cp-chevron"
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}

      {open && (
        <div
          className={`cp-popover${align === "right" ? " cp-popover-right" : ""}`}
          role="dialog"
          aria-label="Color palette"
        >
          <div className="cp-section-head">
            <span className="cp-section-title">Colors</span>
            {allowAuto && (
              <button
                type="button"
                className={`cp-auto-btn${value === "" ? " on" : ""}`}
                aria-pressed={value === ""}
                onClick={() => pickPreset("")}
              >
                <span className="cp-swatch-dot cp-swatch-auto" aria-hidden="true" />
                Auto
              </button>
            )}
          </div>

          <div className="cp-grid" role="group" aria-label="Predefined colors">
            {PALETTE_PRESETS.map((preset) => {
              const selected = value === preset.value || (value !== "" && value === preset.hex);
              return (
                <button
                  key={preset.value}
                  type="button"
                  className={`cp-swatch${selected ? " on" : ""}`}
                  style={{ backgroundColor: preset.hex, color: contrastInk(preset.hex) }}
                  title={preset.label}
                  aria-label={preset.label}
                  aria-pressed={selected}
                  onClick={() => pickPreset(preset.value)}
                >
                  {selected && (
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M3.5 8.5l3 3 6-6.5"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>

          <div className="cp-divider" />

          <button
            type="button"
            className="cp-more-btn"
            aria-expanded={showMore}
            onClick={() => setShowMore((prev) => !prev)}
          >
            <span className="cp-more-left">
              <span className="cp-rainbow-dot" aria-hidden="true" />
              More colors…
            </span>
            <svg
              className={`cp-chevron${showMore ? " open" : ""}`}
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 6l4 4 4-4"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {showMore && (
            <div className="cp-custom-panel">
              <div
                ref={padRef}
                className="cp-sv-pad"
                role="slider"
                tabIndex={0}
                aria-label="Color shade"
                aria-valuetext={previewHex}
                style={{ backgroundColor: pureHueHex }}
                onPointerDown={handlePadPointerDown}
                onPointerMove={handlePadPointerMove}
                onKeyDown={handlePadKeyDown}
              >
                <div className="cp-sv-white" />
                <div className="cp-sv-black" />
                <div
                  className="cp-sv-thumb"
                  style={{
                    left: `${hsv.s * 100}%`,
                    top: `${(1 - hsv.v) * 100}%`,
                    backgroundColor: previewHex,
                  }}
                />
              </div>

              <input
                type="range"
                min={0}
                max={360}
                value={hsv.h}
                aria-label="Hue"
                className="cp-hue-slider"
                onChange={(e) => {
                  const nextHue = Number(e.target.value);
                  updateFromHsv({ ...hsv, h: nextHue });
                }}
              />

              <div className="cp-custom-row">
                <label className="cp-native-wrap" title="System color picker">
                  <span
                    className="cp-preview-swatch"
                    style={{ backgroundColor: previewHex }}
                    aria-hidden="true"
                  />
                  <input
                    type="color"
                    className="cp-native-input"
                    aria-label="System color picker"
                    value={previewHex}
                    onChange={(e) => {
                      const nextHex = normalizeHexColor(e.target.value);
                      if (nextHex) {
                        setHexInput(nextHex);
                        setHsv(hexToHsv(nextHex));
                      }
                    }}
                  />
                </label>

                <input
                  type="text"
                  className="input mono cp-hex-input"
                  aria-label="Hex color"
                  placeholder="#2457d6"
                  maxLength={7}
                  value={hexInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHexInput(raw);
                    const normalized = normalizeHexColor(raw);
                    if (normalized) {
                      setHsv(hexToHsv(normalized));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyCustom();
                    }
                  }}
                />

                <button
                  type="button"
                  className="btn pri-b cp-apply-btn"
                  disabled={!draftHex}
                  onClick={applyCustom}
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
