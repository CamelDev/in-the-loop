import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router-dom";
import type { Project } from "../api/types";
import { useProjects } from "../api/queries";

interface NavigationHistoryValue {
  /** Most recent distinct non-task route visited before the current location, if any. */
  previousRoute: string | null;
}

const NavigationHistoryContext = createContext<NavigationHistoryValue | null>(null);

const MAX_HISTORY = 50;

function formatLocationKey(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

function stripQuery(route: string): string {
  const q = route.indexOf("?");
  return q === -1 ? route : route.slice(0, q);
}

/** Map an app route path (with optional query string) to a human-readable screen label. */
export function getRouteLabel(route: string, projectsBySlug?: Map<string, Project>): string {
  const pathname = stripQuery(route);
  if (pathname === "/" || pathname === "") return "My Day";
  if (pathname === "/timeline") return "Timeline";
  if (pathname === "/initiatives") return "Initiatives";
  if (pathname === "/recurring") return "Recurring";
  if (pathname === "/people") return "People";
  if (pathname === "/problems") return "Problems";
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "Settings";
  if (pathname === "/day-log" || pathname.startsWith("/day-log/")) return "Day log";
  if (pathname.startsWith("/projects/")) {
    const slug = decodeURIComponent(pathname.slice("/projects/".length).split("/")[0] ?? "");
    if (slug) {
      return projectsBySlug?.get(slug)?.name ?? slug;
    }
    return "Project";
  }
  return "My Day";
}

/** Tracks in-app navigation history so Back links return to the actual previous view. */
export function NavigationHistoryProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const currentKey = formatLocationKey(location.pathname, location.search);
  const stackRef = useRef<string[]>([currentKey]);
  const [previousRoute, setPreviousRoute] = useState<string | null>(null);

  useEffect(() => {
    const stack = stackRef.current;
    const top = stack[stack.length - 1];

    if (top !== currentKey) {
      if (stack.length >= 2 && stack[stack.length - 2] === currentKey) {
        stack.pop();
      } else {
        stack.push(currentKey);
        if (stack.length > MAX_HISTORY) {
          stack.shift();
        }
      }
    }

    // Find the most recent distinct non-task route prior to the current location.
    let prev: string | null = null;
    for (let i = stack.length - 2; i >= 0; i -= 1) {
      const candidate = stack[i];
      if (candidate !== currentKey && !stripQuery(candidate).startsWith("/tasks/")) {
        prev = candidate;
        break;
      }
    }
    setPreviousRoute(prev);
  }, [currentKey]);

  const value = useMemo(() => ({ previousRoute }), [previousRoute]);

  return (
    <NavigationHistoryContext.Provider value={value}>
      {children}
    </NavigationHistoryContext.Provider>
  );
}

export interface BackTarget {
  to: string;
  label: string;
  isFallback: boolean;
}

/** Resolve the smart back target and label ("Back to Timeline", "Back to My Day", etc.). */
export function useBackNavigation(fallback?: { to: string; label: string }): BackTarget {
  const ctx = useContext(NavigationHistoryContext);
  const projectsQuery = useProjects();

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const entry of projectsQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [projectsQuery.data]);

  const prev = ctx?.previousRoute ?? null;
  if (prev) {
    return {
      to: prev,
      label: `Back to ${getRouteLabel(prev, projectsBySlug)}`,
      isFallback: false,
    };
  }

  return {
    to: fallback?.to ?? "/",
    label: fallback?.label ?? "Back to My Day",
    isFallback: true,
  };
}

export interface BackLinkProps {
  fallbackTo?: string;
  fallbackLabel?: string;
  className?: string;
}

/** Universal smart back link that returns to the previous screen, falling back to My Day. */
export function BackLink({ fallbackTo, fallbackLabel, className }: BackLinkProps) {
  const target = useBackNavigation(
    fallbackTo || fallbackLabel
      ? { to: fallbackTo ?? "/", label: fallbackLabel ?? "Back to My Day" }
      : undefined,
  );
  return (
    <Link to={target.to} className={className}>
      {target.label}
    </Link>
  );
}
