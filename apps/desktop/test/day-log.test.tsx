import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { InTheLoopError, dayLogTemplate } from "@intheloop/core";
import type {
  DayLogGetResult,
  ClockSnapshot,
  MarkdownDoc,
  MetaInfo,
  Person,
  Project,
  InTheLoopApi,
} from "../src/renderer/src/api/types.ts";
import {
  insertDayLogSectionItem,
  insertTokenAtCursor,
} from "../src/renderer/src/utils/daylogText.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const { MemoryRouter, Route, Routes, useLocation } = await import("react-router-dom");
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { DayLogScreen } = await import("../src/renderer/src/screens/DayLogScreen.tsx");
const { DayLogEditor } = await import("../src/renderer/src/components/DayLogEditor.tsx");
const { useState } = await import("react");

const TODAY = "2026-11-25";

const PERSON_SAM: Person = {
  slug: "sam",
  name: "Sam Chen",
  role: "Engineer",
  createdAt: "2026-11-01T10:00:00Z",
};

const PERSON_ANNA_K: Person = {
  slug: "anna-k",
  name: "Anna Kowalska",
  role: "Design",
  createdAt: "2026-11-01T10:00:00Z",
};

const PERSON_ANNA_M: Person = {
  slug: "anna-m",
  name: "Anna Meyer",
  role: "Product",
  createdAt: "2026-11-01T10:00:00Z",
};

const PROJECT_CLIENTS: Project = {
  slug: "clients",
  name: "Clients",
  color: "green",
  createdAt: "2026-11-01T10:00:00Z",
};

function createMockApi(overrides?: {
  getDayLog?: InTheLoopApi["dayLog"]["get"];
  saveDayLog?: InTheLoopApi["dayLog"]["save"];
  copyText?: InTheLoopApi["meta"]["copyText"];
}): InTheLoopApi {
  const defaultMeta: MetaInfo = {
    config: { schemaVersion: 1, timezone: "Europe/Warsaw", displayName: "Alex" },
    configEtag: "etag-cfg",
    dataPath: "/mock/data",
    today: TODAY,
    problemCount: 0,
    blockedCount: 0,
    readOnly: false,
  };

  const defaultClock: ClockSnapshot = {
    today: TODAY,
    time: "10:15",
    isWorkday: true,
    nextWorkday: "2026-11-26",
    currentBlock: null,
    nextBlock: null,
  };

  return {
    meta: {
      get: mock(async () => defaultMeta),
      updateConfig: mock(async () => {
        throw new Error("not implemented");
      }),
      problems: mock(async () => ({ problems: [], blockedIntents: [] })),
      fixFormat: mock(async () => undefined),
      assignProject: mock(async () => undefined),
      chooseDataFolder: mock(async () => ({ changed: false })),
      createDataFolder: mock(async () => ({ changed: false })),
      repairDataFolder: mock(async () => ({ changed: false, created: [] })),
      reveal: mock(async () => undefined),
      validate: mock(async () => ({ filesChecked: 0, errors: 0, warnings: 0, problems: [] })),
      retryIntent: mock(async () => undefined),
      discardIntent: mock(async () => undefined),
      copyText: overrides?.copyText ?? mock(async () => undefined),
      quit: mock(async () => undefined),
      answerClose: mock(async () => {}),
    },
    tasks: {
      list: mock(async () => []),
      get: mock(async () => {
        throw new Error("not implemented");
      }),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      remove: mock(async () => undefined),
      complete: mock(async () => {
        throw new Error("not implemented");
      }),
      reopen: mock(async () => {
        throw new Error("not implemented");
      }),
      move: mock(async () => {
        throw new Error("not implemented");
      }),
      quickMove: mock(async () => {
        throw new Error("not implemented");
      }),
      note: {
        get: mock(async () => ({ text: "", exists: false })),
        save: mock(async () => ({ text: "", exists: true, etag: "md-1" })),
      },
    },
    people: {
      list: mock(async () => [
        { data: PERSON_SAM, etag: "p-sam" },
        { data: PERSON_ANNA_K, etag: "p-ak" },
        { data: PERSON_ANNA_M, etag: "p-am" },
      ]),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    initiatives: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    projects: {
      list: mock(async () => [{ data: PROJECT_CLIENTS, etag: "proj-clients" }]),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      deleteImpact: mock(async () => ({ tasks: 0, rules: 0 })),
      delete: mock(async () => undefined),
    },
    quickAdd: {
      parse: mock(async () => {
        throw new Error("not implemented");
      }),
      commit: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    views: {
      myDay: mock(async () => {
        throw new Error("not implemented");
      }),
      wall: mock(async () => []),
      initiativeSummary: mock(async () => {
        throw new Error("not implemented");
      }),
      breadcrumbs: mock(async () => null),
    },
    day: {
      get: mock(async () => null),
      clock: mock(async () => defaultClock),
    },
    settings: {
      get: mock(async () => ({
        schedule: {
          data: {
            blocks: [],
            focusTimer: {
              focusMinutes: 25,
              shortBreakMinutes: 5,
              longBreakMinutes: 15,
              longBreakAfter: 4,
            },
            notifications: { enabled: true, sound: true, openShutdownRitual: true },
            workdays: ["mon", "tue", "wed", "thu", "fri"] as ("mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun")[],
          },
          etag: "sched-1",
        },
        isDefault: false,
      })),
      save: mock(async (schedule) => ({ data: schedule, etag: "sched-2" })),
      testNotification: mock(async () => ({ sent: true })),
    },
    theme: {
      get: mock(async () => ({ mode: "auto" as const, resolved: "day" as const })),
      set: mock(async (mode) => ({ mode, resolved: mode === "night" ? ("night" as const) : ("day" as const) })),
    },
    workspaces: {
      list: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      switch: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      addExisting: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data" } })),
      create: mock(async () => ({ changed: false, state: { workspaces: [], activeId: null, currentPath: "/mock/data" } })),
      rename: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      remove: mock(async () => ({ workspaces: [], activeId: null, currentPath: "/mock/data" })),
      reveal: mock(async () => undefined),
    },
    focus: {
      state: mock(async () => ({
        status: "idle" as const,
        phase: null,
        completed: 0,
        sessionNumber: 1,
        longBreakAfter: 4,
        remainingSeconds: 1500,
        date: TODAY,
      })),
      start: mock(async () => {
        throw new Error("not implemented");
      }),
      pause: mock(async () => {
        throw new Error("not implemented");
      }),
      resume: mock(async () => {
        throw new Error("not implemented");
      }),
      reset: mock(async () => {
        throw new Error("not implemented");
      }),
      skip: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    rules: {
      list: mock(async () => []),
      create: mock(async () => {
        throw new Error("not implemented");
      }),
      update: mock(async () => {
        throw new Error("not implemented");
      }),
      next: mock(async () => []),
    },
    schedule: {
      run: mock(async () => ({ today: TODAY, created: [], marked: [] })),
    },
    dayLog: {
      list: mock(async () => [] as string[]),
      get:
        overrides?.getDayLog ??
        mock(async (date: string): Promise<DayLogGetResult> => {
          const text = dayLogTemplate(date);
          return {
            exists: false,
            date,
            text,
          };
        }),
      save:
        overrides?.saveDayLog ??
        mock(async (_date: string, text: string): Promise<MarkdownDoc> => ({
          exists: true,
          text,
          etag: "bd-etag-1",
        })),
    },
    shutdown: {
      state: mock(async () => ({
        date: "2026-11-25",
        dayState: {
          date: "2026-11-25",
          focus: { completed: 0 },
          shutdown: {
            checklist: {
              reviewRisks: false,
              dayLog: false,
              breadcrumbs: false,
            },
          },
          createdAt: "2026-11-25T09:00:00Z",
          updatedAt: "2026-11-25T09:00:00Z",
        },
        summary: {
          tasksDone: 0,
          tasksForNextWorkday: 0,
          risksReviewed: 0,
          focusSessions: 0,
          breadcrumbCount: 0,
          nextWorkdayDate: "2026-11-26",
        },
        riskTasks: [],
        shutdownBlock: { start: "16:45", end: "17:00", name: "Shutdown ritual" },
        isLateBannerDue: false,
      })),
      saveStep: mock(async () => {
        throw new Error("not implemented");
      }),
      complete: mock(async () => {
        throw new Error("not implemented");
      }),
      reopen: mock(async () => {
        throw new Error("not implemented");
      }),
    },
    events: {
      on: mock(() => () => {}),
    },
  };
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>;
}

function renderDayLogRoute(initialPath = "/day-log") {
  const client = createAppQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="/day-log"
            element={
              <>
                <DayLogScreen />
                <LocationProbe />
              </>
            }
          />
          <Route
            path="/day-log/:date"
            element={
              <>
                <DayLogScreen />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("daylogText pure helpers", () => {
  test("insertDayLogSectionItem preserves CRLF and creates missing sections", () => {
    const crlf = "# Day log – 2026-11-25\r\n\r\n## Breadcrumbs for next day\r\n- First\r\n";
    const updated = insertDayLogSectionItem(crlf, "Breadcrumbs for next day", "- ");
    expect(updated).toBe(
      "# Day log – 2026-11-25\r\n\r\n## Breadcrumbs for next day\r\n- First\r\n- \r\n",
    );

    const withNewSection = insertDayLogSectionItem(updated, "Task candidates", "- [ ] ");
    expect(withNewSection).toContain("\r\n## Task candidates\r\n- [ ] \r\n");
  });

  test("insertTokenAtCursor pads non-whitespace neighbors cleanly", () => {
    expect(insertTokenAtCursor("- [ ] Fix bug", 13, 13, "#risk")).toEqual({
      text: "- [ ] Fix bug #risk",
      cursor: 19,
    });
    expect(insertTokenAtCursor("- [ ] Fix bug tomorrow", 13, 14, "#risk")).toEqual({
      text: "- [ ] Fix bug #risk tomorrow",
      cursor: 19,
    });
  });
});

/** The editor opens in Preview; switch to Edit and return the textarea. */
async function openEditor() {
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  return screen.findByLabelText("Day log markdown");
}

describe("DayLogScreen", () => {
  test("missing date shows template without calling save on mount; typing saves and Preview renders sanitized Markdown", async () => {
    const saveDayLog = mock(
      async (_date: string, text: string): Promise<MarkdownDoc> => ({
        exists: true,
        text,
        etag: "bd-saved-1",
      }),
    );

    window.intheloop = createMockApi({ saveDayLog });
    renderDayLogRoute("/day-log/2026-11-26");

    const textarea = (await openEditor()) as HTMLTextAreaElement;
    expect(textarea.value).toBe(dayLogTemplate("2026-11-26"));
    expect(screen.getByRole("status").textContent).toBe("Draft");
    expect(saveDayLog.mock.calls.length).toBe(0);

    // Typing updates status to Unsaved and Ctrl/Cmd+S triggers immediate save
    const edited = `${textarea.value}\n<script>alert(1)</script>\n[bad](javascript:alert(2))\n[docs](https://example.com)`;
    fireEvent.change(textarea, { target: { value: edited } });
    expect(screen.getByRole("status").textContent).toBe("Unsaved");

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    await waitFor(() => {
      expect(saveDayLog.mock.calls.length).toBe(1);
    });
    expect(saveDayLog.mock.calls[0]).toEqual(["2026-11-26", edited, undefined]);
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Saved");
    });

    // Switch to Preview mode and verify HTML sanitization
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = document.querySelector(".md-preview")!;
    expect(preview).toBeTruthy();
    expect(preview.querySelector("script")).toBeNull();
    expect(preview.innerHTML).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    const anchors = Array.from(preview.querySelectorAll("a"));
    expect(anchors.length).toBe(1);
    expect(anchors[0].getAttribute("href")).toBe("https://example.com");
    expect(anchors[0].getAttribute("target")).toBe("_blank");
  });

  test("insert buttons (+ Breadcrumb, + Loose thought, #risk, @ Person) insert expected snippets; there is no task candidate button", async () => {
    window.intheloop = createMockApi();
    renderDayLogRoute("/day-log");

    const textarea = (await openEditor()) as HTMLTextAreaElement;

    fireEvent.click(screen.getByRole("button", { name: "+ Breadcrumb" }));
    expect(textarea.value).toContain("## Breadcrumbs for next day\n- \n- ");

    fireEvent.click(screen.getByRole("button", { name: "+ Loose thought" }));
    expect(textarea.value).toContain("## Loose thoughts\n- \n- ");

    expect(screen.queryByRole("button", { name: /Task candidate/i })).toBeNull();
    expect(screen.queryByText(/Transform notes to tasks/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Promote/i })).toBeNull();
    expect(textarea.value).not.toContain("Task candidates");

    fireEvent.click(screen.getByRole("button", { name: "#risk" }));
    expect(textarea.value).toContain("#risk");

    fireEvent.change(screen.getByLabelText("Insert person"), { target: { value: "sam" } });
    expect(textarea.value).toContain("#risk @sam");
  });

  test("conflict on save displays ConflictBanner with Reload, Keep mine, Copy my text while preserving user draft", async () => {
    const initialText = `# Day log – ${TODAY}\n\n## Loose thoughts\n- Original task`;
    const diskText = `# Day log – ${TODAY}\n\n## Loose thoughts\n- Edited on disk`;
    const userDraft = `# Day log – ${TODAY}\n\n## Loose thoughts\n- My unsaved task`;

    let saveAttempts = 0;
    const saveDayLog = mock(
      async (_date: string, text: string, etag?: string): Promise<MarkdownDoc> => {
        saveAttempts++;
        if (saveAttempts === 1) {
          throw new InTheLoopError("conflict", "ETag mismatch", {
            path: "journal/2026/11/25/day-log.md",
            current: { exists: true, text: diskText, etag: "bd-disk-2" },
          });
        }
        return { exists: true, text, etag: `${etag}-saved` };
      },
    );
    const copyText = mock(async () => undefined);

    window.intheloop = createMockApi({
      getDayLog: mock(async (date: string) => ({
        exists: true,
        date,
        text: initialText,
        etag: "bd-init-1",
      })),
      saveDayLog,
      copyText,
    });

    renderDayLogRoute("/day-log");

    const textarea = (await openEditor()) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: userDraft } });
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("This changed on disk.");
    });
    expect(screen.getByRole("status").textContent).toBe("Conflict");

    // User's draft is preserved
    expect((screen.getByLabelText("Day log markdown") as HTMLTextAreaElement).value).toBe(
      userDraft,
    );

    // Copy my text copies draft
    fireEvent.click(screen.getByRole("button", { name: "Copy my text" }));
    expect(copyText.mock.calls.length).toBe(1);
    expect(copyText.mock.calls[0]).toEqual([userDraft]);

    // Keep mine -> Confirm overwrite saves with conflict etag
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() => {
      expect(saveDayLog.mock.calls.length).toBe(2);
    });
    expect(saveDayLog.mock.calls[1]).toEqual([TODAY, userDraft, "bd-disk-2"]);
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(screen.getByRole("status").textContent).toBe("Saved");
  });

  test("unsaved changes guard prompts when switching days and supports Stay / Save and leave", async () => {
    const saveDayLog = mock(
      async (_date: string, text: string): Promise<MarkdownDoc> => ({
        exists: true,
        text,
        etag: "bd-saved-guard",
      }),
    );

    window.intheloop = createMockApi({ saveDayLog });
    renderDayLogRoute("/day-log");

    const textarea = (await openEditor()) as HTMLTextAreaElement;
    const edited = `${textarea.value}\n- [ ] New unsaved item`;
    fireEvent.change(textarea, { target: { value: edited } });

    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));

    const dialog = screen.getByRole("alertdialog", { name: "Unsaved changes" });
    expect(dialog.textContent).toContain("You have unsaved changes. Leave without saving?");
    expect(screen.getByTestId("location-probe").textContent).toBe("/day-log");

    fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("location-probe").textContent).toBe("/day-log");

    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and leave" }));

    await waitFor(() => {
      expect(saveDayLog.mock.calls.length).toBe(1);
    });
    await waitFor(() => {
      expect(screen.getByTestId("location-probe").textContent).toBe("/day-log/2026-11-24");
    });
  });
});

function EditorHarness({ initial }: { initial: DayLogGetResult }) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState(initial.text);
  return (
    <DayLogEditor
      date={initial.date}
      initialData={data}
      draft={draft}
      onDraftChange={setDraft}
      onSavedDoc={(saved) => setData((prev) => ({ ...prev, ...saved }))}
      onConflict={() => {}}
      onResolveReload={() => {}}
      onResolveKeepMine={async () => {}}
      people={[]}
    />
  );
}

/** True when a page handler holds the window open (Electron then asks the main process). */
function windowCloseBlocked(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

describe("DayLogEditor", () => {
  test("holds the window open while text is unsaved, wherever the editor is used", async () => {
    const saveDayLog = mock(
      async (_date: string, text: string): Promise<MarkdownDoc> => ({
        exists: true,
        text,
        etag: "bd-saved-unload",
      }),
    );
    window.intheloop = createMockApi({ saveDayLog });
    const text = `# Day log – ${TODAY}\n\n## Breadcrumbs\n`;
    const view = render(
      <QueryClientProvider client={createAppQueryClient()}>
        <EditorHarness
          initial={{ exists: true, date: TODAY, text, etag: "bd-1" }}
        />
      </QueryClientProvider>,
    );

    const textarea = (await openEditor()) as HTMLTextAreaElement;
    expect(windowCloseBlocked()).toBe(false);

    fireEvent.change(textarea, { target: { value: `${textarea.value}- [ ] Unsaved item\n` } });
    expect(windowCloseBlocked()).toBe(true);

    await waitFor(() => expect(saveDayLog.mock.calls.length).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(windowCloseBlocked()).toBe(false));

    fireEvent.change(textarea, { target: { value: `${textarea.value}- [ ] Another\n` } });
    expect(windowCloseBlocked()).toBe(true);
    view.unmount();
    expect(windowCloseBlocked()).toBe(false);
  });
});
