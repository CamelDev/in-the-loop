import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { CoreServiceHandlers } from "@intheloop/core";
import {
  CHANNEL_NAMES,
  serializeError,
  validateChannelArgs,
  type SerializedError,
} from "@intheloop/core/ipc-contract";

export type IpcEnvelope<T> =
  | { ok: true; value: T }
  | { ok: false; error: SerializedError };

export type IpcMainLike = Pick<IpcMain, "handle" | "removeHandler">;

/**
 * Registers `ipcMain.handle` for every channel in `CHANNEL_NAMES`.
 * Validates argument shapes before calling the core service and serializes any
 * thrown error using `serializeError` inside an `IpcEnvelope`.
 */
export function registerIpcHandlers(ipc: IpcMainLike, handlers: CoreServiceHandlers): void {
  for (const channel of CHANNEL_NAMES) {
    ipc.removeHandler(channel);
    ipc.handle(
      channel,
      async (_event: IpcMainInvokeEvent, ...args: unknown[]): Promise<IpcEnvelope<unknown>> => {
        try {
          validateChannelArgs(channel, args);
          const fn = handlers[channel] as (...callArgs: unknown[]) => Promise<unknown>;
          const value = await fn(...args);
          return { ok: true, value };
        } catch (err) {
          return { ok: false, error: serializeError(err) };
        }
      },
    );
  }
}
