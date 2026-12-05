import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { UpdateTaskPatch } from "@intheloop/core";
import type {
  ClockSnapshot,
  MetaInfo,
  Task,
  InTheLoopApi,
  WithEtag,
} from "../src/renderer/src/api/types.ts";
import {
  detectExternalFromUrl,
  formatLinkLabel,
  isValidHttpsUrlClient,
} from "../src/renderer/src/utils/links.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { TaskDetailScreen } = await import("../src/renderer/src/screens/TaskDetailScreen.tsx");

afterEach(() => {
  cleanup();
});

describe("link URL helpers", () => {
  test("detects Jira, GitHub, and Linear tickets from https URLs", () => {
    expect(detectExternalFromUrl("https://company.atlassian.net/browse/PROJ-142")).toEqual({
      provider: "jira",
      key: "PROJ-142",
    });
    expect(
      detectExternalFromUrl("https://company.atlassian.net/jira/software/boards/4?selectedIssue=APP-88"),
    ).toEqual({
      provider: "jira",
      key: "APP-88",
    });
    expect(detectExternalFromUrl("https://github.com/acme/web/pull/321")).toEqual({
      provider: "github",
      key: "#321",
    });
    expect(detectExternalFromUrl("https://linear.app/acme/issue/ENG-42/fix-auth")).toEqual({
      provider: "linear",
      key: "ENG-42",
    });
    expect(isValidHttpsUrlClient("http://company.atlassian.net/browse/PROJ-142")).toBe(false);
  });

  test("formats fallback link labels cleanly", () => {
    expect(formatLinkLabel("https://example.com/spec", "Checkout spec")).toBe("Checkout spec");
    expect(formatLinkLabel("https://company.atlassian.net/browse/PROJ-142")).toBe("PROJ-142");
    expect(formatLinkLabel("https://www.docs.example.com/guides/auth")).toBe(
      "docs.example.com/guides/auth",
    );
  });
});

describe("TaskDetailScreen external ticket and reference links UX", () => {
  test("links a Jira ticket with URL auto-detection, adds a reference link, and removes both", async () => {
    let taskState: WithEtag<Task> = {
      etag: "etag-1",
      data: {
        id: "t-lnk001",
        title: "Verify checkout rounding",
        project: "website",
        status: "todo",
        priority: "normal",
        risk: false,
        rank: "n",
        people: [],
        subtasks: [],
        createdAt: "2026-11-24T10:00:00Z",
      },
    };

    const updates: UpdateTaskPatch[] = [];

    const mockApi = {
      meta: {
        get: mock(async (): Promise<MetaInfo> => ({
          dataPath: "/tmp/demo",
          today: "2026-11-25",
          problemCount: 0,
          blockedCount: 0,
          readOnly: false,
          config: { schemaVersion: 1, timezone: "UTC" },
        })),
      },
      day: {
        clock: mock(async (): Promise<ClockSnapshot> => ({
          today: "2026-11-25",
          time: "10:00",
          isWorkday: true,
          nextWorkday: "2026-11-26",
          currentBlock: null,
          nextBlock: null,
        })),
      },
      tasks: {
        get: mock(async () => taskState),
        list: mock(async () => [taskState]),
        update: mock(async (_id: string, patch: UpdateTaskPatch) => {
          updates.push(patch);
          const nextData: Task = { ...taskState.data };
          if ("external" in patch) {
            if (patch.external === null || patch.external === undefined) {
              delete nextData.external;
            } else {
              nextData.external = patch.external;
            }
          }
          if ("links" in patch) {
            if (!patch.links || patch.links.length === 0) {
              delete nextData.links;
            } else {
              nextData.links = patch.links;
            }
          }
          taskState = { data: nextData, etag: `etag-${updates.length + 1}` };
          return taskState;
        }),
        note: {
          get: mock(async () => ({ exists: false, text: "", etag: "" })),
          save: mock(async (_id: string, text: string) => ({ exists: true, text, etag: "note-1" })),
        },
        complete: mock(async () => taskState),
        reopen: mock(async () => taskState),
        remove: mock(async () => undefined),
      },
      projects: { list: mock(async () => []) },
      initiatives: { list: mock(async () => []) },
      people: { list: mock(async () => []) },
      events: { on: () => () => {} },
    } as unknown as InTheLoopApi;

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = mockApi;

    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/tasks/t-lnk001"]}>
          <Routes>
            <Route path="/tasks/:id" element={<TaskDetailScreen />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByDisplayValue("Verify checkout rounding");

    fireEvent.click(screen.getByRole("tab", { name: /subtasks, dependencies/i }));
    // 1. Link external Jira ticket (auto-detects provider & key from pasted URL)
    fireEvent.click(screen.getByRole("button", { name: "+ Link ticket" }));
    const extUrlInput = screen.getByLabelText("Ticket URL (https://)");
    fireEvent.change(extUrlInput, {
      target: { value: "https://example.atlassian.net/browse/WEB-142" },
    });
    expect((screen.getByLabelText("Provider") as HTMLInputElement).value).toBe("jira");
    expect((screen.getByLabelText("Ticket key") as HTMLInputElement).value).toBe("WEB-142");

    fireEvent.click(screen.getByRole("button", { name: "Save ticket" }));
    await waitFor(() => {
      expect(updates[0]).toEqual({
        external: {
          provider: "jira",
          key: "WEB-142",
          url: "https://example.atlassian.net/browse/WEB-142",
        },
      });
    });

    // 2. Add a generic reference link
    fireEvent.click(screen.getByRole("button", { name: "+ Add link" }));
    fireEvent.change(screen.getByLabelText("URL (https://)"), {
      target: { value: "https://example.atlassian.net/wiki/spaces/ENG/pages/99" },
    });
    fireEvent.change(screen.getByLabelText("Label (optional)"), {
      target: { value: "Rounding spec" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));

    await waitFor(() => {
      expect(updates[1]).toEqual({
        links: [
          {
            url: "https://example.atlassian.net/wiki/spaces/ENG/pages/99",
            label: "Rounding spec",
          },
        ],
      });
    });

    // 3. Unlink external ticket and remove reference link
    await screen.findByRole("button", { name: "Unlink external ticket WEB-142" });
    fireEvent.click(screen.getByRole("button", { name: "Unlink external ticket WEB-142" }));
    await waitFor(() => {
      expect(updates[2]).toEqual({ external: undefined });
    });

    await screen.findByRole("button", { name: "Remove link Rounding spec" });
    fireEvent.click(screen.getByRole("button", { name: "Remove link Rounding spec" }));
    await waitFor(() => {
      expect(updates[3]).toEqual({ links: [] });
    });
  });
});
