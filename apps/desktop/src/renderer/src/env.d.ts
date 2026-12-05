/// <reference types="vite/client" />
import type { InTheLoopApi } from "@intheloop/core/ipc-contract";

declare global {
  interface Window {
    intheloop: InTheLoopApi;
  }
}
