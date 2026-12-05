import { useEffect, useRef, useState } from "react";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(text: string): boolean {
  const m = ISO_DATE.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

interface DateFieldProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

/**
 * Date field that always shows and accepts yyyy-mm-dd, independent of the OS
 * regional format. The calendar button opens the native picker, whose own
 * display format is never shown.
 */
export function DateField({
  id,
  value,
  onChange,
  disabled,
  className = "input",
  "aria-label": ariaLabel,
}: DateFieldProps) {
  const [draft, setDraft] = useState(value);
  const pickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => setDraft(value), [value]);

  const invalid = draft !== "" && !isValidIsoDate(draft);

  function commitOnBlur() {
    if (draft === "") {
      if (value !== "") onChange("");
    } else if (!isValidIsoDate(draft)) {
      setDraft(value);
    }
  }

  return (
    <span className="date-field">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="yyyy-mm-dd"
        maxLength={10}
        className={`${className}${invalid ? " input-error" : ""}`}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        value={draft}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (isValidIsoDate(next) && next !== value) onChange(next);
        }}
        onBlur={commitOnBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <button
        type="button"
        className="date-field-btn"
        aria-label="Open calendar"
        disabled={disabled}
        onClick={() => pickerRef.current?.showPicker?.()}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="3" width="12" height="11" rx="2" />
          <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
        </svg>
      </button>
      <input
        ref={pickerRef}
        type="date"
        className="date-field-native"
        tabIndex={-1}
        aria-hidden="true"
        value={isValidIsoDate(value) ? value : ""}
        disabled={disabled}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </span>
  );
}
