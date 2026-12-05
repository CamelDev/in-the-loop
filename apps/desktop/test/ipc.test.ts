import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import {
  CHANNEL_NAMES,
  createCoreService,
  DataStore,
  deserializeError,
  InTheLoopError,
} from "@intheloop/core";
import { registerIpcHandlers, type IpcEnvelope, type IpcMainLike } from "../src/main/ipc.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

describe("IPC registration and error envelope", () => {
  test("registers every CHANNEL_NAMES channel, validates args first, and preserves InTheLoopError details", async () => {
    const root = mkdtempSync(join(tmpdir(), "um2-ipc-"));
    cpSync(EXAMPLE, root, { recursive: true });

    try {
      const store = await DataStore.open(root);
      const handlers = createCoreService({ getStore: () => store });

      const registered = new Map<
        string,
        (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<IpcEnvelope<unknown>>
      >();

      const mockIpc: IpcMainLike = {
        removeHandler(channel: string) {
          registered.delete(channel);
        },
        handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) {
          registered.set(
            channel,
            listener as (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<IpcEnvelope<unknown>>,
          );
        },
      };

      registerIpcHandlers(mockIpc, handlers);
      expect(Array.from(registered.keys())).toEqual([...CHANNEL_NAMES]);

      const dummyEvent = {} as IpcMainInvokeEvent;

      // Successful invocation
      const metaRes = await registered.get("meta:get")!(dummyEvent);
      expect(metaRes.ok).toBe(true);

      // Invalid path rejected by validateChannelArgs before service call
      const badFix = await registered.get("meta:fixFormat")!(dummyEvent, "../secret.json");
      expect(badFix.ok).toBe(false);
      if (!badFix.ok) {
        const err = deserializeError(badFix.error) as InTheLoopError;
        expect(err instanceof InTheLoopError).toBe(true);
        expect(err.code).toBe("invalid");
        expect(err.path).toBe("../secret.json");
      }

      // Conflict error preserves code, path, and current payload
      const task = store.getTask("t-k3j9x2")!;
      const conflictRes = await registered.get("tasks:update")!(
        dummyEvent,
        "t-k3j9x2",
        { title: "Updated" },
        "0".repeat(64),
      );
      expect(conflictRes.ok).toBe(false);
      if (!conflictRes.ok) {
        const err = deserializeError(conflictRes.error) as InTheLoopError;
        expect(err instanceof InTheLoopError).toBe(true);
        expect(err.code).toBe("conflict");
        expect(err.path).toBe("tasks/t-k3j9x2.json");
        expect((err.current as { etag: string }).etag).toBe(task.etag);
      }

      // Theme get/set and argument validation
      const initialTheme = await registered.get("theme:get")!(dummyEvent);
      expect(initialTheme).toEqual({ ok: true, value: { mode: "auto", resolved: "day" } });

      for (const mode of ["night", "day", "auto"] as const) {
        const setRes = await registered.get("theme:set")!(dummyEvent, mode);
        expect(setRes).toEqual({
          ok: true,
          value: { mode, resolved: mode === "night" ? "night" : "day" },
        });
      }

      const badTheme = await registered.get("theme:set")!(dummyEvent, "sepia");
      expect(badTheme.ok).toBe(false);
      if (!badTheme.ok) {
        const err = deserializeError(badTheme.error) as InTheLoopError;
        expect(err.code).toBe("invalid");
      }

      // Workspace channel arg validation and host delegation
      const wsListRes = await registered.get("workspaces:list")!(dummyEvent);
      expect(wsListRes).toEqual({
        ok: true,
        value: { workspaces: [], activeId: null, currentPath: root },
      });

      const badSwitch = await registered.get("workspaces:switch")!(dummyEvent, "   ");
      expect(badSwitch.ok).toBe(false);
      if (!badSwitch.ok) {
        expect((deserializeError(badSwitch.error) as InTheLoopError).code).toBe("invalid");
      }

      const badRenameEmpty = await registered.get("workspaces:rename")!(dummyEvent, "ws-1", "   ");
      expect(badRenameEmpty.ok).toBe(false);
      if (!badRenameEmpty.ok) {
        expect((deserializeError(badRenameEmpty.error) as InTheLoopError).code).toBe("invalid");
      }

      const badRenameMultiline = await registered.get("workspaces:rename")!(
        dummyEvent,
        "ws-1",
        "Line 1\nLine 2",
      );
      expect(badRenameMultiline.ok).toBe(false);

      const badRenameTooLong = await registered.get("workspaces:rename")!(
        dummyEvent,
        "ws-1",
        "x".repeat(81),
      );
      expect(badRenameTooLong.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
