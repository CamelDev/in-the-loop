import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Priority } from "../api/types";
import { PriorityIcon } from "./PriorityIcon";

const OPTIONS: readonly { value: Priority; label: string }[] = [
  { value: "high", label: "High" },
  { value: "normal", label: "Normal" },
  { value: "later", label: "Later" },
];

interface PriorityPickerProps {
  id: string;
  value: Priority;
  disabled?: boolean;
  onChange: (next: Priority) => void;
}

/** Dropdown showing a priority icon beside each option (native selects cannot render icons). */
export function PriorityPicker({ id, value, disabled, onChange }: PriorityPickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = OPTIONS.find((o) => o.value === value) ?? OPTIONS[1];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const idx = OPTIONS.findIndex((o) => o.value === value);
    itemRefs.current[idx >= 0 ? idx : 0]?.focus();
  }, [open, value]);

  const select = (next: Priority) => {
    setOpen(false);
    triggerRef.current?.focus();
    if (next !== value) onChange(next);
  };

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const count = OPTIONS.length;
    const i = itemRefs.current.findIndex((el) => el === document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      itemRefs.current[(i + 1) % count]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      itemRefs.current[(i - 1 + count) % count]?.focus();
    }
  };

  return (
    <div className="pri-picker" ref={containerRef}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="input pri-picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((p) => !p)}
      >
        <span className="pri-picker-label">
          <PriorityIcon priority={current.value} size={16} />
          <span>{current.label}</span>
        </span>
        <span className="pri-picker-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div className="pri-picker-menu" role="listbox" aria-labelledby={id} onKeyDown={onMenuKeyDown}>
          {OPTIONS.map((opt, idx) => (
            <button
              key={opt.value}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              className={opt.value === value ? "pri-picker-item on" : "pri-picker-item"}
              onClick={() => select(opt.value)}
            >
              <PriorityIcon priority={opt.value} size={16} />
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
