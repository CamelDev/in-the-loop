import { execFile } from "node:child_process";
import * as electron from "electron";
import type { Notification as ElectronNotification } from "electron";
import type { BlockType, FocusPhase, Schedule, TestNotificationResult } from "@intheloop/core";

export type NoticeKind = "block" | "focus" | "break" | "shutdown" | "test" | "api";

export interface NoticePayload {
  message: string;
  playSound: boolean;
  kind: NoticeKind;
  fallback?: boolean;
}

export interface NotificationLike {
  on(event: "click", listener: () => void): unknown;
  show(): void;
}

export interface CreateNotificationOptions {
  title: string;
  body: string;
  icon?: string;
  silent: boolean;
}

export interface RegisterWindowsAumidOptions {
  appId: string;
  displayName: string;
  iconPath?: string;
  platform?: NodeJS.Platform;
  runReg?: (args: string[]) => void;
}

/**
 * Registers per-user Windows AppUserModelId metadata (DisplayName and IconUri) under
 * HKCU\Software\Classes\AppUserModelId\<appId> so Windows toast notifications show the
 * friendly app name and icon even in unpackaged dev or portable runs.
 */
export function registerWindowsAppUserModelId(options: RegisterWindowsAumidOptions): void {
  if ((options.platform ?? process.platform) !== "win32") return;
  const keyPath = `HKCU\\Software\\Classes\\AppUserModelId\\${options.appId}`;
  const runReg =
    options.runReg ??
    ((args: string[]) => {
      try {
        execFile("reg.exe", args, { windowsHide: true }, () => {
          // Best-effort registration; ignore registry errors.
        });
      } catch {
        // Ignore if reg.exe cannot be spawned.
      }
    });

  runReg(["add", keyPath, "/v", "DisplayName", "/t", "REG_SZ", "/d", options.displayName, "/f"]);
  if (options.iconPath) {
    runReg(["add", keyPath, "/v", "IconUri", "/t", "REG_SZ", "/d", options.iconPath, "/f"]);
  }
}

export interface AppNotifierOptions {
  iconPath?: string;
  isSupported?: () => boolean;
  createNotification?: (opts: CreateNotificationOptions) => NotificationLike;
  getSchedule: () => Schedule;
  onNotice: (notice: NoticePayload) => void;
  onFocusWindow: () => void;
  onShutdownClick?: () => void;
}

/**
 * Dispatches privacy-safe desktop notifications for schedule blocks, focus phases,
 * shutdown prompts, and test checks, falling back to in-app notices if OS toasts fail.
 */
export class AppNotifier {
  private readonly iconPath?: string;
  private readonly isSupported: () => boolean;
  private readonly createNotification: (opts: CreateNotificationOptions) => NotificationLike;
  private readonly getSchedule: () => Schedule;
  private readonly onNotice: (notice: NoticePayload) => void;
  private readonly onFocusWindow: () => void;
  private readonly onShutdownClick?: () => void;

  constructor(options: AppNotifierOptions) {
    const getElectronNotification = (): typeof ElectronNotification | undefined =>
      (electron as unknown as { Notification?: typeof ElectronNotification }).Notification;

    this.iconPath = options.iconPath;
    this.isSupported =
      options.isSupported ?? (() => Boolean(getElectronNotification()?.isSupported()));
    this.createNotification =
      options.createNotification ??
      ((opts) => {
        const NotificationCtor = getElectronNotification();
        if (!NotificationCtor) {
          throw new Error("Electron Notification API is unavailable");
        }
        return new NotificationCtor(opts);
      });
    this.getSchedule = options.getSchedule;
    this.onNotice = options.onNotice;
    this.onFocusWindow = options.onFocusWindow;
    this.onShutdownClick = options.onShutdownClick;
  }

  /** Notifies that a schedule block has started without including task titles or notes. */
  notifyBlockStart(block: { name: string; end: string; type?: BlockType }): TestNotificationResult {
    return this.dispatch(
      "block",
      block.name,
      `Until ${block.end}`,
      `${block.name} until ${block.end}`,
      false,
    );
  }

  /** Notifies that a focus session ended and indicates the break phase started, if any. */
  notifyFocusEnded(phaseStarted?: FocusPhase | null): TestNotificationResult {
    const body =
      phaseStarted === "long_break"
        ? "Time for a long break"
        : phaseStarted === "short_break"
          ? "Time for a short break"
          : "Nice work — ready when you are";
    const noticeMessage =
      phaseStarted === "long_break"
        ? "Focus session complete — time for a long break"
        : phaseStarted === "short_break"
          ? "Focus session complete — time for a short break"
          : "Focus session complete";
    return this.dispatch("focus", "Focus session complete", body, noticeMessage, false);
  }

  /** Notifies that a short or long break ended. */
  notifyBreakEnded(): TestNotificationResult {
    return this.dispatch(
      "break",
      "Break ended",
      "Ready for the next focus session",
      "Break ended — ready for the next focus session",
      false,
    );
  }

  /** Notifies that the shutdown ritual is due. */
  notifyShutdown(): TestNotificationResult {
    return this.dispatch(
      "shutdown",
      "Shutdown ritual",
      "Time to wrap up your workday",
      "Time for your shutdown ritual",
      false,
    );
  }

  /** Tests notification delivery regardless of `notifications.enabled`. */
  sendTestNotification(): TestNotificationResult {
    return this.dispatch(
      "test",
      "Test notification",
      "InTheLoop notifications are working",
      "InTheLoop notifications are working",
      true,
    );
  }

  /** Notifies that one or more tasks were created via the local REST API or MCP (never includes titles or names). */
  notifyTaskAddedViaApi(count: number, source: "rest" | "mcp"): TestNotificationResult {
    const channel = source === "mcp" ? "MCP" : "API";
    const title = count === 1 ? "New task added" : `${count} new tasks added`;
    const body = `Added via ${channel}`;
    const noticeMessage =
      count === 1
        ? `New task added via ${channel}`
        : `${count} new tasks added via ${channel}`;
    return this.dispatch("api", title, body, noticeMessage, false);
  }

  private dispatch(
    kind: NoticeKind,
    title: string,
    body: string,
    noticeMessage: string,
    ignoreEnabled: boolean,
  ): TestNotificationResult {
    const schedule = this.getSchedule();
    if (!ignoreEnabled && !schedule.notifications.enabled) {
      return { sent: false };
    }

    const playSound = schedule.notifications.sound;
    let supported: boolean;
    try {
      supported = this.isSupported();
    } catch {
      supported = false;
    }

    if (!supported) {
      this.onNotice({ message: noticeMessage, playSound, kind, fallback: true });
      return { sent: false, fallback: noticeMessage };
    }

    try {
      // Keep OS notifications silent so InTheLoop controls the chime once in the renderer.
      const notification = this.createNotification({
        title,
        body,
        ...(this.iconPath ? { icon: this.iconPath } : {}),
        silent: true,
      });
      notification.on("click", () => {
        this.onFocusWindow();
        if (kind === "shutdown") {
          this.onShutdownClick?.();
        }
      });
      notification.show();
      if (playSound) {
        this.onNotice({ message: noticeMessage, playSound: true, kind });
      }
      return { sent: true };
    } catch {
      this.onNotice({ message: noticeMessage, playSound, kind, fallback: true });
      return { sent: false, fallback: noticeMessage };
    }
  }
}
