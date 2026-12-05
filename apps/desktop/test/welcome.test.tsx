import "./happy-dom-setup.ts";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { MetaInfo, InTheLoopApi } from "../src/renderer/src/api/types.ts";
import type { ChooseFolderResult, FolderInspection } from "@intheloop/core/ipc-contract";

const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { queryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { App } = await import("../src/renderer/src/App.tsx");

function installWelcomeApi(
  metaGetMock: () => Promise<MetaInfo>,
  chooseDataFolderMock: () => Promise<ChooseFolderResult>,
  repairDataFolderMock: () => Promise<{ changed: boolean; path?: string; created: string[] }> = mock(
    async () => ({ changed: false, created: [] }),
  ),
) {
  const api = {
    meta: {
      get: metaGetMock,
      chooseDataFolder: chooseDataFolderMock,
      createDataFolder: mock(async () => ({ changed: false })),
      repairDataFolder: repairDataFolderMock,
    },
    events: {
      on: mock(() => () => {}),
    },
  } as unknown as InTheLoopApi;

  Object.defineProperty(window, "intheloop", {
    value: api,
    configurable: true,
    writable: true,
  });
}

describe("First-run WelcomeScreen", () => {
  beforeEach(() => {
    queryClient.clear();
    window.location.hash = "";
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    window.location.hash = "";
  });

  test("renders WelcomeScreen cleanly when no data folder is open without refetching meta in a loop", async () => {
    const metaGetMock = mock(async (): Promise<MetaInfo> => {
      throw Object.assign(new Error("No data folder is open"), {
        name: "InTheLoopError",
        code: "not_found",
      });
    });
    const chooseMock = mock(async () => ({ changed: false }));
    installWelcomeApi(metaGetMock, chooseMock);

    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Choose a data folder" })).toBeTruthy();
    expect(screen.getByText("InTheLoop")).toBeTruthy();
    expect(screen.queryByText(/InTheLoop2/)).toBeNull();
    expect(document.querySelector("img.brand-mark")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose data folder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create data folder" })).toBeTruthy();

    // Give React Query / React Router time to settle and ensure no infinite loop occurs
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(metaGetMock.mock.calls.length).toBe(1);
    expect(window.location.hash).toBe("#/welcome");

    // Clicking Choose data folder invokes the IPC bridge once without unmounting WelcomeScreen on cancel
    fireEvent.click(screen.getByRole("button", { name: "Choose data folder" }));
    await waitFor(() => {
      expect(chooseMock.mock.calls.length).toBe(1);
    });
    expect(screen.getByRole("heading", { level: 1, name: "Choose a data folder" })).toBeTruthy();
  });
});

function inspection(over: Partial<FolderInspection>): FolderInspection {
  return {
    path: "C:\\Data\\intheloop",
    state: "empty",
    files: [
      { path: "config.json", status: "missing" },
      { path: "schedule.json", status: "missing" },
      { path: ".gitattributes", status: "missing" },
      { path: ".gitignore", status: "missing" },
    ],
    counts: { people: 0, initiatives: 0, projects: 0, tasks: 0, rules: 0 },
    filesChecked: 0,
    errors: 0,
    warnings: 0,
    problems: [],
    ...over,
  };
}

describe("WelcomeScreen folder check", () => {
  const noFolder = () =>
    mock(async (): Promise<MetaInfo> => {
      throw Object.assign(new Error("No data folder is open"), {
        name: "InTheLoopError",
        code: "not_found",
      });
    });

  beforeEach(() => {
    queryClient.clear();
    window.location.hash = "";
  });
  afterEach(() => {
    cleanup();
    queryClient.clear();
    window.location.hash = "";
  });

  test("an empty folder shows what is missing and offers setup, which calls repair once", async () => {
    const choose = mock(async () => ({
      changed: false,
      path: "C:\\Data\\intheloop",
      inspection: inspection({}),
    }));
    const repair = mock(async () => ({
      changed: true,
      path: "C:\\Data\\intheloop",
      created: ["config.json", "schedule.json", ".gitattributes", ".gitignore"],
    }));
    installWelcomeApi(noFolder(), choose, repair);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose data folder" }));
    expect(await screen.findByRole("heading", { name: "Folder check" })).toBeTruthy();
    expect(screen.getByText("C:\\Data\\intheloop")).toBeTruthy();
    expect(screen.getAllByText("Missing").length).toBe(4);
    expect(screen.getByText(/This folder is empty/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Set up missing files" }));
    await waitFor(() => expect(repair.mock.calls.length).toBe(1));
  });

  test("an invalid config.json shows the parse message and offers no setup button", async () => {
    const choose = mock(async () => ({
      changed: false,
      path: "D:\\brain",
      inspection: inspection({
        path: "D:\\brain",
        state: "invalid",
        files: [
          { path: "config.json", status: "invalid", message: "config.json is not valid JSON" },
          { path: "schedule.json", status: "ok" },
          { path: ".gitattributes", status: "ok" },
          { path: ".gitignore", status: "ok" },
        ],
      }),
    }));
    installWelcomeApi(noFolder(), choose);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose data folder" }));
    expect(await screen.findByRole("heading", { name: "Folder check" })).toBeTruthy();
    expect(screen.getByText(/config.json is not valid JSON/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up missing files" })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose data folder" })).toBeTruthy();
  });

  test("an incomplete folder lists what was found and the item counts", async () => {
    const choose = mock(async () => ({
      changed: false,
      path: "D:\\brain",
      inspection: inspection({
        path: "D:\\brain",
        state: "incomplete",
        files: [
          { path: "config.json", status: "ok" },
          { path: "schedule.json", status: "missing" },
          { path: ".gitattributes", status: "ok" },
          { path: ".gitignore", status: "ok" },
        ],
        counts: { people: 2, initiatives: 1, projects: 3, tasks: 12, rules: 1 },
        filesChecked: 24,
      }),
    }));
    installWelcomeApi(noFolder(), choose);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose data folder" }));
    await screen.findByRole("heading", { name: "Folder check" });
    expect(screen.getAllByText("Found").length).toBe(3);
    expect(screen.getAllByText("Missing").length).toBe(1);
    expect(screen.getByText(/12 tasks/)).toBeTruthy();
    expect(screen.getByText(/24 files checked/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up missing files" })).toBeTruthy();
  });
});
