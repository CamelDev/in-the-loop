import "./happy-dom-setup.ts";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { InTheLoopApi } from "../src/renderer/src/api/types.ts";

const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { queryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter } = await import("react-router-dom");
const { ProblemsScreen } = await import("../src/renderer/src/screens/ProblemsScreen.tsx");

function install(problems: { path: string; rule: string; message: string; severity: "error" | "warning" }[]) {
  const repair = mock(async () => ({ changed: true, path: "X", created: ["config.json"] }));
  Object.defineProperty(window, "intheloop", {
    configurable: true,
    writable: true,
    value: {
      meta: {
        problems: mock(async () => ({ problems, blockedIntents: [] })),
        repairDataFolder: repair,
        get: mock(async () => ({})),
      },
      events: { on: mock(() => () => {}) },
    } as unknown as InTheLoopApi,
  });
  return repair;
}

describe("ProblemsScreen setup action", () => {
  beforeEach(() => queryClient.clear());
  afterEach(() => {
    cleanup();
    queryClient.clear();
  });

  const renderScreen = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ProblemsScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  test("a missing config.json offers Set up missing files", async () => {
    const repair = install([
      { path: "config.json", rule: "missing", message: "config.json is missing", severity: "error" },
    ]);
    renderScreen();
    fireEvent.click(await screen.findByRole("button", { name: "Set up missing files" }));
    await waitFor(() => expect(repair.mock.calls.length).toBe(1));
  });

  test("only one setup button is shown even when several standard files are missing", async () => {
    install([
      { path: "config.json", rule: "missing", message: "m", severity: "error" },
      { path: "schedule.json", rule: "missing", message: "m", severity: "warning" },
    ]);
    renderScreen();
    await screen.findByText("config.json");
    expect(screen.getAllByRole("button", { name: "Set up missing files" }).length).toBe(1);
  });

  test("no setup button when nothing is missing", async () => {
    install([{ path: "tasks/t-abc123.json", rule: "format", message: "x", severity: "warning" }]);
    renderScreen();
    await screen.findByText("tasks/t-abc123.json");
    expect(screen.queryByRole("button", { name: "Set up missing files" })).toBeNull();
  });
});
