import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  DAY_CLOSE_ANIMATIONS,
  DAY_CLOSE_ANIMATION_LABELS,
  DayCloseCelebration,
  pickRandomDayCloseAnimation,
} from "../src/renderer/src/components/DayCloseCelebration.tsx";

const { cleanup, render, screen } = await import("@testing-library/react");

afterEach(() => {
  cleanup();
});

describe("DayCloseCelebration", () => {
  test("DAY_CLOSE_ANIMATIONS defines all 4 requested animations and labels", () => {
    expect(DAY_CLOSE_ANIMATIONS).toEqual([
      "fireworks",
      "balloons",
      "clapping-hands",
      "thumbs-up",
    ]);
    expect(DAY_CLOSE_ANIMATION_LABELS).toEqual({
      fireworks: "Fireworks",
      balloons: "Balloons",
      "clapping-hands": "Clapping hands",
      "thumbs-up": "Thumbs up",
    });
  });

  test("pickRandomDayCloseAnimation maps random intervals evenly and handles boundary/invalid values", () => {
    expect(pickRandomDayCloseAnimation(() => 0)).toBe("fireworks");
    expect(pickRandomDayCloseAnimation(() => 0.24)).toBe("fireworks");
    expect(pickRandomDayCloseAnimation(() => 0.25)).toBe("balloons");
    expect(pickRandomDayCloseAnimation(() => 0.49)).toBe("balloons");
    expect(pickRandomDayCloseAnimation(() => 0.5)).toBe("clapping-hands");
    expect(pickRandomDayCloseAnimation(() => 0.74)).toBe("clapping-hands");
    expect(pickRandomDayCloseAnimation(() => 0.75)).toBe("thumbs-up");
    expect(pickRandomDayCloseAnimation(() => 0.999999)).toBe("thumbs-up");

    // Boundary & invalid inputs
    expect(pickRandomDayCloseAnimation(() => -0.5)).toBe("fireworks");
    expect(pickRandomDayCloseAnimation(() => 1)).toBe("thumbs-up");
    expect(pickRandomDayCloseAnimation(() => 1.5)).toBe("thumbs-up");
    expect(pickRandomDayCloseAnimation(() => Number.NaN)).toBe("fireworks");
  });

  for (const kind of DAY_CLOSE_ANIMATIONS) {
    test(`renders accessible, CSP-safe SVG overlay for ${kind}`, () => {
      render(<DayCloseCelebration kind={kind} />);
      const overlay = screen.getByTestId("day-close-celebration");
      expect(overlay.getAttribute("data-animation")).toBe(kind);
      expect(overlay.getAttribute("aria-hidden")).toBe("true");
      expect(overlay.classList.contains(`day-close-celebration--${kind}`)).toBe(true);

      const svgs = overlay.querySelectorAll("svg");
      expect(svgs.length).toBeGreaterThanOrEqual(1);

      // Strict CSP: zero inline style attributes anywhere inside the overlay
      expect(overlay.getAttribute("style")).toBeNull();
      expect(overlay.querySelectorAll("[style]").length).toBe(0);
    });
  }

  test("calls onComplete after durationMs and cancels timer if unmounted early", async () => {
    const onComplete = mock(() => {});
    const { unmount } = render(
      <DayCloseCelebration kind="fireworks" durationMs={25} onComplete={onComplete} />,
    );

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(onComplete.mock.calls.length).toBe(1);
    unmount();

    const onEarlyUnmount = mock(() => {});
    const second = render(
      <DayCloseCelebration kind="balloons" durationMs={40} onComplete={onEarlyUnmount} />,
    );
    second.unmount();

    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(onEarlyUnmount.mock.calls.length).toBe(0);
  });
});
