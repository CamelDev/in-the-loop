import type { Priority } from "../api/types";

interface PriorityIconProps {
  priority: Priority;
  size?: number;
  className?: string;
}

const PRIORITY_META: Record<Priority, { label: string; className: string }> = {
  high: { label: "High priority", className: "p-high" },
  normal: { label: "Normal priority", className: "p-normal" },
  later: { label: "Later priority", className: "p-later" },
};

/**
 * Crisp inline SVG priority indicator:
 * - high: red arrow up
 * - normal: blue horizontal line
 * - later: gray arrow right
 */
export function PriorityIcon({ priority, size = 14, className }: PriorityIconProps) {
  const meta = PRIORITY_META[priority] ?? PRIORITY_META.normal;
  const cls = className ? `pri-icon ${meta.className} ${className}` : `pri-icon ${meta.className}`;

  return (
    <span
      className={cls}
      role="img"
      title={meta.label}
      aria-label={meta.label}
      data-priority={priority}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {priority === "high" && (
          <>
            <path d="M12 19V5" />
            <path d="M6 11l6-6 6 6" />
          </>
        )}
        {priority === "normal" && <path d="M5 12h14" />}
        {priority === "later" && (
          <>
            <path d="M5 12h14" />
            <path d="M13 6l6 6-6 6" />
          </>
        )}
      </svg>
    </span>
  );
}
