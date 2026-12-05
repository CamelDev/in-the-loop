import { useEffect, useRef } from "react";

export type DayCloseAnimationKind = "fireworks" | "balloons" | "clapping-hands" | "thumbs-up";

export const DAY_CLOSE_ANIMATIONS: readonly DayCloseAnimationKind[] = [
  "fireworks",
  "balloons",
  "clapping-hands",
  "thumbs-up",
] as const;

export const DAY_CLOSE_ANIMATION_LABELS: Record<DayCloseAnimationKind, string> = {
  fireworks: "Fireworks",
  balloons: "Balloons",
  "clapping-hands": "Clapping hands",
  "thumbs-up": "Thumbs up",
};

export const DAY_CLOSE_ANIMATION_DURATION_MS = 4200;

const BURST_SLOTS = [
  { slot: 1, color: 1 },
  { slot: 2, color: 2 },
  { slot: 3, color: 3 },
  { slot: 4, color: 4 },
  { slot: 5, color: 5 },
  { slot: 6, color: 6 },
] as const;

const BALLOON_SLOTS = [
  { slot: 1, color: 1 },
  { slot: 2, color: 4 },
  { slot: 3, color: 2 },
  { slot: 4, color: 3 },
  { slot: 5, color: 5 },
  { slot: 6, color: 6 },
  { slot: 7, color: 1 },
  { slot: 8, color: 4 },
  { slot: 9, color: 3 },
  { slot: 10, color: 2 },
] as const;

const EMBLEM_SLOTS = [
  { slot: 1, color: 2 },
  { slot: 2, color: 4 },
  { slot: 3, color: 3 },
  { slot: 4, color: 1 },
  { slot: 5, color: 5 },
  { slot: 6, color: 6 },
  { slot: 7, color: 2 },
  { slot: 8, color: 4 },
] as const;

const SPARK_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330] as const;

export interface DayCloseCelebrationProps {
  kind: DayCloseAnimationKind;
  durationMs?: number;
  onComplete?: () => void;
}

/** Picks one of the four day-close celebration animations uniformly at random. */
export function pickRandomDayCloseAnimation(
  random: () => number = Math.random,
): DayCloseAnimationKind {
  const raw = random();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;
  const index = Math.floor(clamped * DAY_CLOSE_ANIMATIONS.length);
  return DAY_CLOSE_ANIMATIONS[index];
}

function FireworkBurstSvg() {
  return (
    <svg viewBox="0 0 140 140" className="celebration-svg" focusable="false">
      <circle cx="70" cy="70" r="42" className="celebration-burst-ring" />
      <circle cx="70" cy="70" r="8" className="celebration-burst-core" />
      {SPARK_ANGLES.map((deg, idx) => {
        const rad = (deg * Math.PI) / 180;
        const innerR = idx % 2 === 0 ? 16 : 20;
        const outerR = idx % 2 === 0 ? 54 : 40;
        const dotR = idx % 2 === 0 ? 58 : 44;
        const x1 = Number((70 + Math.cos(rad) * innerR).toFixed(2));
        const y1 = Number((70 + Math.sin(rad) * innerR).toFixed(2));
        const x2 = Number((70 + Math.cos(rad) * outerR).toFixed(2));
        const y2 = Number((70 + Math.sin(rad) * outerR).toFixed(2));
        const cx = Number((70 + Math.cos(rad) * dotR).toFixed(2));
        const cy = Number((70 + Math.sin(rad) * dotR).toFixed(2));
        return (
          <g
            key={deg}
            className={`celebration-spark ${idx % 2 === 0 ? "is-major" : "is-minor"}`}
          >
            <line x1={x1} y1={y1} x2={x2} y2={y2} strokeLinecap="round" />
            <circle cx={cx} cy={cy} r={idx % 2 === 0 ? 3.2 : 2.2} />
          </g>
        );
      })}
    </svg>
  );
}

function BalloonSvg() {
  return (
    <svg viewBox="0 0 64 110" className="celebration-svg" focusable="false">
      <path
        d="M32 68 C26 78, 38 88, 30 98 C27 102, 33 106, 31 109"
        className="celebration-balloon-string"
        fill="none"
      />
      <polygon points="28,64 36,64 32,70" className="celebration-balloon-knot" />
      <ellipse cx="32" cy="36" rx="22" ry="28" className="celebration-balloon-body" />
      <path
        d="M21 20 C17 26, 17 36, 20 43"
        className="celebration-balloon-shine"
        fill="none"
      />
    </svg>
  );
}

function ClappingHandsSvg() {
  return (
    <svg viewBox="0 0 96 96" className="celebration-svg" focusable="false">
      <g className="celebration-clap-rays">
        <line x1="48" y1="8" x2="48" y2="20" strokeLinecap="round" />
        <line x1="28" y1="14" x2="35" y2="24" strokeLinecap="round" />
        <line x1="68" y1="14" x2="61" y2="24" strokeLinecap="round" />
      </g>
      <g className="celebration-hand-left">
        <path
          d="M22 62 L18 44 C17 40 22 38 24 42 L28 53 L27 33 C27 29 32 29 33 33 L35 49 L38 29 C39 25 44 26 43 30 L42 50 L47 36 C49 32 53 34 52 38 L46 61 C44 69 36 74 29 72 C24 70 23 66 22 62 Z"
          className="celebration-hand-fill"
        />
      </g>
      <g className="celebration-hand-right">
        <path
          d="M74 62 L78 44 C79 40 74 38 72 42 L68 53 L69 33 C69 29 64 29 63 33 L61 49 L58 29 C57 25 52 26 53 30 L54 50 L49 36 C47 32 43 34 44 38 L50 61 C52 69 60 74 67 72 C72 70 73 66 74 62 Z"
          className="celebration-hand-fill-alt"
        />
      </g>
    </svg>
  );
}

function ThumbsUpSvg() {
  return (
    <svg viewBox="0 0 96 96" className="celebration-svg" focusable="false">
      <g className="celebration-thumb-stars">
        <path d="M22 22 L24 27 L29 29 L24 31 L22 36 L20 31 L15 29 L20 27 Z" />
        <path d="M74 18 L76 22 L80 24 L76 26 L74 30 L72 26 L68 24 L72 22 Z" />
        <path d="M78 52 L79.5 55 L82.5 56.5 L79.5 58 L78 61 L76.5 58 L73.5 56.5 L76.5 55 Z" />
        <path d="M26 66 L27.5 69 L30.5 70.5 L27.5 72 L26 75 L24.5 72 L21.5 70.5 L24.5 69 Z" />
      </g>
      <g className="celebration-thumb-hand">
        <rect x="18" y="45" width="16" height="30" rx="4" className="celebration-thumb-cuff" />
        <path
          d="M34 47 L46 25 C48 21 53 20 55 24 C57 28 54 36 52 41 L69 41 C74 41 77 45 76 49 C75 51 74 52 72 53 C75 54 76 58 74 61 C73 63 71 64 69 64 C72 66 72 70 69 72 C67 74 64 75 60 75 L34 75 Z"
          className="celebration-hand-fill"
        />
      </g>
    </svg>
  );
}

/**
 * Full-viewport decorative celebration overlay shown when the user closes their workday.
 * All visual positioning and animation timing live in CSS for strict CSP compliance.
 */
export function DayCloseCelebration({
  kind,
  durationMs = DAY_CLOSE_ANIMATION_DURATION_MS,
  onComplete,
}: DayCloseCelebrationProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  // Complete as soon as the last visible top-level animation ends; the timer is only a safety net.
  useEffect(() => {
    const timer = window.setTimeout(() => onCompleteRef.current?.(), durationMs);
    return () => window.clearTimeout(timer);
  }, [kind, durationMs]);

  const handleAnimationEnd = (e: React.AnimationEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    if (!root || e.target instanceof Element === false) return;
    const target = e.target as Element;
    if (target.parentElement !== root) return;
    target.setAttribute("data-done", "true");
    const pending = Array.from(root.children).filter(
      (el) => getComputedStyle(el).display !== "none" && !el.hasAttribute("data-done"),
    );
    if (pending.length === 0) onCompleteRef.current?.();
  };

  return (
    <div
      ref={rootRef}
      onAnimationEnd={handleAnimationEnd}
      className={`day-close-celebration day-close-celebration--${kind}`}
      data-testid="day-close-celebration"
      data-animation={kind}
      aria-hidden="true"
    >
      {kind === "fireworks" &&
        BURST_SLOTS.map(({ slot, color }) => (
          <div
            key={slot}
            className={`celebration-burst celebration-burst-${slot} celebration-c-${color}`}
          >
            <FireworkBurstSvg />
          </div>
        ))}

      {kind === "balloons" &&
        BALLOON_SLOTS.map(({ slot, color }) => (
          <div
            key={slot}
            className={`celebration-balloon celebration-balloon-${slot} celebration-c-${color}`}
          >
            <div className="celebration-balloon-sway">
              <BalloonSvg />
            </div>
          </div>
        ))}

      {kind === "clapping-hands" &&
        EMBLEM_SLOTS.map(({ slot, color }) => (
          <div
            key={slot}
            className={`celebration-clap celebration-clap-${slot} celebration-c-${color}`}
          >
            <ClappingHandsSvg />
          </div>
        ))}

      {kind === "thumbs-up" &&
        EMBLEM_SLOTS.map(({ slot, color }) => (
          <div
            key={slot}
            className={`celebration-thumb celebration-thumb-${slot} celebration-c-${color}`}
          >
            <ThumbsUpSvg />
          </div>
        ))}
    </div>
  );
}
