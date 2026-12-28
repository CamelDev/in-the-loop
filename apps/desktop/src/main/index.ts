import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  screen,
  shell,
  type OpenDialogOptions,
} from "electron";
import {
  createCoreService,
  createDataFolder,
  generateApiSkillMarkdown,
  inspectDataFolder,
  repairDataFolder,
  DataStore,
  defaultSchedule,
  markShutdownPrompted,
  runRepeatScheduler,
  serializeError,
  shouldAutoOpenShutdown,
  shouldNotifyBlockStart,
  InTheLoopError,
  type ClockSnapshot,
  type EventMap,
  type ResolvedTheme,
  type ThemeMode,
  type ThemeState,
  type WorkspacesState,
  type WorkspaceSummary,
} from "@intheloop/core";
import { LocalApiServer } from "./api-server.ts";
import { createCloseGuard } from "./close-guard.ts";
import { createClosePrompt } from "./close-prompt.ts";
import { DayClock } from "./day-clock.ts";
import { FocusDriver } from "./focus-driver.ts";
import { registerIpcHandlers } from "./ipc.ts";
import { AppNotifier, registerWindowsAppUserModelId } from "./notifier.ts";
import {
  DEFAULT_API_SERVER_PORT,
  defaultWorkspaceName,
  generateApiToken,
  normalizeWorkspacePath,
  normalizeWorkspaceSettings,
  readSettings,
  removeWorkspace as removeWorkspaceFromSettings,
  renameWorkspace as renameWorkspaceInSettings,
  resolveInitialDataFolder,
  upsertWorkspace,
  type WindowBounds,
  writeSettings,
  type AppSettings,
} from "./settings.ts";
import { bringWindowToTop, setupSingleInstance } from "./single-instance.ts";
import { DataWatcher } from "./watcher.ts";

const currentDir = dirname(fileURLToPath(import.meta.url));
const rendererHtmlPath = join(currentDir, "../renderer/index.html");
const rendererHtmlUrl = pathToFileURL(rendererHtmlPath).toString();
const appIconPath = join(currentDir, "../../resources/icon.png");

// Dev runs use their own ID so their electron.exe shortcut can't lend its icon to the installed app.
const APP_USER_MODEL_ID = app.isPackaged ? "com.intheloop.desktop" : "com.intheloop.desktop.dev";
const APP_DISPLAY_NAME = "InTheLoop";

function resolveAppIconPath(basePath: string): string | undefined {
  if (basePath.includes("app.asar") && !basePath.includes("app.asar.unpacked")) {
    const unpacked = basePath.replace("app.asar", "app.asar.unpacked");
    if (existsSync(unpacked)) return unpacked;
  }
  return existsSync(basePath) ? basePath : undefined;
}

const resolvedAppIconPath = resolveAppIconPath(appIconPath);

app.setAppUserModelId(APP_USER_MODEL_ID);
registerWindowsAppUserModelId({
  appId: APP_USER_MODEL_ID,
  displayName: APP_DISPLAY_NAME,
  iconPath: resolvedAppIconPath,
});

let mainWindow: BrowserWindow | null = null;
let activeStore: DataStore | undefined;
let watcher: DataWatcher | undefined;
let dayClock: DayClock | undefined;
let focusDriver: FocusDriver | undefined;
let notifier: AppNotifier | undefined;
let currentSettings: AppSettings = {};
let schedulerRunning: Promise<void> | undefined;
let lastClockSnapshot: ClockSnapshot | undefined;
let testClockMs: number | null = null;
const getNow = (): Date => (testClockMs !== null ? new Date(testClockMs) : new Date());

/** Native fallback for when the page cannot show the close question (still loading, crashed). */
async function confirmCloseAppNative(win: BrowserWindow): Promise<boolean> {
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    title: APP_DISPLAY_NAME,
    message: "Close InTheLoop?",
    detail: "You won't get focus timer or day-block notifications until you open it again.",
    buttons: ["Close InTheLoop", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

let closePromptWindow: BrowserWindow | undefined;
const closePrompt = createClosePrompt({
  canAsk: () => {
    const win = closePromptWindow;
    return (
      !!win &&
      !win.isDestroyed() &&
      !win.webContents.isLoading() &&
      !win.webContents.isCrashed()
    );
  },
  request: () => {
    closePromptWindow!.webContents.send("intheloop:event:closeRequested", {});
  },
  fallback: () => confirmCloseAppNative(closePromptWindow!),
});

function confirmCloseApp(win: BrowserWindow): Promise<boolean> {
  closePromptWindow = win;
  return closePrompt.ask();
}

function confirmDiscardChanges(win: BrowserWindow): boolean {
  const response = dialog.showMessageBoxSync(win, {
    type: "warning",
    title: APP_DISPLAY_NAME,
    message: "You have unsaved changes.",
    detail: "Leave without saving?",
    buttons: ["Discard", "Stay"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

/**
 * Asks before the window's close button quits the app (explicit quits skip it)
 * and before unsaved text is lost.
 */
const closeGuard = createCloseGuard<BrowserWindow>({
  confirm: confirmCloseApp,
  confirmDiscard: confirmDiscardChanges,
});

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) {
      mainWindow = createWindow();
    }
    return;
  }
  bringWindowToTop(mainWindow, {
    focusApp: () => app.focus({ steal: true }),
  });
}

function sendEvent<K extends keyof EventMap>(name: K, payload: EventMap[K]): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(`intheloop:event:${name}`, payload);
}

function themeModeToNativeSource(mode: ThemeMode): "light" | "dark" | "system" {
  if (mode === "day") return "light";
  if (mode === "night") return "dark";
  return "system";
}

function getThemeState(): ThemeState {
  const mode: ThemeMode = currentSettings.theme ?? "auto";
  const resolved: ResolvedTheme =
    mode === "day"
      ? "day"
      : mode === "night"
        ? "night"
        : nativeTheme.shouldUseDarkColors
          ? "night"
          : "day";
  return { mode, resolved };
}

function windowBackgroundForTheme(resolved: ResolvedTheme): string {
  return resolved === "night" ? "#131519" : "#F6F6F3";
}

function applyTheme(mode: ThemeMode, persist: boolean): ThemeState {
  nativeTheme.themeSource = themeModeToNativeSource(mode);
  if (persist) {
    currentSettings = {
      ...currentSettings,
      theme: mode,
    };
    writeSettings(app.getPath("userData"), currentSettings);
  }
  const state = getThemeState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(windowBackgroundForTheme(state.resolved));
  }
  sendEvent("theme", state);
  return state;
}

function handleNativeThemeUpdated(): void {
  const state = getThemeState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(windowBackgroundForTheme(state.resolved));
  }
  sendEvent("theme", state);
}

function isAllowedNavigation(targetUrl: string): boolean {
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (!app.isPackaged && devUrl) {
    try {
      return new URL(targetUrl).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  }
  return targetUrl.split("#")[0] === rendererHtmlUrl;
}

function isBoundsVisible(bounds: WindowBounds): boolean {
  if (bounds.x === undefined || bounds.y === undefined) return true;
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    const right = bounds.x! + bounds.width;
    const bottom = bounds.y! + bounds.height;
    return (
      right > area.x + 40 &&
      bounds.x! < area.x + area.width - 40 &&
      bottom > area.y + 40 &&
      bounds.y! < area.y + area.height - 40
    );
  });
}

function getInitialWindowOptions(bounds?: WindowBounds): {
  width: number;
  height: number;
  x?: number;
  y?: number;
} {
  const width = Math.max(480, bounds?.width ?? 1280);
  const height = Math.max(600, bounds?.height ?? 800);
  if (bounds && bounds.x !== undefined && bounds.y !== undefined && isBoundsVisible(bounds)) {
    return { width, height, x: bounds.x, y: bounds.y };
  }
  return { width, height };
}

function saveWindowBounds(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return;
  const bounds = win.getBounds();
  currentSettings = {
    ...currentSettings,
    windowBounds: {
      x: bounds.x,
      y: bounds.y,
      width: Math.max(480, bounds.width),
      height: Math.max(600, bounds.height),
    },
  };
  writeSettings(app.getPath("userData"), currentSettings);
}

async function runSchedulerSafe(): Promise<void> {
  if (!activeStore) return;
  if (schedulerRunning) {
    await schedulerRunning;
    return;
  }
  const store = activeStore;
  schedulerRunning = (async () => {
    try {
      const result = await runRepeatScheduler(store, getNow());
      if (activeStore === store && (result.created.length > 0 || result.marked.length > 0)) {
        sendEvent("scheduled", result);
      }
    } catch {
      // Keep app running if a rule or write fails; problems are surfaced via store state.
    } finally {
      schedulerRunning = undefined;
    }
  })();
  await schedulerRunning;
}

function isDirectoryPath(folderPath: string): boolean {
  try {
    return existsSync(folderPath) && statSync(folderPath).isDirectory();
  } catch {
    return false;
  }
}

function getWorkspacesState(): WorkspacesState {
  const currentPath = activeStore?.getRoot() ?? null;
  const normCurrent = currentPath ? normalizeWorkspacePath(currentPath) : null;
  const records = currentSettings.workspaces ?? [];
  let activeId: string | null = null;
  const workspaces: WorkspaceSummary[] = records.map((ws) => {
    const isActive =
      normCurrent !== null && normalizeWorkspacePath(ws.path) === normCurrent;
    if (isActive) {
      activeId = ws.id;
    }
    return {
      id: ws.id,
      name: ws.name,
      path: ws.path,
      exists: isDirectoryPath(ws.path),
      isActive,
    };
  });
  return {
    workspaces,
    activeId,
    currentPath,
  };
}

function updateWindowTitle(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const state = getWorkspacesState();
  const active = state.activeId
    ? state.workspaces.find((w) => w.id === state.activeId)
    : undefined;
  const label =
    active?.name ?? (state.currentPath ? defaultWorkspaceName(state.currentPath) : undefined);
  mainWindow.setTitle(label ? `InTheLoop - WORKSPACE: ${label}` : "InTheLoop");
}

let transitionQueue: Promise<void> = Promise.resolve();

function runFolderTransition<T>(fn: () => Promise<T>): Promise<T> {
  const result = transitionQueue.then(fn, fn);
  transitionQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function startWatcherForStore(store: DataStore): Promise<void> {
  if (watcher) {
    await watcher.close();
    watcher = undefined;
  }
  watcher = new DataWatcher({
    store,
    usePolling: currentSettings.usePolling,
    onChanged: (info) => {
      sendEvent("changed", info);
      if (info.path === "config.json" || info.path === "schedule.json") {
        dayClock?.tick();
      }
    },
    onProblems: (ev) => {
      sendEvent("problems", ev);
    },
  });
  await watcher.ready();
}

/** Folder the user picked that still needs setup; main-process only. */
let pendingFolder: string | undefined;

async function closeActiveStore(): Promise<void> {
  if (watcher) {
    await watcher.close();
    watcher = undefined;
  }
  activeStore = undefined;
  dayClock?.reset();
  lastClockSnapshot = undefined;
  updateWindowTitle();
  sendEvent("dataFolderChanged", { path: null });
  sendEvent("workspaces", getWorkspacesState());
}

async function openDataFolder(folderPath: string, persistToSettings: boolean): Promise<void> {
  const resolvedPath = resolve(folderPath);
  if (!isDirectoryPath(resolvedPath)) {
    throw new InTheLoopError("not_found", "Workspace folder is no longer available on disk");
  }
  const nextStore = await DataStore.open(resolvedPath);
  activeStore = nextStore;

  if (persistToSettings) {
    currentSettings = upsertWorkspace(currentSettings, resolvedPath, { activate: true }).settings;
    writeSettings(app.getPath("userData"), currentSettings);
  }

  await startWatcherForStore(nextStore);
  dayClock?.reset();
  await runSchedulerSafe();
  const focusSnap = await focusDriver?.reconcileOnStartup();
  dayClock?.tick();
  if (focusSnap) {
    sendEvent("focus", focusSnap as unknown as EventMap["focus"]);
  }
  updateWindowTitle();
  sendEvent("dataFolderChanged", { path: resolvedPath });
  sendEvent("workspaces", getWorkspacesState());
  sendEvent("problems", {
    problems: nextStore.getProblems(),
    blockedIntents: nextStore.getBlockedIntents(),
  });
}

async function showFolderPicker(options: OpenDialogOptions): Promise<string | undefined> {
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return undefined;
  }
  return result.filePaths[0];
}

function createWindow(): BrowserWindow {
  const winOpts = getInitialWindowOptions(currentSettings.windowBounds);
  const win = new BrowserWindow({
    ...winOpts,
    minWidth: 480,
    minHeight: 600,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: windowBackgroundForTheme(getThemeState().resolved),
    ...(resolvedAppIconPath ? { icon: resolvedAppIconPath } : {}),
    webPreferences: {
      preload: join(currentDir, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.removeMenu();

  let boundsTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleBoundsSave = () => {
    if (boundsTimer !== undefined) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = undefined;
      saveWindowBounds(win);
    }, 250);
  };

  win.on("resize", scheduleBoundsSave);
  win.on("move", scheduleBoundsSave);
  win.on("close", (event) => closeGuard.handleClose(event, win));
  // Windows log off or shutdown: never hold the session up with a question.
  win.on("session-end", () => closeGuard.allowClose());
  // A page with unsaved text is holding the window open: ask whether to discard it.
  win.webContents.on("will-prevent-unload", (event) =>
    closeGuard.handleUnloadPrevented(event, win),
  );
  // The page reloaded or crashed while the close question was showing: keep the window.
  win.webContents.on("did-start-loading", () => closePrompt.answer(false));
  win.webContents.on("render-process-gone", () => closePrompt.answer(false));
  win.on("close", () => {
    if (boundsTimer !== undefined) {
      clearTimeout(boundsTimer);
      boundsTimer = undefined;
    }
    saveWindowBounds(win);
  });

  win.on("focus", () => {
    dayClock?.tick();
    void focusDriver?.tick();
    void runSchedulerSafe();
  });

  win.once("ready-to-show", () => {
    win.show();
    win.moveTop();
    win.focus();
  });

  win.webContents.once("did-finish-load", () => {
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
      win.focus();
    }
    dayClock?.tick();
    updateWindowTitle();
    sendEvent("theme", getThemeState());
    sendEvent("workspaces", getWorkspacesState());
    if (activeStore) {
      sendEvent("problems", {
        problems: activeStore.getProblems(),
        blockedIntents: activeStore.getBlockedIntents(),
      });
    }
  });

  win.webContents.on("did-fail-load", (_ev, code, desc) => {
    console.error(`Renderer failed to load (${code}): ${desc}`);
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:") {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(rendererHtmlPath);
  }

  return win;
}

const gotLock = setupSingleInstance(app, () => {
  focusMainWindow();
});

if (gotLock) {
  app.whenReady().then(async () => {
    const userDataDir = app.getPath("userData");
    const loadedSettings = readSettings(userDataDir);
    const normalizedSettings = normalizeWorkspaceSettings(loadedSettings);
    currentSettings = normalizedSettings.settings;
    if (normalizedSettings.changed) {
      writeSettings(userDataDir, currentSettings);
    }
    nativeTheme.themeSource = themeModeToNativeSource(currentSettings.theme ?? "auto");
    nativeTheme.on("updated", handleNativeThemeUpdated);

    notifier = new AppNotifier({
      iconPath: process.platform !== "darwin" ? resolvedAppIconPath : undefined,
      getSchedule: () => activeStore?.getSchedule()?.data ?? defaultSchedule(),
      onNotice: (notice) => {
        sendEvent("notice", notice as EventMap["notice"]);
      },
      onFocusWindow: () => {
        focusMainWindow();
      },
      onShutdownClick: () => {
        focusMainWindow();
        const date = lastClockSnapshot?.today ?? dayClock?.tick().today;
        if (date) {
          sendEvent("shutdownDue", { date, autoOpen: true } as EventMap["shutdownDue"]);
        }
      },
    });

    focusDriver = new FocusDriver({
      getStore: () => activeStore,
      clock: getNow,
      onFocus: (snapshot) => {
        sendEvent("focus", snapshot as unknown as EventMap["focus"]);
      },
      onFocusEnded: (snapshot) => {
        notifier?.notifyFocusEnded(snapshot.phase);
      },
      onBreakEnded: () => {
        notifier?.notifyBreakEnded();
      },
    });

    dayClock = new DayClock({
      getStore: () => activeStore,
      now: getNow,
      onClock: (snapshot) => {
        lastClockSnapshot = snapshot;
        sendEvent("clock", snapshot);
      },
      onDayChanged: ({ today, previousToday }) => {
        sendEvent("dayChanged", { today, previousDay: previousToday });
        void runSchedulerSafe();
      },
      onBlockChanged: (event) => {
        sendEvent("blockChanged", event);
        const store = activeStore;
        const schedule = store?.getSchedule()?.data ?? defaultSchedule();
        const snapshot = lastClockSnapshot;
        if (
          store &&
          snapshot &&
          shouldAutoOpenShutdown(
            schedule,
            store.getDayState(snapshot.today)?.data,
            snapshot,
            event.previousBlock ?? null,
          )
        ) {
          void markShutdownPrompted(store, getNow())
            .then(() => {
              notifier?.notifyShutdown();
              sendEvent("shutdownDue", {
                date: snapshot.today,
                autoOpen: true,
              } as EventMap["shutdownDue"]);
            })
            .catch(() => {
              // Keep app running if day-state write fails; problems surface via store state.
            });
          return;
        }
        if (shouldNotifyBlockStart(event.previousBlock ?? null, event.block, event.time)) {
          notifier?.notifyBlockStart(event.block!);
        }
      },
    });

    const service = createCoreService({
      getStore: () => activeStore,
      clock: getNow,
      host: {
        chooseDataFolder: async () => {
          const selected = await showFolderPicker({
            title: "Choose InTheLoop Data Folder",
            properties: ["openDirectory", "createDirectory"],
          });
          if (!selected) return { changed: false };
          const inspection = inspectDataFolder(selected);
          if (inspection.state !== "ready") {
            // Not opened yet: the renderer shows what was found and offers setup.
            // The path stays here in main; the renderer never supplies one.
            pendingFolder = selected;
            return { changed: false, path: selected, inspection };
          }
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(selected, true));
          return { changed: true, path: selected };
        },
        repairDataFolder: async () => {
          const fromPicker = pendingFolder !== undefined;
          const target = pendingFolder ?? activeStore?.getRoot();
          if (!target) {
            throw new InTheLoopError("not_found", "No data folder to set up");
          }
          const { created } = await repairDataFolder(target);
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(target, fromPicker));
          return { changed: true, path: target, created };
        },
        createDataFolder: async () => {
          const selected = await showFolderPicker({
            title: "Create InTheLoop Data Folder",
            properties: ["openDirectory", "createDirectory"],
          });
          if (!selected) return { changed: false };
          if (existsSync(join(selected, "config.json"))) {
            throw new InTheLoopError(
              "conflict",
              "Selected folder already contains config.json",
              { path: "config.json" },
            );
          }
          await createDataFolder(selected);
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(selected, true));
          return { changed: true, path: selected };
        },
        reveal: async () => {
          if (!activeStore) {
            throw new InTheLoopError("not_found", "No data folder is open");
          }
          const errMsg = await shell.openPath(activeStore.getRoot());
          if (errMsg) {
            throw new InTheLoopError("io", errMsg);
          }
        },
        copyText: (text: string) => {
          clipboard.writeText(text);
        },
        testNotification: () =>
          notifier
            ? notifier.sendTestNotification()
            : { sent: false, fallback: "Desktop notifications are unavailable" },
        onFocusChanged: (snapshot) => {
          sendEvent("focus", snapshot as unknown as EventMap["focus"]);
        },
        quitApp: () => {
          app.quit();
        },
        answerClose: (close: boolean) => closePrompt.answer(close),
        getTheme: () => getThemeState(),
        setTheme: (mode) => applyTheme(mode, true),
        listWorkspaces: () => getWorkspacesState(),
        switchWorkspace: async (id: string) => {
          const target = currentSettings.workspaces?.find((w) => w.id === id);
          if (!target) {
            throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
          }
          if (!isDirectoryPath(target.path)) {
            sendEvent("workspaces", getWorkspacesState());
            throw new InTheLoopError(
              "not_found",
              `Workspace folder is no longer available on disk: ${target.path}`,
            );
          }
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(target.path, true));
          return getWorkspacesState();
        },
        addExistingWorkspace: async () => {
          const selected = await showFolderPicker({
            title: "Add Existing Workspace Folder",
            properties: ["openDirectory", "createDirectory"],
          });
          if (!selected) {
            return { changed: false, state: getWorkspacesState() };
          }
          const inspection = inspectDataFolder(selected);
          if (inspection.state !== "ready") {
            pendingFolder = selected;
            return { changed: false, state: getWorkspacesState(), inspection };
          }
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(selected, true));
          return { changed: true, state: getWorkspacesState() };
        },
        createWorkspace: async () => {
          const selected = await showFolderPicker({
            title: "Create New Workspace Folder",
            properties: ["openDirectory", "createDirectory"],
          });
          if (!selected) {
            return { changed: false, state: getWorkspacesState() };
          }
          if (existsSync(join(selected, "config.json"))) {
            throw new InTheLoopError(
              "conflict",
              "Selected folder already contains config.json",
              { path: "config.json" },
            );
          }
          await createDataFolder(selected);
          pendingFolder = undefined;
          await runFolderTransition(() => openDataFolder(selected, true));
          return { changed: true, state: getWorkspacesState() };
        },
        renameWorkspace: (id: string, name: string) => {
          const updated = renameWorkspaceInSettings(currentSettings, id, name);
          currentSettings = updated.settings;
          writeSettings(app.getPath("userData"), currentSettings);
          updateWindowTitle();
          const state = getWorkspacesState();
          sendEvent("workspaces", state);
          return state;
        },
        removeWorkspace: async (id: string) => {
          return runFolderTransition(async () => {
            const { settings, wasActive } = removeWorkspaceFromSettings(currentSettings, id);
            currentSettings = settings;
            if (wasActive) {
              const fallback = (currentSettings.workspaces ?? []).find((w) =>
                isDirectoryPath(w.path),
              );
              if (fallback) {
                try {
                  await openDataFolder(fallback.path, true);
                } catch {
                  writeSettings(app.getPath("userData"), currentSettings);
                  await closeActiveStore();
                }
              } else {
                writeSettings(app.getPath("userData"), currentSettings);
                await closeActiveStore();
              }
            } else {
              writeSettings(app.getPath("userData"), currentSettings);
              sendEvent("workspaces", getWorkspacesState());
            }
            return getWorkspacesState();
          });
        },
        revealWorkspace: async (id: string) => {
          const target = currentSettings.workspaces?.find((w) => w.id === id);
          if (!target) {
            throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
          }
          if (!isDirectoryPath(target.path)) {
            sendEvent("workspaces", getWorkspacesState());
            throw new InTheLoopError(
              "not_found",
              `Workspace folder is no longer available on disk: ${target.path}`,
            );
          }
          const errMsg = await shell.openPath(target.path);
          if (errMsg) {
            throw new InTheLoopError("io", errMsg);
          }
        },
        getApiServer: () => {
          const cfg = ensureApiServerConfig();
          const status = apiServer?.getStatus();
          return {
            enabled: cfg.enabled,
            mode: cfg.mode,
            port: status?.running ? status.port : cfg.port,
            running: status?.running ?? false,
            bindAddress: status?.bindAddress ?? "127.0.0.1",
            token: cfg.token,
            ...(status?.error ? { error: status.error } : {}),
          };
        },
        updateApiServer: async (patch) => {
          const prev = ensureApiServerConfig();
          const next = {
            enabled: patch.enabled ?? prev.enabled,
            mode: patch.mode ?? prev.mode,
            port: patch.port ?? prev.port,
            token: prev.token,
          };
          currentSettings = { ...currentSettings, apiServer: next };
          writeSettings(app.getPath("userData"), currentSettings);
          const status = apiServer ? await apiServer.configure(next) : undefined;
          return {
            enabled: next.enabled,
            mode: next.mode,
            port: status?.running ? status.port : next.port,
            running: status?.running ?? false,
            bindAddress: status?.bindAddress ?? "127.0.0.1",
            token: next.token,
            ...(status?.error ? { error: status.error } : {}),
          };
        },
        regenerateApiServerToken: async () => {
          const prev = ensureApiServerConfig();
          const next = { ...prev, token: generateApiToken() };
          currentSettings = { ...currentSettings, apiServer: next };
          writeSettings(app.getPath("userData"), currentSettings);
          const status = apiServer ? await apiServer.configure(next) : undefined;
          return {
            enabled: next.enabled,
            mode: next.mode,
            port: status?.running ? status.port : next.port,
            running: status?.running ?? false,
            bindAddress: status?.bindAddress ?? "127.0.0.1",
            token: next.token,
            ...(status?.error ? { error: status.error } : {}),
          };
        },
        getApiServerSkillMarkdown: (options) => {
          const cfg = ensureApiServerConfig();
          const status = apiServer?.getStatus();
          return generateApiSkillMarkdown({
            port: status?.running ? status.port : cfg.port,
            mode: cfg.enabled ? cfg.mode : "off",
            token: cfg.token,
            inlineToken: options?.inlineToken,
          });
        },
      },
    });

    function ensureApiServerConfig() {
      if (currentSettings.apiServer) return currentSettings.apiServer;
      const created = {
        enabled: false,
        mode: "read_only" as const,
        port: DEFAULT_API_SERVER_PORT,
        token: generateApiToken(),
      };
      currentSettings = { ...currentSettings, apiServer: created };
      writeSettings(app.getPath("userData"), currentSettings);
      return created;
    }

    const apiServer = new LocalApiServer({
      getService: () => service,
      getStore: () => activeStore,
      clock: getNow,
      onTaskCreated: ({ count, source }) => {
        notifier?.notifyTaskAddedViaApi(count, source);
      },
    });

    registerIpcHandlers(ipcMain, service);

    if (process.env["INTHELOOP_TEST"] === "1") {
      ipcMain.handle("test:setClock", async (_ev, iso: unknown) => {
        if (iso !== null && typeof iso !== "string") {
          return {
            ok: false,
            error: serializeError(new InTheLoopError("invalid", "iso must be a string or null")),
          };
        }
        if (iso === null) {
          testClockMs = null;
        } else {
          const parsed = Date.parse(iso);
          if (Number.isNaN(parsed)) {
            return {
              ok: false,
              error: serializeError(new InTheLoopError("invalid", "Invalid ISO timestamp")),
            };
          }
          testClockMs = parsed;
        }
        dayClock?.tick();
        await focusDriver?.tick();
        return { ok: true, value: getNow().toISOString() };
      });
    }

    Menu.setApplicationMenu(null);

    const initialPath = resolveInitialDataFolder(process.argv, process.env, currentSettings);
    if (initialPath && isDirectoryPath(initialPath)) {
      try {
        await openDataFolder(initialPath, false);
      } catch {
        // Leave store closed so the welcome/recovery flow can handle an unreadable folder.
      }
    }

    dayClock.start();
    focusDriver.start();

    if (currentSettings.apiServer?.enabled) {
      await apiServer.configure(currentSettings.apiServer);
    }

    app.on("before-quit", () => {
      void apiServer.stop();
    });

    powerMonitor.on("shutdown", () => closeGuard.allowClose());
    powerMonitor.on("resume", () => {
      dayClock?.tick();
      void focusDriver?.tick();
    });
    powerMonitor.on("unlock-screen", () => {
      dayClock?.tick();
      void focusDriver?.tick();
    });

    mainWindow = createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow();
      }
    });
  });

  app.on("before-quit", () => {
    // app.quit() was asked for explicitly (Close InTheLoop in the shutdown ritual).
    closeGuard.allowClose();
    nativeTheme.off("updated", handleNativeThemeUpdated);
    dayClock?.stop();
    focusDriver?.stop();
    if (watcher) {
      void watcher.close();
      watcher = undefined;
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
