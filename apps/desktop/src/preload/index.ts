import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  EVENT_NAMES,
  deserializeError,
  type ChannelMap,
  type EventMap,
  type InTheLoopApi,
} from "@intheloop/core/ipc-contract";

type IpcEnvelope<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown };

const VALID_EVENTS = new Set<string>(EVENT_NAMES);

async function invokeRaw<T>(channel: string, ...args: unknown[]): Promise<T> {
  const response = (await ipcRenderer.invoke(channel, ...args)) as IpcEnvelope<T>;
  if (response && typeof response === "object" && "ok" in response) {
    if (response.ok) {
      return response.value;
    }
    throw deserializeError(response.error);
  }
  return response as T;
}

async function invoke<K extends keyof ChannelMap>(
  channel: K,
  ...args: ChannelMap[K]["args"]
): Promise<ChannelMap[K]["result"]> {
  return invokeRaw<ChannelMap[K]["result"]>(channel, ...args);
}

const api: InTheLoopApi = {
  meta: {
    get: () => invoke("meta:get"),
    updateConfig: (...args) => invoke("meta:updateConfig", ...args),
    problems: () => invoke("meta:problems"),
    fixFormat: (...args) => invoke("meta:fixFormat", ...args),
    assignProject: (...args) => invoke("meta:assignProject", ...args),
    chooseDataFolder: () => invoke("meta:chooseDataFolder"),
    createDataFolder: () => invoke("meta:createDataFolder"),
    repairDataFolder: () => invoke("meta:repairDataFolder"),
    reveal: () => invoke("meta:reveal"),
    validate: () => invoke("meta:validate"),
    retryIntent: (...args) => invoke("meta:retryIntent", ...args),
    discardIntent: (...args) => invoke("meta:discardIntent", ...args),
    copyText: (...args) => invoke("meta:copyText", ...args),
    quit: () => invoke("meta:quit"),
    answerClose: (...args) => invoke("meta:answerClose", ...args),
  },
  tasks: {
    list: (...args) => invoke("tasks:list", ...args),
    get: (...args) => invoke("tasks:get", ...args),
    create: (...args) => invoke("tasks:create", ...args),
    update: (...args) => invoke("tasks:update", ...args),
    remove: (...args) => invoke("tasks:remove", ...args),
    complete: (...args) => invoke("tasks:complete", ...args),
    reopen: (...args) => invoke("tasks:reopen", ...args),
    move: (...args) => invoke("tasks:move", ...args),
    quickMove: (...args) => invoke("tasks:quickMove", ...args),
    note: {
      get: (...args) => invoke("tasks:note:get", ...args),
      save: (...args) => invoke("tasks:note:save", ...args),
    },
  },
  people: {
    list: () => invoke("people:list"),
    create: (...args) => invoke("people:create", ...args),
    update: (...args) => invoke("people:update", ...args),
    deleteImpact: (...args) => invoke("people:deleteImpact", ...args),
    delete: (...args) => invoke("people:delete", ...args),
  },
  initiatives: {
    list: () => invoke("initiatives:list"),
    create: (...args) => invoke("initiatives:create", ...args),
    update: (...args) => invoke("initiatives:update", ...args),
  },
  projects: {
    list: () => invoke("projects:list"),
    create: (...args) => invoke("projects:create", ...args),
    update: (...args) => invoke("projects:update", ...args),
    deleteImpact: (...args) => invoke("projects:deleteImpact", ...args),
    delete: (...args) => invoke("projects:delete", ...args),
  },
  quickAdd: {
    parse: (...args) => invoke("quickAdd:parse", ...args),
    commit: (...args) => invoke("quickAdd:commit", ...args),
  },
  views: {
    myDay: (...args) => invoke("views:myDay", ...args),
    wall: (...args) => invoke("views:wall", ...args),
    initiativeSummary: (...args) => invoke("views:initiativeSummary", ...args),
    breadcrumbs: (...args) => invoke("views:breadcrumbs", ...args),
  },
  day: {
    get: (...args) => invoke("day:get", ...args),
    clock: () => invoke("day:clock"),
  },
  settings: {
    get: () => invoke("settings:get"),
    save: (...args) => invoke("settings:save", ...args),
    testNotification: () => invoke("settings:testNotification"),
  },
  focus: {
    state: () => invoke("focus:state"),
    start: () => invoke("focus:start"),
    pause: () => invoke("focus:pause"),
    resume: () => invoke("focus:resume"),
    reset: () => invoke("focus:reset"),
    skip: () => invoke("focus:skip"),
  },
  rules: {
    list: () => invoke("rules:list"),
    create: (...args) => invoke("rules:create", ...args),
    update: (...args) => invoke("rules:update", ...args),
    next: () => invoke("rules:next"),
  },
  schedule: {
    run: () => invoke("schedule:run"),
  },
  dayLog: {
    list: (...args) => invoke("dayLog:list", ...args),
    get: (...args) => invoke("dayLog:get", ...args),
    save: (...args) => invoke("dayLog:save", ...args),
  },
  shutdown: {
    state: (...args) => invoke("shutdown:state", ...args),
    saveStep: (...args) => invoke("shutdown:saveStep", ...args),
    complete: () => invoke("shutdown:complete"),
    reopen: () => invoke("shutdown:reopen"),
  },
  theme: {
    get: () => invoke("theme:get"),
    set: (...args) => invoke("theme:set", ...args),
  },
  workspaces: {
    list: () => invoke("workspaces:list"),
    switch: (...args) => invoke("workspaces:switch", ...args),
    addExisting: () => invoke("workspaces:addExisting"),
    create: () => invoke("workspaces:create"),
    rename: (...args) => invoke("workspaces:rename", ...args),
    remove: (...args) => invoke("workspaces:remove", ...args),
    reveal: (...args) => invoke("workspaces:reveal", ...args),
  },
  apiServer: {
    get: () => invoke("apiServer:get"),
    update: (...args) => invoke("apiServer:update", ...args),
    regenerateToken: () => invoke("apiServer:regenerateToken"),
    skillMarkdown: (...args) => invoke("apiServer:skillMarkdown", ...args),
  },
  events: {
    on<K extends keyof EventMap>(
      name: K,
      handler: (payload: EventMap[K]) => void,
    ): () => void {
      if (!VALID_EVENTS.has(name)) {
        throw new Error(`Unknown event: ${String(name)}`);
      }
      const channel = `intheloop:event:${name}`;
      const listener = (_event: IpcRendererEvent, payload: EventMap[K]) => {
        handler(payload);
      };
      ipcRenderer.on(channel, listener);
      return () => {
        ipcRenderer.removeListener(channel, listener);
      };
    },
  },
};

if (process.env["INTHELOOP_TEST"] === "1") {
  api.test = {
    setClock: (iso: string | null) => invokeRaw<string>("test:setClock", iso),
  };
}

contextBridge.exposeInMainWorld("intheloop", api);
