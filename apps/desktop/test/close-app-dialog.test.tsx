import "./happy-dom-setup.ts";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { EventMap, InTheLoopApi } from "../src/renderer/src/api/types.ts";

const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react");
const { CloseAppDialog } = await import("../src/renderer/src/components/CloseAppDialog.tsx");

function installApi() {
  let emitClose: (() => void) | undefined;
  const answerClose = mock(async (_close: boolean) => {});
  window.intheloop = {
    meta: { answerClose },
    events: {
      on: <K extends keyof EventMap>(name: K, handler: (payload: EventMap[K]) => void) => {
        if (name === "closeRequested") {
          emitClose = () => (handler as (p: EventMap["closeRequested"]) => void)({});
        }
        return () => {
          emitClose = undefined;
        };
      },
    },
  } as unknown as InTheLoopApi;
  return {
    answerClose,
    requestClose: () => act(() => emitClose?.()),
  };
}

afterEach(() => {
  cleanup();
});

describe("CloseAppDialog", () => {
  test("stays hidden until main asks", () => {
    installApi();
    render(<CloseAppDialog />);
    expect(screen.queryByTestId("close-app-dialog")).toBeNull();
  });

  test("closes the app when confirmed", () => {
    const api = installApi();
    render(<CloseAppDialog />);
    api.requestClose();

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("close-app-cancel"));
    fireEvent.click(screen.getByTestId("close-app-confirm"));

    expect(api.answerClose.mock.calls).toEqual([[true]]);
    expect(screen.queryByTestId("close-app-dialog")).toBeNull();
  });

  test("keeps the app open on Cancel, Escape or a backdrop click", () => {
    const api = installApi();
    render(<CloseAppDialog />);

    api.requestClose();
    fireEvent.click(screen.getByTestId("close-app-cancel"));
    api.requestClose();
    fireEvent.keyDown(window, { key: "Escape" });
    api.requestClose();
    fireEvent.click(screen.getByTestId("close-app-overlay"));

    expect(api.answerClose.mock.calls).toEqual([[false], [false], [false]]);
    expect(screen.queryByTestId("close-app-dialog")).toBeNull();
  });
});
