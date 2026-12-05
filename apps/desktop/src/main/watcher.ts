import { isAbsolute, relative, resolve } from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import type { CoreChangedEvent, CoreProblemsEvent, DataStore } from "@intheloop/core";

export interface DataWatcherOptions {
  store: DataStore;
  usePolling?: boolean;
  onChanged: (event: CoreChangedEvent) => void;
  onProblems: (event: CoreProblemsEvent) => void;
  onError?: (err: unknown) => void;
}

/** Returns true for `.git`, `.intheloop`, `*.tmp`, or any dotfile/dotdir segment. */
export function isIgnoredRelPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized === "" || normalized === ".") return false;
  const parts = normalized.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") return true;
    if (part === ".git" || part === ".intheloop" || part.startsWith(".")) return true;
  }
  return parts[parts.length - 1].endsWith(".tmp");
}

function toPosixRelPath(root: string, targetPath: string): string | null {
  const rel = relative(root, resolve(targetPath)).replace(/\\/g, "/");
  if (rel === "" || rel === ".") return "";
  if (rel.startsWith("../") || rel === ".." || isAbsolute(rel)) return null;
  return rel;
}

/**
 * Watches an open `DataStore` root directory for external file edits and reloads
 * only the affected relative path through the store.
 */
export class DataWatcher {
  private readonly root: string;
  private readonly store: DataStore;
  private readonly onChanged: (event: CoreChangedEvent) => void;
  private readonly onProblems: (event: CoreProblemsEvent) => void;
  private readonly onError?: (err: unknown) => void;
  private readonly watcher: FSWatcher;
  private readonly readyPromise: Promise<void>;
  private resolveReady?: () => void;
  private closed = false;

  constructor(options: DataWatcherOptions) {
    this.root = resolve(options.store.getRoot());
    this.store = options.store;
    this.onChanged = options.onChanged;
    this.onProblems = options.onProblems;
    this.onError = options.onError;

    this.watcher = chokidar.watch(this.root, {
      ignoreInitial: true,
      usePolling: Boolean(options.usePolling),
      awaitWriteFinish: {
        stabilityThreshold: 100,
        pollInterval: 25,
      },
      ignored: (filePath: string) => {
        const rel = toPosixRelPath(this.root, filePath);
        if (rel === null) return false;
        if (rel === "") return false;
        return isIgnoredRelPath(rel);
      },
    });

    this.readyPromise = new Promise<void>((resolveReady) => {
      this.resolveReady = resolveReady;
      this.watcher.once("ready", () => {
        resolveReady();
      });
    });

    const onFileEvent = (filePath: string) => {
      void this.handleFileEvent(filePath);
    };

    this.watcher.on("add", onFileEvent);
    this.watcher.on("change", onFileEvent);
    this.watcher.on("unlink", onFileEvent);
    this.watcher.on("error", (err) => {
      if (!this.closed) {
        this.onError?.(err);
      }
    });
  }

  private async handleFileEvent(filePath: string): Promise<void> {
    if (this.closed) return;
    const relPath = toPosixRelPath(this.root, filePath);
    if (!relPath || isIgnoredRelPath(relPath)) return;

    try {
      const info = await this.store.reloadPath(relPath);
      if (this.closed) return;
      this.onChanged(info);
      this.onProblems({
        problems: this.store.getProblems(),
        blockedIntents: this.store.getBlockedIntents(),
      });
    } catch (err) {
      if (!this.closed) {
        this.onError?.(err);
      }
    }
  }

  /** Resolves when chokidar has completed its initial scan and is ready. */
  ready(): Promise<void> {
    return this.readyPromise;
  }

  /** Stops watching the data folder and prevents further event emission. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.resolveReady?.();
    await this.watcher.close();
  }
}
