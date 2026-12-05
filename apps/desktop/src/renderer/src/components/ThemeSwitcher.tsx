import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useTheme } from "../api/queries";
import type { ThemeMode, ThemeState } from "../api/types";
import { NavIcon, type NavIconName } from "./NavIcon";

const THEME_OPTIONS: readonly { value: ThemeMode; label: string; icon: NavIconName }[] = [
  { value: "day", label: "Day", icon: "themeDay" },
  { value: "night", label: "Night", icon: "themeNight" },
  { value: "auto", label: "Auto", icon: "themeAuto" },
];

function optionForMode(mode: ThemeMode) {
  return THEME_OPTIONS.find((opt) => opt.value === mode) ?? THEME_OPTIONS[2];
}

/** Sidebar icon button beside Settings that opens a Day / Night / Auto theme menu. */
export function ThemeSwitcher() {
  const queryClient = useQueryClient();
  const themeQuery = useTheme();
  const mode: ThemeMode = themeQuery.data?.mode ?? "auto";
  const current = optionForMode(mode);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const setThemeMutation = useMutation({
    mutationFn: (nextMode: ThemeMode) => {
      if (window.intheloop?.theme?.set) {
        return window.intheloop.theme.set(nextMode);
      }
      const prefersDark =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      const resolved =
        nextMode === "day" ? "day" : nextMode === "night" ? "night" : prefersDark ? "night" : "day";
      return Promise.resolve<ThemeState>({ mode: nextMode, resolved });
    },
    onMutate: async (nextMode) => {
      const prev = queryClient.getQueryData<ThemeState>(queryKeys.theme);
      const optimisticResolved =
        nextMode === "day" ? "day" : nextMode === "night" ? "night" : prev?.resolved ?? "day";
      queryClient.setQueryData<ThemeState>(queryKeys.theme, {
        mode: nextMode,
        resolved: optimisticResolved,
      });
      if (nextMode === "day" || nextMode === "night") {
        document.documentElement.dataset.theme = nextMode;
      }
      document.documentElement.dataset.themeMode = nextMode;
      return { prev };
    },
    onSuccess: (nextState) => {
      queryClient.setQueryData<ThemeState>(queryKeys.theme, nextState);
      document.documentElement.dataset.theme = nextState.resolved;
      document.documentElement.dataset.themeMode = nextState.mode;
    },
    onError: (_err, _nextMode, context) => {
      if (context?.prev) {
        queryClient.setQueryData<ThemeState>(queryKeys.theme, context.prev);
        document.documentElement.dataset.theme = context.prev.resolved;
        document.documentElement.dataset.themeMode = context.prev.mode;
      }
    },
  });

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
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
    const activeIndex = THEME_OPTIONS.findIndex((opt) => opt.value === mode);
    const target = itemRefs.current[activeIndex >= 0 ? activeIndex : 0];
    target?.focus();
  }, [open, mode]);

  const handleSelect = (nextMode: ThemeMode) => {
    setOpen(false);
    triggerRef.current?.focus();
    if (nextMode !== mode) {
      setThemeMutation.mutate(nextMode);
    }
  };

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const count = THEME_OPTIONS.length;
    const focusedIndex = itemRefs.current.findIndex((el) => el === document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      itemRefs.current[(focusedIndex + 1) % count]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      itemRefs.current[(focusedIndex - 1 + count) % count]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      itemRefs.current[count - 1]?.focus();
    }
  };

  return (
    <div className="theme-switcher" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="theme-trigger"
        aria-label={`Theme: ${current.label}`}
        title={`Theme: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <NavIcon name={current.icon} className="nav-icon" />
      </button>

      {open && (
        <div
          className="theme-menu"
          role="menu"
          aria-label="Theme"
          onKeyDown={handleMenuKeyDown}
        >
          {THEME_OPTIONS.map((opt, idx) => {
            const selected = opt.value === mode;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={selected ? "theme-menu-item on" : "theme-menu-item"}
                onClick={() => handleSelect(opt.value)}
              >
                <span className="theme-menu-label">
                  <NavIcon name={opt.icon} size={16} className="nav-icon" />
                  <span>{opt.label}</span>
                </span>
                {selected && (
                  <span className="theme-menu-check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
