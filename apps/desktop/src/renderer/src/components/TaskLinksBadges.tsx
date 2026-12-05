import type { Task } from "../api/types";
import { formatLinkLabel } from "../utils/links";

export interface ExternalTicketChipProps {
  external: Task["external"];
  stopPropagation?: boolean;
}

export interface LinksCountBadgeProps {
  links: Task["links"];
}

function ExternalArrowIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function BookmarkLinkIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/**
 * Clickable monospace badge for a task's 1:1 external ticket binding (e.g. Jira WEB-142).
 * Opens the https: URL externally via Electron's setWindowOpenHandler.
 */
export function ExternalTicketChip({ external, stopPropagation }: ExternalTicketChipProps) {
  if (!external) return null;
  const providerLabel = external.provider.toUpperCase();
  return (
    <a
      href={external.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`ext-ticket-chip ext-provider-${external.provider}`}
      title={`Open ${providerLabel} ticket ${external.key} (${external.url})`}
      aria-label={`Open ${external.provider} ticket ${external.key}`}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
      }}
    >
      <span className="ext-ticket-key">{external.key}</span>
      <ExternalArrowIcon />
    </a>
  );
}

/**
 * Row of clickable reference-link chips (label, or the URL when no label). Long text is ellipsized.
 */
export function TaskLinksList({ links }: LinksCountBadgeProps) {
  if (!links || links.length === 0) return null;
  return (
    <div className="task-links-list">
      {links.map((l, i) => {
        const text = formatLinkLabel(l.url, l.label);
        return (
          <a
            key={`${l.url}-${i}`}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="task-link-chip"
            title={l.label?.trim() ? `${l.label.trim()} (${l.url})` : l.url}
            onClick={(e) => e.stopPropagation()}
          >
            <BookmarkLinkIcon />
            <span className="task-link-text">{text}</span>
          </a>
        );
      })}
    </div>
  );
}

/**
 * Compact link counter indicator when a task has one or more generic reference links.
 */
export function LinksCountBadge({ links }: LinksCountBadgeProps) {
  if (!links || links.length === 0) return null;
  const summary = links.map((l) => formatLinkLabel(l.url, l.label)).join(", ");
  return (
    <span
      className="links-count-chip"
      role="img"
      title={`Links (${links.length}): ${summary}`}
      aria-label={`${links.length} reference ${links.length === 1 ? "link" : "links"}`}
    >
      <BookmarkLinkIcon />
      <span aria-hidden="true">{links.length}</span>
    </span>
  );
}
