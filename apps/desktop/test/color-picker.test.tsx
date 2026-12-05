import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  avatarProps,
  chipProps,
  contrastInk,
  dotProps,
  ganttBarProps,
  hexToHsv,
  hsvToHex,
  normalizeHexColor,
  PALETTE_PRESETS,
  personDotProps,
} from "../src/renderer/src/utils/colors";

const { cleanup, fireEvent, render, screen, within } = await import("@testing-library/react");
const { ColorPicker } = await import("../src/renderer/src/components/ColorPicker.tsx");

afterEach(() => {
  cleanup();
});

describe("color utilities", () => {
  test("normalizeHexColor handles 3-digit, 6-digit, uppercase, and rejects invalid strings", () => {
    expect(normalizeHexColor("#E11D48")).toBe("#e11d48");
    expect(normalizeHexColor("0ea5e9")).toBe("#0ea5e9");
    expect(normalizeHexColor("#f0a")).toBe("#ff00aa");
    expect(normalizeHexColor("abc")).toBe("#aabbcc");
    expect(normalizeHexColor("crimson")).toBeNull();
    expect(normalizeHexColor("#12345g")).toBeNull();
    expect(normalizeHexColor("#1234")).toBeNull();
  });

  test("hexToHsv and hsvToHex round-trip primary and custom colors", () => {
    for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#2457d6", "#e11d48", "#ffffff", "#000000"]) {
      const hsv = hexToHsv(hex);
      const back = hsvToHex(hsv.h, hsv.s, hsv.v);
      // Allow +/- 1 per channel from integer hue rounding
      const dist = [1, 3, 5].reduce(
        (acc, idx) =>
          acc + Math.abs(parseInt(hex.slice(idx, idx + 2), 16) - parseInt(back.slice(idx, idx + 2), 16)),
        0,
      );
      expect(dist).toBeLessThanOrEqual(4);
    }
  });

  test("contrastInk picks dark text for bright backgrounds and white for dark backgrounds", () => {
    expect(contrastInk("#fef08a")).toBe("#111827");
    expect(contrastInk("#1e3a8a")).toBe("#ffffff");
    expect(contrastInk("#dc2626")).toBe("#ffffff");
  });

  test("dotProps, chipProps, avatarProps, and ganttBarProps support both named and custom hex colors", () => {
    expect(dotProps("orange")).toEqual({ className: "dot dot-orange" });
    expect(dotProps("#e11d48")).toEqual({
      className: "dot",
      style: { backgroundColor: "#e11d48" },
    });

    expect(chipProps("teal")).toEqual({ className: "chip c-teal" });
    expect(chipProps("#0ea5e9")).toEqual({
      className: "chip chip-custom",
      style: { "--custom-color": "#0ea5e9" } as Record<string, string>,
    });

    expect(avatarProps("anna", "purple", "person-av")).toEqual({
      className: "av av-purple person-av",
    });
    expect(avatarProps("anna", "#e11d48", "person-av")).toEqual({
      className: "av av-custom person-av",
      style: { "--custom-color": "#e11d48" } as Record<string, string>,
    });

    expect(ganttBarProps("#fef08a", "solid", "gbar init-bar", { left: "10%" })).toEqual({
      className: "gbar init-bar gbar-custom",
      style: { left: "10%", backgroundColor: "#fef08a", color: "#111827" },
    });
    expect(ganttBarProps("#0ea5e9", "soft", "gbar task-bar", { width: "20%" })).toEqual({
      className: "gbar task-bar gbar-soft-custom",
      style: { width: "20%", "--custom-color": "#0ea5e9" } as Record<string, string>,
    });

    expect(personDotProps("anna", "teal")).toEqual({ className: "dot dot-teal" });
    expect(personDotProps("anna", "#e11d48")).toEqual({
      className: "dot",
      style: { backgroundColor: "#e11d48" },
    });
    expect(
      /^dot dot-(blue|orange|green|purple|pink|teal)$/.test(personDotProps("anna").className),
    ).toBe(true);
  });
});

describe("ColorPicker", () => {
  test("renders 20 predefined swatches and selects named or hex presets", () => {
    const onChange = mock(() => {});
    render(
      <div>
        <label htmlFor="test-cp">Color</label>
        <ColorPicker id="test-cp" value="blue" onChange={onChange} />
      </div>,
    );

    const trigger = screen.getByLabelText("Color");
    expect(trigger.textContent).toContain("Blue");
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Color palette" });
    const swatches = within(dialog).getByRole("group", { name: "Predefined colors" });
    expect(within(swatches).getAllByRole("button").length).toBe(PALETTE_PRESETS.length);

    // Select extended hex preset (Red -> #dc2626)
    fireEvent.click(within(swatches).getByRole("button", { name: "Red" }));
    expect(onChange.mock.calls).toEqual([["#dc2626"]]);
    expect(screen.queryByRole("dialog", { name: "Color palette" })).toBeNull();
  });

  test("supports Auto option when allowAuto is true", () => {
    const onChange = mock(() => {});
    render(<ColorPicker ariaLabel="Initiative color" value="purple" allowAuto onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Initiative color"));
    const dialog = screen.getByRole("dialog", { name: "Color palette" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Auto" }));

    expect(onChange.mock.calls).toEqual([[""]]);
  });

  test("expands More colors panel, normalizes hex input, and applies custom color", () => {
    const onChange = mock(() => {});
    render(<ColorPicker ariaLabel="Project color" value="blue" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Project color"));
    const dialog = screen.getByRole("dialog", { name: "Color palette" });

    fireEvent.click(within(dialog).getByRole("button", { name: /More colors/ }));
    const hexInput = within(dialog).getByLabelText("Hex color") as HTMLInputElement;
    expect(hexInput.value).toBe("#2457d6");

    fireEvent.change(hexInput, { target: { value: "#3B82F6" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));

    expect(onChange.mock.calls).toEqual([["#3b82f6"]]);
    expect(screen.queryByRole("dialog", { name: "Color palette" })).toBeNull();
  });

  test("updates draft color via Hue slider and closes on Escape", () => {
    const onChange = mock(() => {});
    render(<ColorPicker ariaLabel="Project color" value="#3b82f6" onChange={onChange} />);

    fireEvent.click(screen.getByLabelText("Project color"));
    const dialog = screen.getByRole("dialog", { name: "Color palette" });
    // Custom non-preset hex auto-expands More colors
    const hueSlider = within(dialog).getByLabelText("Hue") as HTMLInputElement;
    fireEvent.change(hueSlider, { target: { value: "120" } });

    const hexInput = within(dialog).getByLabelText("Hex color") as HTMLInputElement;
    expect(hexInput.value).not.toBe("#3b82f6");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Color palette" })).toBeNull();
    expect(onChange.mock.calls.length).toBe(0);
  });
});
