/**
 * Client-side helpers for validating, parsing, and formatting task external tickets
 * and generic reference links.
 */

export interface DetectedExternalRef {
  provider: string;
  key: string;
}

const JIRA_BROWSE_RE = /\/browse\/([A-Z][A-Z0-9_]*-\d+)(?:[/?#]|$)/;
const JIRA_ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
const GITHUB_ITEM_RE = /^\/[^/]+\/[^/]+\/(?:issues|pull)\/(\d+)(?:\/|$)/;
const LINEAR_ISSUE_RE = /^\/[^/]+\/issue\/([A-Z][A-Z0-9]*-\d+)(?:\/|$)/;

export function isValidHttpsUrlClient(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Attempts to infer `{ provider, key }` from a pasted ticket URL (Jira, GitHub, Linear).
 */
export function detectExternalFromUrl(rawUrl: string): DetectedExternalRef | null {
  const trimmed = rawUrl.trim();
  if (!isValidHttpsUrlClient(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    const jiraBrowse = JIRA_BROWSE_RE.exec(parsed.pathname);
    if (jiraBrowse) {
      return { provider: "jira", key: jiraBrowse[1] };
    }

    const selectedIssue = parsed.searchParams.get("selectedIssue");
    if (selectedIssue && JIRA_ISSUE_KEY_RE.test(selectedIssue)) {
      return { provider: "jira", key: selectedIssue };
    }

    if (host === "github.com") {
      const ghMatch = GITHUB_ITEM_RE.exec(parsed.pathname);
      if (ghMatch) {
        return { provider: "github", key: `#${ghMatch[1]}` };
      }
    }

    if (host === "linear.app") {
      const linearMatch = LINEAR_ISSUE_RE.exec(parsed.pathname);
      if (linearMatch) {
        return { provider: "linear", key: linearMatch[1] };
      }
    }

    if (host.endsWith(".atlassian.net")) {
      return { provider: "jira", key: "" };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Produces a readable display label for a generic reference link when no custom
 * label was provided.
 */
export function formatLinkLabel(url: string, label?: string): string {
  const trimmedLabel = label?.trim();
  if (trimmedLabel) return trimmedLabel;

  const detected = detectExternalFromUrl(url);
  if (detected && detected.key) return detected.key;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (!cleanPath || cleanPath === "/") return host;
    const shortPath = cleanPath.length > 32 ? `${cleanPath.slice(0, 31)}…` : cleanPath;
    return `${host}${shortPath}`;
  } catch {
    return url;
  }
}

export function formatLinkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
