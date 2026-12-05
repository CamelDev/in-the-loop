import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { useEffect, useRef, useState } from "react";
import pkg from "../package.json";
import type { CoreAboutEvent, EventMap, InTheLoopApi } from "../src/renderer/src/api/types.ts";

const { QueryClientProvider } = await import("@tanstack/react-query");
const { act, cleanup, fireEvent, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const { createAppQueryClient } = await import("../src/renderer/src/api/queryClient.ts");
const { useAboutSignal } = await import("../src/renderer/src/api/queries.ts");
const { useAppEvents } = await import("../src/renderer/src/api/useAppEvents.ts");
const { AboutDialog } = await import("../src/renderer/src/components/AboutDialog.tsx");

function AboutHost() {
  useAppEvents();
  const aboutSignal = useAboutSignal();
  const [open, setOpen] = useState(false);
  const lastSeqRef = useRef<number>(aboutSignal.data?.seq ?? 0);

  useEffect(() => {
    const seq = aboutSignal.data?.seq ?? 0;
    if (seq > lastSeqRef.current) {
      lastSeqRef.current = seq;
      setOpen(true);
    }
  }, [aboutSignal.data?.seq]);

  return (
    <AboutDialog
      open={open}
      info={aboutSignal.data?.info ?? null}
      onClose={() => setOpen(false)}
    />
  );
}

afterEach(() => {
  cleanup();
});

describe("AboutDialog and about event", () => {
  test("opens on about IPC event, copies details, and closes via button, Escape, and backdrop", async () => {
    const listeners = new Map<keyof EventMap, ((payload: unknown) => void)[]>();
    const copyText = mock(async (_text: string) => {});

    (window as unknown as { intheloop: InTheLoopApi }).intheloop = {
      meta: { copyText },
      events: {
        on<K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void) {
          const list = listeners.get(name) ?? [];
          list.push(handler as (payload: unknown) => void);
          listeners.set(name, list);
          return () => {
            const cur = listeners.get(name) ?? [];
            listeners.set(
              name,
              cur.filter((fn) => fn !== handler),
            );
          };
        },
      },
    } as unknown as InTheLoopApi;

    const qc = createAppQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AboutHost />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();

    const payload: CoreAboutEvent = {
      appVersion: "0.1.0",
      schemaVersion: 1,
      electronVersion: "33.0.0",
      platform: "win32",
    };

    const emitAbout = () => {
      for (const fn of listeners.get("about") ?? []) {
        fn(payload);
      }
    };

    act(() => {
      emitAbout();
    });

    const dialog = await screen.findByRole("dialog", { name: "InTheLoop" });
    expect(dialog).toBeTruthy();
    expect(screen.getByText("Version 0.1.0")).toBeTruthy();
    expect(screen.getByText("0.1.0")).toBeTruthy();
    expect(screen.getByText("v1")).toBeTruthy();
    expect(screen.getByText("33.0.0")).toBeTruthy();
    expect(screen.queryByText("Data folder")).toBeNull();
    expect(screen.getByText("MIT License")).toBeTruthy();
    expect(screen.getByText("Mac / Win / Linux")).toBeTruthy();
    expect(screen.getByText("InTheLoop.pro")).toBeTruthy();
    expect(screen.queryByText(/check for updates/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await waitFor(() => {
      expect(copyText.mock.calls.length).toBe(1);
    });
    expect(copyText.mock.calls[0]?.[0]).toContain("InTheLoop 0.1.0");
    expect(copyText.mock.calls[0]?.[0]).toContain("Data schema: v1");
    expect(copyText.mock.calls[0]?.[0]).toContain("Electron: 33.0.0");
    expect(copyText.mock.calls[0]?.[0]).not.toContain("Data folder");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();

    // Close via Close button
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    // Reopen and close via Escape
    act(() => {
      emitAbout();
    });
    await screen.findByRole("dialog", { name: "InTheLoop" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Reopen and close via backdrop click
    act(() => {
      emitAbout();
    });
    const reopened = await screen.findByRole("dialog", { name: "InTheLoop" });
    fireEvent.click(reopened.parentElement!);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("falls back to package.json version when opened directly without IPC info", async () => {
    const onClose = mock(() => {});
    render(<AboutDialog open info={null} onClose={onClose} />);

    const dialog = await screen.findByRole("dialog", { name: "InTheLoop" });
    expect(dialog).toBeTruthy();
    expect(screen.getByText(`Version ${pkg.version}`)).toBeTruthy();
    expect(screen.getByText(pkg.version)).toBeTruthy();
    expect(screen.getByRole("link", { name: /GitHub Repository/i }).getAttribute("href")).toBe(
      "https://github.com/CamelDev/in-the-loop",
    );
    expect(screen.queryByText(/check for updates/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close about dialog" }));
    expect(onClose.mock.calls.length).toBe(1);
  });
});
