import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { InTheLoopError, type ThemeMode } from "@intheloop/core";
import writeFileAtomic from "write-file-atomic";

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  path: string;
}

export interface ApiServerSettings {
  enabled: boolean;
  mode: "read_only" | "read_write";
  port: number;
  token: string;
}

export const DEFAULT_API_SERVER_PORT = 47831;

export function generateApiToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface AppSettings {
  dataFolder?: string;
  activeWorkspaceId?: string;
  workspaces?: WorkspaceRecord[];
  windowBounds?: WindowBounds;
  usePolling?: boolean;
  theme?: ThemeMode;
  apiServer?: ApiServerSettings;
}

const SETTINGS_FILE = "settings.json";
const MAX_WORKSPACE_NAME = 80;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Normalizes a workspace path for deduplication and matching (case-insensitive on Windows). */
export function normalizeWorkspacePath(
  folderPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolved = resolve(folderPath);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Derives a default workspace display name from a directory path. */
export function defaultWorkspaceName(folderPath: string): string {
  const resolved = resolve(folderPath);
  const base = basename(resolved).trim();
  const raw = base.length > 0 ? base : resolved;
  const chars = [...raw];
  return chars.length > MAX_WORKSPACE_NAME ? chars.slice(0, MAX_WORKSPACE_NAME).join("") : raw;
}

/** Generates a unique opaque workspace id (`ws-xxxxxxxx`). */
export function generateWorkspaceId(existingIds?: ReadonlySet<string>): string {
  for (let i = 0; i < 64; i++) {
    const candidate = `ws-${randomBytes(4).toString("hex")}`;
    if (!existingIds?.has(candidate)) {
      return candidate;
    }
  }
  return `ws-${Date.now().toString(16)}`;
}

function sanitizeWorkspaceName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[\r\n]/.test(trimmed)) return undefined;
  const chars = [...trimmed];
  return chars.length > MAX_WORKSPACE_NAME
    ? chars.slice(0, MAX_WORKSPACE_NAME).join("")
    : trimmed;
}

function parseWindowBounds(raw: unknown): WindowBounds | undefined {
  if (!isPlainObject(raw)) return undefined;
  const { x, y, width, height } = raw;
  if (
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width <= 0 ||
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return undefined;
  }
  const bounds: WindowBounds = {
    width: Math.round(width),
    height: Math.round(height),
  };
  if (typeof x === "number" && Number.isFinite(x)) {
    bounds.x = Math.round(x);
  }
  if (typeof y === "number" && Number.isFinite(y)) {
    bounds.y = Math.round(y);
  }
  return bounds;
}

function parseApiServerSettings(raw: unknown): ApiServerSettings | undefined {
  if (!isPlainObject(raw)) return undefined;
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : false;
  const mode = raw.mode === "read_write" ? "read_write" : "read_only";
  const rawPort = typeof raw.port === "number" && Number.isInteger(raw.port) ? raw.port : DEFAULT_API_SERVER_PORT;
  const port = rawPort >= 1024 && rawPort <= 65535 ? rawPort : DEFAULT_API_SERVER_PORT;
  const token =
    typeof raw.token === "string" && raw.token.trim().length >= 16
      ? raw.token.trim()
      : generateApiToken();
  return { enabled, mode, port, token };
}

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "day" || value === "night" || value === "auto";
}

function parseWorkspaces(
  raw: unknown,
  platform: NodeJS.Platform = process.platform,
): WorkspaceRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkspaceRecord[] = [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();

  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const rawId = typeof item.id === "string" ? item.id.trim() : "";
    const rawPath = typeof item.path === "string" ? item.path.trim() : "";
    if (!rawId || !rawPath) continue;

    const resolvedPath = resolve(rawPath);
    const normPath = normalizeWorkspacePath(resolvedPath, platform);
    if (seenIds.has(rawId) || seenPaths.has(normPath)) continue;

    const name = sanitizeWorkspaceName(item.name) ?? defaultWorkspaceName(resolvedPath);
    seenIds.add(rawId);
    seenPaths.add(normPath);
    out.push({ id: rawId, name, path: resolvedPath });
  }

  return out;
}

function sanitizeSettings(
  raw: unknown,
  platform: NodeJS.Platform = process.platform,
): AppSettings {
  if (!isPlainObject(raw)) return {};
  const out: AppSettings = {};
  if (typeof raw.dataFolder === "string" && raw.dataFolder.trim().length > 0) {
    out.dataFolder = raw.dataFolder.trim();
  }
  const workspaces = parseWorkspaces(raw.workspaces, platform);
  if (workspaces !== undefined) {
    out.workspaces = workspaces;
  }
  if (typeof raw.activeWorkspaceId === "string" && raw.activeWorkspaceId.trim().length > 0) {
    const activeId = raw.activeWorkspaceId.trim();
    if (workspaces?.some((w) => w.id === activeId)) {
      out.activeWorkspaceId = activeId;
    }
  }
  const bounds = parseWindowBounds(raw.windowBounds);
  if (bounds) {
    out.windowBounds = bounds;
  }
  if (typeof raw.usePolling === "boolean") {
    out.usePolling = raw.usePolling;
  }
  if (isThemeMode(raw.theme)) {
    out.theme = raw.theme;
  }
  const apiServer = parseApiServerSettings(raw.apiServer);
  if (apiServer) {
    out.apiServer = apiServer;
  }
  return out;
}

/**
 * Ensures legacy `dataFolder` is registered in `workspaces` and keeps `activeWorkspaceId`
 * and `dataFolder` synchronized.
 */
export function normalizeWorkspaceSettings(
  settings: AppSettings,
  platform: NodeJS.Platform = process.platform,
): { settings: AppSettings; changed: boolean } {
  let changed = false;
  const workspaces = [...(settings.workspaces ?? [])];
  let activeWorkspaceId = settings.activeWorkspaceId;
  let dataFolder = settings.dataFolder;

  if (activeWorkspaceId) {
    const active = workspaces.find((w) => w.id === activeWorkspaceId);
    if (!active) {
      activeWorkspaceId = undefined;
      changed = true;
    } else if (dataFolder !== active.path) {
      dataFolder = active.path;
      changed = true;
    }
  }

  if (dataFolder && !activeWorkspaceId) {
    const resolvedFolder = resolve(dataFolder);
    const normFolder = normalizeWorkspacePath(resolvedFolder, platform);
    const existing = workspaces.find(
      (w) => normalizeWorkspacePath(w.path, platform) === normFolder,
    );
    if (existing) {
      activeWorkspaceId = existing.id;
      dataFolder = existing.path;
      changed = true;
    } else {
      const id = generateWorkspaceId(new Set(workspaces.map((w) => w.id)));
      workspaces.push({
        id,
        name: defaultWorkspaceName(resolvedFolder),
        path: resolvedFolder,
      });
      activeWorkspaceId = id;
      dataFolder = resolvedFolder;
      changed = true;
    }
  }

  if (!changed) {
    return { settings, changed: false };
  }

  const next: AppSettings = { ...settings };
  if (workspaces.length > 0 || settings.workspaces !== undefined) {
    next.workspaces = workspaces;
  } else {
    delete next.workspaces;
  }
  if (activeWorkspaceId) {
    next.activeWorkspaceId = activeWorkspaceId;
  } else {
    delete next.activeWorkspaceId;
  }
  if (dataFolder) {
    next.dataFolder = dataFolder;
  } else {
    delete next.dataFolder;
  }

  return { settings: next, changed: true };
}

/**
 * Adds a workspace by path (deduplicating via normalized path) and optionally activates it.
 */
export function upsertWorkspace(
  settings: AppSettings,
  folderPath: string,
  opts?: { name?: string; activate?: boolean; platform?: NodeJS.Platform },
): { settings: AppSettings; workspace: WorkspaceRecord; created: boolean } {
  const platform = opts?.platform ?? process.platform;
  const resolvedPath = resolve(folderPath);
  const normPath = normalizeWorkspacePath(resolvedPath, platform);
  const existingList = [...(settings.workspaces ?? [])];

  let workspace = existingList.find(
    (w) => normalizeWorkspacePath(w.path, platform) === normPath,
  );
  let created = false;

  if (!workspace) {
    const id = generateWorkspaceId(new Set(existingList.map((w) => w.id)));
    const name = sanitizeWorkspaceName(opts?.name) ?? defaultWorkspaceName(resolvedPath);
    workspace = { id, name, path: resolvedPath };
    existingList.push(workspace);
    created = true;
  } else if (opts?.name) {
    const nextName = sanitizeWorkspaceName(opts.name);
    if (nextName && nextName !== workspace.name) {
      workspace = { ...workspace, name: nextName };
      const idx = existingList.findIndex((w) => w.id === workspace!.id);
      if (idx >= 0) {
        existingList[idx] = workspace;
      }
    }
  }

  const activate = opts?.activate !== false;
  const next: AppSettings = {
    ...settings,
    workspaces: existingList,
    ...(activate
      ? {
          activeWorkspaceId: workspace.id,
          dataFolder: workspace.path,
        }
      : {}),
  };

  return { settings: next, workspace, created };
}

/** Renames an existing workspace record, validating single-line trimmed length 1..80. */
export function renameWorkspace(
  settings: AppSettings,
  id: string,
  name: string,
): { settings: AppSettings; workspace: WorkspaceRecord } {
  if (typeof name !== "string" || /[\r\n]/.test(name)) {
    throw new InTheLoopError(
      "invalid",
      "workspace name must be a single line of at most 80 characters",
    );
  }
  const trimmed = name.trim();
  if (trimmed.length === 0 || [...trimmed].length > MAX_WORKSPACE_NAME) {
    throw new InTheLoopError(
      "invalid",
      "workspace name must be a single line of at most 80 characters",
    );
  }

  const list = [...(settings.workspaces ?? [])];
  const idx = list.findIndex((w) => w.id === id);
  if (idx < 0) {
    throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
  }

  const updated: WorkspaceRecord = { ...list[idx], name: trimmed };
  list[idx] = updated;

  return {
    settings: {
      ...settings,
      workspaces: list,
    },
    workspace: updated,
  };
}

/** Removes a workspace record by id; clears activeWorkspaceId and dataFolder if it was active. */
export function removeWorkspace(
  settings: AppSettings,
  id: string,
): { settings: AppSettings; removed: WorkspaceRecord; wasActive: boolean } {
  const list = [...(settings.workspaces ?? [])];
  const idx = list.findIndex((w) => w.id === id);
  if (idx < 0) {
    throw new InTheLoopError("not_found", `Workspace not found: ${id}`);
  }

  const [removed] = list.splice(idx, 1);
  const wasActive = settings.activeWorkspaceId === id;
  const next: AppSettings = {
    ...settings,
    workspaces: list,
  };

  if (wasActive) {
    delete next.activeWorkspaceId;
    delete next.dataFolder;
  }

  return { settings: next, removed, wasActive };
}

/** Reads `settings.json` from the Electron `userData` directory. */
export function readSettings(userDataDir: string): AppSettings {
  const filePath = join(userDataDir, SETTINGS_FILE);
  if (!existsSync(filePath)) return {};
  try {
    const text = readFileSync(filePath, "utf8").replace(/^\ufeff/, "");
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return {};
  }
}

/** Atomically writes `settings.json` to the Electron `userData` directory using LF endings. */
export function writeSettings(userDataDir: string, settings: AppSettings): void {
  const clean = sanitizeSettings(settings);
  mkdirSync(userDataDir, { recursive: true });
  const filePath = join(userDataDir, SETTINGS_FILE);
  writeFileAtomic.sync(filePath, JSON.stringify(clean, null, 2) + "\n", { encoding: "utf8" });
}

/**
 * Resolves the initial data folder without mutating `settings`.
 * Precedence: `--data PATH` / `--data=PATH`, then `INTHELOOP_DATA`,
 * then active workspace path (matching `activeWorkspaceId`), then `settings.dataFolder`.
 */
export function resolveInitialDataFolder(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  settings: AppSettings,
): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--data" && i + 1 < argv.length) {
      const candidate = argv[i + 1].trim();
      if (candidate.length > 0) {
        return resolve(candidate);
      }
    } else if (arg.startsWith("--data=")) {
      const candidate = arg.slice("--data=".length).trim();
      if (candidate.length > 0) {
        return resolve(candidate);
      }
    }
  }

  const envPath = env.INTHELOOP_DATA?.trim();
  if (envPath && envPath.length > 0) {
    return resolve(envPath);
  }

  if (settings.activeWorkspaceId && settings.workspaces) {
    const active = settings.workspaces.find((w) => w.id === settings.activeWorkspaceId);
    if (active && active.path.trim().length > 0) {
      return resolve(active.path);
    }
  }

  const savedPath = settings.dataFolder?.trim();
  if (savedPath && savedPath.length > 0) {
    return resolve(savedPath);
  }

  return undefined;
}
