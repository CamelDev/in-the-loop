import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { validateScheduleBlocks } from "@intheloop/core/ipc-contract";
import type { FolderInspection } from "@intheloop/core/ipc-contract";
import { ConflictBanner } from "../components/ConflictBanner";
import { FolderInspectionCard } from "../components/FolderInspectionCard";
import {
  queryKeys,
  useApiServer,
  useApiServerSkill,
  useMeta,
  useSettings,
  useWorkspaces,
} from "../api/queries";
import type {
  ApiServerAccessMode,
  BlockType,
  Config,
  FocusTimerConfig,
  NotificationsConfig,
  Schedule,
  TestNotificationResult,
  TimeBlock,
  UpdateConfigPatch,
  Weekday,
  WithEtag,
} from "../api/types";
import { formatErrorMessage, getErrorCode, pluralize } from "../utils/date";
import { extractConflictPayload } from "../utils/ui";

type SettingsTab = "day" | "focus" | "notifications" | "data" | "ai";

const TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: "day", label: "Day template" },
  { id: "focus", label: "Focus timer" },
  { id: "notifications", label: "Notifications" },
  { id: "data", label: "Data folder" },
  { id: "ai", label: "AI & API" },
] as const;

const BLOCK_TYPE_OPTIONS: readonly { value: BlockType; label: string; pillClass: string }[] = [
  { value: "deep_work", label: "Deep work", pillClass: "b-deep" },
  { value: "communication", label: "Communication", pillClass: "b-comm" },
  { value: "break", label: "Break", pillClass: "b-break" },
  { value: "shutdown", label: "Shutdown ritual", pillClass: "b-shut" },
  { value: "custom", label: "Custom", pillClass: "b-custom" },
] as const;

const BLOCK_PILL_MAP: Record<BlockType, string> = {
  deep_work: "b-deep",
  communication: "b-comm",
  break: "b-break",
  shutdown: "b-shut",
  custom: "b-custom",
};

const WEEKDAY_ITEMS: readonly { code: Weekday; short: string; full: string }[] = [
  { code: "mon", short: "M", full: "Monday" },
  { code: "tue", short: "T", full: "Tuesday" },
  { code: "wed", short: "W", full: "Wednesday" },
  { code: "thu", short: "T", full: "Thursday" },
  { code: "fri", short: "F", full: "Friday" },
  { code: "sat", short: "S", full: "Saturday" },
  { code: "sun", short: "S", full: "Sunday" },
] as const;

const WEEKDAY_ORDER: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const OVERVIEW_START_MIN = 8 * 60;
const OVERVIEW_END_MIN = 18 * 60;
const OVERVIEW_SPAN_MIN = OVERVIEW_END_MIN - OVERVIEW_START_MIN;
const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface ScheduleConflictState {
  schedule: Schedule;
  current?: WithEtag<Schedule>;
  message: string;
}

interface ConfigConflictState {
  patch: UpdateConfigPatch;
  current?: WithEtag<Config>;
  message: string;
}

interface ValidateResult {
  filesChecked: number;
  errors: number;
  warnings: number;
  problems: { path: string; rule: string; message: string; severity: "error" | "warning" }[];
}

function normalizeTab(raw?: string): SettingsTab {
  if (raw === "focus" || raw === "notifications" || raw === "data" || raw === "day" || raw === "ai") {
    return raw;
  }
  return "day";
}

function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function formatMinutes(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function parseBoundedInt(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function getSupportedTimezones(): string[] {
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    return intl.supportedValuesOf ? intl.supportedValuesOf("timeZone") : [];
  } catch {
    return [];
  }
}

/** Settings screen with Day template, Focus timer, Notifications, and Data folder tabs. */
export function SettingsScreen() {
  const { tab: rawTab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeTab = normalizeTab(rawTab);

  const metaQuery = useMeta();
  const settingsQuery = useSettings();
  const workspacesQuery = useWorkspaces();
  const apiServerQuery = useApiServer({ enabled: activeTab === "ai" });
  const [inlineTokenInDocs, setInlineTokenInDocs] = useState(false);
  const apiSkillQuery = useApiServerSkill(inlineTokenInDocs, { enabled: activeTab === "ai" });
  const [apiPortText, setApiPortText] = useState("47831");
  const [showApiToken, setShowApiToken] = useState(false);
  const [confirmRegenToken, setConfirmRegenToken] = useState(false);
  const [apiCopyStatus, setApiCopyStatus] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);
  const savedWorkspaces = workspacesQuery.data?.workspaces ?? [];

  // Schedule state (shared across Day template, Focus timer, Notifications tabs)
  const [scheduleEtag, setScheduleEtag] = useState("");
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  const [workdays, setWorkdays] = useState<Weekday[]>(["mon", "tue", "wed", "thu", "fri"]);
  const [focusMinutesText, setFocusMinutesText] = useState("25");
  const [shortBreakText, setShortBreakText] = useState("5");
  const [longBreakText, setLongBreakText] = useState("15");
  const [longBreakAfterText, setLongBreakAfterText] = useState("4");
  const [notifications, setNotifications] = useState<NotificationsConfig>({
    enabled: true,
    sound: true,
    openShutdownRitual: true,
  });
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [scheduleStatus, setScheduleStatus] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleConflict, setScheduleConflict] = useState<ScheduleConflictState | null>(null);

  // Test notification result
  const [testResult, setTestResult] = useState<TestNotificationResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  // Data folder / config.json state
  const [timezone, setTimezone] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [configEtag, setConfigEtag] = useState("");
  const [configDirty, setConfigDirty] = useState(false);
  const [configStatus, setConfigStatus] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configConflict, setConfigConflict] = useState<ConfigConflictState | null>(null);
  const [validateResult, setValidateResult] = useState<ValidateResult | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderInspection, setFolderInspection] = useState<FolderInspection | null>(null);

  // Workspaces management state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const timezones = useMemo(() => getSupportedTimezones(), []);

  const applyScheduleFromServer = (data: Schedule, etag: string) => {
    setBlocks(structuredClone(data.blocks));
    setWorkdays([...data.workdays]);
    setFocusMinutesText(String(data.focusTimer.focusMinutes));
    setShortBreakText(String(data.focusTimer.shortBreakMinutes));
    setLongBreakText(String(data.focusTimer.longBreakMinutes));
    setLongBreakAfterText(String(data.focusTimer.longBreakAfter));
    setNotifications({ ...data.notifications });
    setScheduleEtag(etag);
    setScheduleDirty(false);
  };

  useEffect(() => {
    if (!settingsQuery.data || scheduleDirty) return;
    applyScheduleFromServer(settingsQuery.data.schedule.data, settingsQuery.data.schedule.etag);
  }, [settingsQuery.data, scheduleDirty]);

  useEffect(() => {
    if (!meta?.config || configDirty) return;
    setTimezone(meta.config.timezone);
    setDisplayName(meta.config.displayName ?? "");
    setConfigEtag(meta.configEtag ?? "");
  }, [meta?.config, meta?.configEtag, configDirty]);

  const blockErrors = useMemo(() => validateScheduleBlocks(blocks), [blocks]);
  const errorsByBlockIndex = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const err of blockErrors) {
      const existing = map.get(err.index) ?? [];
      existing.push(err.message);
      map.set(err.index, existing);
    }
    return map;
  }, [blockErrors]);

  const parsedFocusMinutes = parseBoundedInt(focusMinutesText, 1, 180);
  const parsedShortBreak = parseBoundedInt(shortBreakText, 1, 60);
  const parsedLongBreak = parseBoundedInt(longBreakText, 1, 120);
  const parsedLongBreakAfter = parseBoundedInt(longBreakAfterText, 1, 12);

  const focusValidationErrors = useMemo(() => {
    const errs: string[] = [];
    if (parsedFocusMinutes === null) errs.push("Focus must be a whole number from 1 to 180 minutes.");
    if (parsedShortBreak === null) errs.push("Short break must be a whole number from 1 to 60 minutes.");
    if (parsedLongBreak === null) errs.push("Long break must be a whole number from 1 to 120 minutes.");
    if (parsedLongBreakAfter === null) {
      errs.push("Long break after must be a whole number from 1 to 12 sessions.");
    }
    return errs;
  }, [parsedFocusMinutes, parsedShortBreak, parsedLongBreak, parsedLongBreakAfter]);

  const buildSchedulePayload = (): Schedule | null => {
    if (
      parsedFocusMinutes === null ||
      parsedShortBreak === null ||
      parsedLongBreak === null ||
      parsedLongBreakAfter === null
    ) {
      return null;
    }
    const focusTimer: FocusTimerConfig = {
      focusMinutes: parsedFocusMinutes,
      shortBreakMinutes: parsedShortBreak,
      longBreakMinutes: parsedLongBreak,
      longBreakAfter: parsedLongBreakAfter,
    };
    return {
      blocks: structuredClone(blocks),
      workdays: WEEKDAY_ORDER.filter((d) => workdays.includes(d)),
      focusTimer,
      notifications: { ...notifications },
    };
  };

  const saveScheduleMutation = useMutation({
    mutationFn: ({ schedule, etag }: { schedule: Schedule; etag?: string }) =>
      window.intheloop.settings.save(schedule, etag || undefined),
    onSuccess: (saved) => {
      setScheduleError(null);
      setScheduleConflict(null);
      setScheduleStatus("Saved to schedule.json");
      applyScheduleFromServer(saved.data, saved.etag);
      queryClient.setQueryData(queryKeys.settingsRoot, {
        schedule: saved,
        isDefault: false,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clock });
      void queryClient.invalidateQueries({ queryKey: queryKeys.focusState });
    },
    onError: (err, variables) => {
      if (getErrorCode(err) === "conflict") {
        setScheduleConflict({
          schedule: variables.schedule,
          current: extractConflictPayload<Schedule>(err),
          message: formatErrorMessage(err),
        });
        setScheduleStatus(null);
        return;
      }
      setScheduleError(formatErrorMessage(err));
      setScheduleStatus(null);
    },
  });

  const testNotificationMutation = useMutation({
    mutationFn: () => window.intheloop.settings.testNotification(),
    onSuccess: (res) => {
      setTestError(null);
      setTestResult(res);
    },
    onError: (err) => {
      setTestResult(null);
      setTestError(formatErrorMessage(err));
    },
  });

  const saveConfigMutation = useMutation({
    mutationFn: ({ patch, etag }: { patch: UpdateConfigPatch; etag: string }) =>
      window.intheloop.meta.updateConfig(patch, etag),
    onSuccess: (saved) => {
      setConfigError(null);
      setConfigConflict(null);
      setConfigStatus("Saved to config.json");
      setTimezone(saved.data.timezone);
      setDisplayName(saved.data.displayName ?? "");
      setConfigEtag(saved.etag);
      setConfigDirty(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clock });
    },
    onError: (err, variables) => {
      if (getErrorCode(err) === "conflict") {
        setConfigConflict({
          patch: variables.patch,
          current: extractConflictPayload<Config>(err),
          message: formatErrorMessage(err),
        });
        setConfigStatus(null);
        return;
      }
      setConfigError(formatErrorMessage(err));
      setConfigStatus(null);
    },
  });

  const chooseFolderMutation = useMutation({
    mutationFn: () => window.intheloop.meta.chooseDataFolder(),
    onSuccess: (res) => {
      setFolderError(null);
      setFolderInspection(res.inspection ?? null);
      if (res.changed) {
        setConfigDirty(false);
        setScheduleDirty(false);
        setValidateResult(null);
        void queryClient.invalidateQueries();
      }
    },
    onError: (err) => setFolderError(formatErrorMessage(err)),
  });

  const switchWorkspaceMutation = useMutation({
    mutationFn: (id: string) => window.intheloop.workspaces.switch(id),
    onSuccess: (state) => {
      setWorkspaceError(null);
      setFolderInspection(null);
      setConfirmRemoveId(null);
      setRenamingId(null);
      setConfigDirty(false);
      setScheduleDirty(false);
      setValidateResult(null);
      queryClient.setQueryData(queryKeys.workspaces, state);
      void queryClient.invalidateQueries();
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const addWorkspaceMutation = useMutation({
    mutationFn: () => window.intheloop.workspaces.addExisting(),
    onSuccess: (res) => {
      setWorkspaceError(null);
      setFolderInspection(res.inspection ?? null);
      queryClient.setQueryData(queryKeys.workspaces, res.state);
      if (res.changed) {
        setConfigDirty(false);
        setScheduleDirty(false);
        setValidateResult(null);
        void queryClient.invalidateQueries();
      }
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const createWorkspaceMutation = useMutation({
    mutationFn: () => window.intheloop.workspaces.create(),
    onSuccess: (res) => {
      setWorkspaceError(null);
      setFolderInspection(null);
      queryClient.setQueryData(queryKeys.workspaces, res.state);
      if (res.changed) {
        setConfigDirty(false);
        setScheduleDirty(false);
        setValidateResult(null);
        void queryClient.invalidateQueries();
      }
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const renameWorkspaceMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      window.intheloop.workspaces.rename(id, name),
    onSuccess: (state) => {
      setWorkspaceError(null);
      setRenamingId(null);
      setRenameText("");
      queryClient.setQueryData(queryKeys.workspaces, state);
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const removeWorkspaceMutation = useMutation({
    mutationFn: (id: string) => window.intheloop.workspaces.remove(id),
    onSuccess: (state) => {
      setWorkspaceError(null);
      setConfirmRemoveId(null);
      setRenamingId(null);
      setConfigDirty(false);
      setScheduleDirty(false);
      setValidateResult(null);
      queryClient.setQueryData(queryKeys.workspaces, state);
      void queryClient.invalidateQueries();
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const revealWorkspaceMutation = useMutation({
    mutationFn: (id: string) => window.intheloop.workspaces.reveal(id),
    onSuccess: () => setWorkspaceError(null),
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const repairFolderMutation = useMutation({
    mutationFn: () => window.intheloop.meta.repairDataFolder(),
    onSuccess: (res) => {
      setWorkspaceError(null);
      setFolderError(null);
      if (res.changed) {
        setFolderInspection(null);
        setConfigDirty(false);
        setScheduleDirty(false);
        setValidateResult(null);
        void queryClient.invalidateQueries();
      }
    },
    onError: (err) => setWorkspaceError(formatErrorMessage(err)),
  });

  const revealMutation = useMutation({
    mutationFn: () => window.intheloop.meta.reveal(),
    onSuccess: () => setFolderError(null),
    onError: (err) => setFolderError(formatErrorMessage(err)),
  });

  const validateMutation = useMutation({
    mutationFn: () => window.intheloop.meta.validate(),
    onSuccess: (res) => {
      setFolderError(null);
      setValidateResult(res);
    },
    onError: (err) => setFolderError(formatErrorMessage(err)),
  });

  useEffect(() => {
    if (apiServerQuery.data?.port) {
      setApiPortText(String(apiServerQuery.data.port));
    }
  }, [apiServerQuery.data?.port]);

  const updateApiServerMutation = useMutation({
    mutationFn: (patch: { enabled?: boolean; mode?: ApiServerAccessMode; port?: number }) => {
      if (!window.intheloop.apiServer) {
        throw new Error("Local API settings are unavailable");
      }
      return window.intheloop.apiServer.update(patch);
    },
    onSuccess: (info) => {
      setApiError(null);
      queryClient.setQueryData(queryKeys.apiServer, info);
      void queryClient.invalidateQueries({ queryKey: ["apiServer", "skill"] });
    },
    onError: (err) => setApiError(formatErrorMessage(err)),
  });

  const regenerateApiTokenMutation = useMutation({
    mutationFn: () => {
      if (!window.intheloop.apiServer) {
        throw new Error("Local API settings are unavailable");
      }
      return window.intheloop.apiServer.regenerateToken();
    },
    onSuccess: (info) => {
      setApiError(null);
      setConfirmRegenToken(false);
      queryClient.setQueryData(queryKeys.apiServer, info);
      void queryClient.invalidateQueries({ queryKey: ["apiServer", "skill"] });
    },
    onError: (err) => setApiError(formatErrorMessage(err)),
  });

  const apiInfo = apiServerQuery.data;
  const apiPort = apiInfo?.port ?? 47831;
  const mcpConfigSnippet = useMemo(() => {
    const authValue =
      inlineTokenInDocs && apiInfo?.token
        ? `Bearer ${apiInfo.token}`
        : "Bearer ${INTHELOOP_API_TOKEN}";
    return JSON.stringify(
      {
        mcpServers: {
          intheloop: {
            url: `http://127.0.0.1:${apiPort}/mcp`,
            headers: {
              Authorization: authValue,
            },
          },
        },
      },
      null,
      2,
    );
  }, [apiPort, inlineTokenInDocs, apiInfo?.token]);

  const handleCopyApiText = async (label: string, text: string) => {
    try {
      await window.intheloop.meta.copyText(text);
      setApiCopyStatus(`${label} copied`);
      window.setTimeout(() => setApiCopyStatus(null), 2500);
    } catch (err) {
      setApiError(formatErrorMessage(err));
    }
  };

  const handleDownloadSkill = () => {
    const content = apiSkillQuery.data ?? "";
    if (!content) return;
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "SKILL.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveSchedule = () => {
    if (readOnly || saveScheduleMutation.isPending) return;
    if (blockErrors.length > 0 || focusValidationErrors.length > 0) return;
    const payload = buildSchedulePayload();
    if (!payload) return;
    setScheduleStatus(null);
    saveScheduleMutation.mutate({ schedule: payload, etag: scheduleEtag || undefined });
  };

  const handleReloadSchedule = async () => {
    if (scheduleConflict?.current) {
      applyScheduleFromServer(scheduleConflict.current.data, scheduleConflict.current.etag);
      setScheduleConflict(null);
      setScheduleError(null);
      return;
    }
    const fresh = await window.intheloop.settings.get();
    applyScheduleFromServer(fresh.schedule.data, fresh.schedule.etag);
    setScheduleConflict(null);
    setScheduleError(null);
  };

  const handleKeepMineSchedule = () => {
    if (!scheduleConflict || readOnly || saveScheduleMutation.isPending) return;
    saveScheduleMutation.mutate({
      schedule: scheduleConflict.schedule,
      etag: scheduleConflict.current?.etag || undefined,
    });
  };

  const updateBlock = (index: number, patch: Partial<TimeBlock>) => {
    setScheduleDirty(true);
    setScheduleStatus(null);
    setBlocks((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  };

  const removeBlock = (index: number) => {
    setScheduleDirty(true);
    setScheduleStatus(null);
    setBlocks((prev) => prev.filter((_, i) => i !== index));
  };

  const addBlock = () => {
    setScheduleDirty(true);
    setScheduleStatus(null);
    const lastValid = [...blocks]
      .reverse()
      .find((b) => HH_MM_RE.test(b.end));
    const startMin = lastValid ? toMinutes(lastValid.end) : 9 * 60;
    const clampedStart = Math.min(startMin, 22 * 60);
    const clampedEnd = Math.min(clampedStart + 60, 23 * 60 + 59);
    setBlocks((prev) => [
      ...prev,
      {
        name: "Custom block",
        type: "custom",
        start: formatMinutes(clampedStart),
        end: formatMinutes(clampedEnd),
        notify: true,
      },
    ]);
  };

  const toggleWorkday = (code: Weekday) => {
    setScheduleDirty(true);
    setScheduleStatus(null);
    setWorkdays((prev) =>
      prev.includes(code)
        ? prev.filter((d) => d !== code)
        : WEEKDAY_ORDER.filter((d) => d === code || prev.includes(d)),
    );
  };

  const handleConfigSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || saveConfigMutation.isPending) return;
    const tz = timezone.trim();
    const etag = configEtag || meta?.configEtag || "";
    if (!tz || !etag) return;
    const trimmedName = displayName.trim();
    const patch: UpdateConfigPatch = {
      timezone: tz,
      displayName: trimmedName.length > 0 ? trimmedName : undefined,
    };
    setConfigStatus(null);
    saveConfigMutation.mutate({ patch, etag });
  };

  const handleReloadConfig = async () => {
    if (configConflict?.current) {
      setTimezone(configConflict.current.data.timezone);
      setDisplayName(configConflict.current.data.displayName ?? "");
      setConfigEtag(configConflict.current.etag);
      setConfigDirty(false);
      setConfigConflict(null);
      setConfigError(null);
      return;
    }
    const fresh = await window.intheloop.meta.get();
    if (fresh.config) {
      setTimezone(fresh.config.timezone);
      setDisplayName(fresh.config.displayName ?? "");
      setConfigEtag(fresh.configEtag ?? "");
    }
    setConfigDirty(false);
    setConfigConflict(null);
    setConfigError(null);
  };

  const handleKeepMineConfig = () => {
    if (!configConflict || readOnly || saveConfigMutation.isPending) return;
    const etag = configConflict.current?.etag ?? configEtag;
    if (!etag) return;
    saveConfigMutation.mutate({ patch: configConflict.patch, etag });
  };

  const overviewSegments = useMemo(() => {
    return blocks
      .map((b, i) => {
        if (!HH_MM_RE.test(b.start) || !HH_MM_RE.test(b.end)) return null;
        const startMin = toMinutes(b.start);
        const endMin = toMinutes(b.end);
        if (endMin <= startMin) return null;
        const clampedStart = Math.max(OVERVIEW_START_MIN, Math.min(OVERVIEW_END_MIN, startMin));
        const clampedEnd = Math.max(OVERVIEW_START_MIN, Math.min(OVERVIEW_END_MIN, endMin));
        const widthPct = ((clampedEnd - clampedStart) / OVERVIEW_SPAN_MIN) * 100;
        if (widthPct <= 0) return null;
        const leftPct = ((clampedStart - OVERVIEW_START_MIN) / OVERVIEW_SPAN_MIN) * 100;
        return {
          key: `${i}-${b.start}-${b.end}`,
          leftPct,
          widthPct,
          type: b.type,
          title: `${b.name} (${b.start}–${b.end})`,
        };
      })
      .filter((seg): seg is NonNullable<typeof seg> => seg !== null);
  }, [blocks]);

  const canSaveSchedule =
    !readOnly &&
    !saveScheduleMutation.isPending &&
    blockErrors.length === 0 &&
    focusValidationErrors.length === 0;

  return (
    <main className={activeTab === "day" ? undefined : "single-col"}>
      <section className="mainc">
        <header>
          <h1>Settings</h1>
          <p className="sub">
            {activeTab === "data" ? (
              <>
                Saved in <span className="mono">config.json</span> in your data folder
              </>
            ) : (
              <>
                Saved in <span className="mono">schedule.json</span> in your data folder
              </>
            )}
          </p>
        </header>

        <div className="seg" role="tablist" aria-label="Settings sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={activeTab === t.id ? "seg-btn on" : "seg-btn"}
              onClick={() => {
                setScheduleStatus(null);
                setConfigStatus(null);
                navigate(`/settings/${t.id}`);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab !== "data" && scheduleConflict && (
          <ConflictBanner
            message={scheduleConflict.message}
            busy={saveScheduleMutation.isPending}
            onReload={() => void handleReloadSchedule()}
            onKeepMine={handleKeepMineSchedule}
          />
        )}

        {activeTab !== "data" && scheduleError && (
          <div className="err" role="alert">
            {scheduleError}
          </div>
        )}

        {activeTab !== "data" && scheduleStatus && (
          <div className="settings-status" role="status">
            {scheduleStatus}
          </div>
        )}

        {activeTab === "day" && (
          <div className="card">
            <div className="card-head">
              <h2>Time blocks</h2>
              <span className="muted small">Applied on workdays</span>
            </div>

            <div className="day-overview" aria-label="Day overview 08:00 to 18:00">
              {overviewSegments.map((seg) => (
                <div
                  key={seg.key}
                  className={`day-overview-seg ${seg.type === "shutdown" ? "day-overview-shut" : BLOCK_PILL_MAP[seg.type]}`}
                  style={{ left: `${seg.leftPct}%`, width: `${seg.widthPct}%` }}
                  title={seg.title}
                />
              ))}
            </div>
            <div className="day-overview-ticks muted small">
              <span>08:00</span>
              <span>10:00</span>
              <span>12:00</span>
              <span>14:00</span>
              <span>16:00</span>
              <span>18:00</span>
            </div>

            <div className="block-list">
              {blocks.map((block, index) => {
                const rowErrors = errorsByBlockIndex.get(index) ?? [];
                const hasError = rowErrors.length > 0;
                return (
                  <div key={index} className="block-row-wrap">
                    <div className="block-row">
                      <input
                        type="text"
                        className={`input mono block-time-input${hasError ? " input-error" : ""}`}
                        aria-label={`Block ${index + 1} start time`}
                        value={block.start}
                        disabled={readOnly}
                        onChange={(e) => updateBlock(index, { start: e.target.value })}
                      />
                      <span className="muted" aria-hidden="true">
                        –
                      </span>
                      <input
                        type="text"
                        className={`input mono block-time-input${hasError ? " input-error" : ""}`}
                        aria-label={`Block ${index + 1} end time`}
                        value={block.end}
                        disabled={readOnly}
                        onChange={(e) => updateBlock(index, { end: e.target.value })}
                      />
                      <input
                        type="text"
                        className={`input block-name-input${hasError ? " input-error" : ""}`}
                        aria-label={`Block ${index + 1} name`}
                        value={block.name}
                        disabled={readOnly}
                        onChange={(e) => updateBlock(index, { name: e.target.value })}
                      />
                      <select
                        className={`input block-type-select ${BLOCK_PILL_MAP[block.type]}`}
                        aria-label={`Block ${index + 1} type`}
                        value={block.type}
                        disabled={readOnly}
                        onChange={(e) =>
                          updateBlock(index, { type: e.target.value as BlockType })
                        }
                      >
                        {BLOCK_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      <label className="block-notify-wrap small">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={block.notify}
                          aria-label={`Notify for block ${index + 1}`}
                          className={block.notify ? "toggle on" : "toggle"}
                          disabled={readOnly}
                          onClick={() => updateBlock(index, { notify: !block.notify })}
                        />
                        <span>Notify</span>
                      </label>

                      <button
                        type="button"
                        className="btn sm"
                        aria-label={`Remove block ${index + 1}`}
                        disabled={readOnly}
                        onClick={() => removeBlock(index)}
                      >
                        ✕
                      </button>
                    </div>

                    {hasError && (
                      <div className="err" role="alert">
                        {rowErrors.join(" · ")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="panel-actions">
              <button type="button" className="btn" disabled={readOnly} onClick={addBlock}>
                + Add block
              </button>
              <button
                type="button"
                className="btn pri-b"
                disabled={!canSaveSchedule}
                onClick={handleSaveSchedule}
              >
                Save
              </button>
            </div>
          </div>
        )}

        {activeTab === "focus" && (
          <div className="card">
            <h2>Focus timer</h2>
            <div className="focus-grid">
              <div className="field">
                <label htmlFor="settings-focus-min">Focus (min)</label>
                <input
                  id="settings-focus-min"
                  type="number"
                  min={1}
                  max={180}
                  className="input"
                  value={focusMinutesText}
                  disabled={readOnly}
                  onChange={(e) => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setFocusMinutesText(e.target.value);
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="settings-short-break-min">Short break (min)</label>
                <input
                  id="settings-short-break-min"
                  type="number"
                  min={1}
                  max={60}
                  className="input"
                  value={shortBreakText}
                  disabled={readOnly}
                  onChange={(e) => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setShortBreakText(e.target.value);
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="settings-long-break-min">Long break (min)</label>
                <input
                  id="settings-long-break-min"
                  type="number"
                  min={1}
                  max={120}
                  className="input"
                  value={longBreakText}
                  disabled={readOnly}
                  onChange={(e) => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setLongBreakText(e.target.value);
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="settings-long-break-after">Long break after (sessions)</label>
                <input
                  id="settings-long-break-after"
                  type="number"
                  min={1}
                  max={12}
                  className="input"
                  value={longBreakAfterText}
                  disabled={readOnly}
                  onChange={(e) => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setLongBreakAfterText(e.target.value);
                  }}
                />
              </div>
            </div>

            {focusValidationErrors.length > 0 && (
              <div className="err" role="alert">
                {focusValidationErrors.join(" ")}
              </div>
            )}

            <div className="panel-actions">
              <button
                type="button"
                className="btn pri-b"
                disabled={!canSaveSchedule}
                onClick={handleSaveSchedule}
              >
                Save
              </button>
            </div>
          </div>
        )}

        {activeTab === "notifications" && (
          <div className="card">
            <h2>Notifications</h2>

            <div className="notify-list">
              <div className="notify-row">
                <span id="lbl-notify-enabled">Show notifications</span>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="lbl-notify-enabled"
                  aria-checked={notifications.enabled}
                  className={notifications.enabled ? "toggle on" : "toggle"}
                  disabled={readOnly}
                  onClick={() => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setNotifications((prev) => ({ ...prev, enabled: !prev.enabled }));
                  }}
                />
              </div>

              <div className="notify-row">
                <span id="lbl-notify-sound">Play a sound</span>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="lbl-notify-sound"
                  aria-checked={notifications.sound}
                  className={notifications.sound ? "toggle on" : "toggle"}
                  disabled={readOnly}
                  onClick={() => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setNotifications((prev) => ({ ...prev, sound: !prev.sound }));
                  }}
                />
              </div>

              <div className="notify-row">
                <span id="lbl-notify-shutdown">Open the shutdown ritual on time</span>
                <button
                  type="button"
                  role="switch"
                  aria-labelledby="lbl-notify-shutdown"
                  aria-checked={notifications.openShutdownRitual}
                  className={notifications.openShutdownRitual ? "toggle on" : "toggle"}
                  disabled={readOnly}
                  onClick={() => {
                    setScheduleDirty(true);
                    setScheduleStatus(null);
                    setNotifications((prev) => ({
                      ...prev,
                      openShutdownRitual: !prev.openShutdownRitual,
                    }));
                  }}
                />
              </div>
            </div>

            <div className="panel-actions">
              <button
                type="button"
                className="btn pri-b"
                disabled={!canSaveSchedule}
                onClick={handleSaveSchedule}
              >
                Save
              </button>
              <button
                type="button"
                className="btn"
                disabled={testNotificationMutation.isPending}
                onClick={() => testNotificationMutation.mutate()}
              >
                Send a test notification
              </button>
            </div>

            {testResult && (
              <div className={testResult.sent ? "settings-status" : "warn"} role="status">
                {testResult.sent
                  ? "Test notification sent."
                  : (testResult.fallback ?? "Desktop notifications are unavailable.")}
              </div>
            )}

            {testError && (
              <div className="err" role="alert">
                {testError}
              </div>
            )}
          </div>
        )}

        {activeTab === "data" && (
          <>
            <div className="card">
              <h2>Workspaces</h2>

              {savedWorkspaces.length > 0 ? (
                <div className="workspace-list">
                  {savedWorkspaces.map((ws) => {
                    const isRenaming = renamingId === ws.id;
                    const isConfirmingRemove = confirmRemoveId === ws.id;
                    const rowBusy =
                      switchWorkspaceMutation.isPending ||
                      renameWorkspaceMutation.isPending ||
                      removeWorkspaceMutation.isPending ||
                      revealWorkspaceMutation.isPending;

                    return (
                      <div key={ws.id} className="workspace-row">
                        <div className="workspace-row-meta">
                          {isRenaming ? (
                            <form
                              className="workspace-rename-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!renameText.trim() || renameWorkspaceMutation.isPending) return;
                                renameWorkspaceMutation.mutate({
                                  id: ws.id,
                                  name: renameText.trim(),
                                });
                              }}
                            >
                              <input
                                type="text"
                                className="input"
                                aria-label={`New name for ${ws.name}`}
                                value={renameText}
                                disabled={renameWorkspaceMutation.isPending}
                                onChange={(e) => setRenameText(e.target.value)}
                              />
                              <button
                                type="submit"
                                className="btn sm pri-b"
                                aria-label="Save workspace name"
                                disabled={!renameText.trim() || renameWorkspaceMutation.isPending}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="btn sm"
                                aria-label="Cancel rename"
                                disabled={renameWorkspaceMutation.isPending}
                                onClick={() => {
                                  setRenamingId(null);
                                  setRenameText("");
                                }}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <div className="workspace-row-title-line">
                              <strong>{ws.name}</strong>
                              {ws.isActive && <span className="chip c-blue">Active</span>}
                              {!ws.exists && <span className="chip c-orange">Missing</span>}
                            </div>
                          )}
                          <span className="mono small muted workspace-row-path">{ws.path}</span>
                        </div>

                        {!isRenaming && (
                          <div className="workspace-row-actions">
                            {isConfirmingRemove ? (
                              <>
                                <span className="small muted">
                                  Removes from this list only; files on disk are kept.
                                </span>
                                <button
                                  type="button"
                                  className="btn sm dan"
                                  disabled={rowBusy}
                                  onClick={() => removeWorkspaceMutation.mutate(ws.id)}
                                >
                                  Confirm remove
                                </button>
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={rowBusy}
                                  onClick={() => setConfirmRemoveId(null)}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                {!ws.isActive && ws.exists && (
                                  <button
                                    type="button"
                                    className="btn sm pri-b"
                                    aria-label={`Switch to ${ws.name}`}
                                    disabled={rowBusy}
                                    onClick={() => switchWorkspaceMutation.mutate(ws.id)}
                                  >
                                    Switch
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn sm"
                                  aria-label={`Rename ${ws.name}`}
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setConfirmRemoveId(null);
                                    setWorkspaceError(null);
                                    setRenamingId(ws.id);
                                    setRenameText(ws.name);
                                  }}
                                >
                                  Rename
                                </button>
                                {ws.exists && (
                                  <button
                                    type="button"
                                    className="btn sm"
                                    aria-label={`Reveal ${ws.name}`}
                                    disabled={rowBusy}
                                    onClick={() => revealWorkspaceMutation.mutate(ws.id)}
                                  >
                                    Reveal
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn sm"
                                  aria-label={`Remove ${ws.name}`}
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setRenamingId(null);
                                    setWorkspaceError(null);
                                    setConfirmRemoveId(ws.id);
                                  }}
                                >
                                  Remove
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="muted small">
                  Add existing InTheLoop data folders or create new ones to switch between
                  workspaces.
                </p>
              )}

              {workspaceError && (
                <div className="err" role="alert">
                  {workspaceError}
                </div>
              )}

              {folderInspection && (
                <FolderInspectionCard
                  inspection={folderInspection}
                  busy={repairFolderMutation.isPending}
                  headingId="settings-folder-check-heading"
                  onSetup={() => repairFolderMutation.mutate()}
                  onCancel={() => setFolderInspection(null)}
                />
              )}

              <div className="panel-actions">
                <button
                  type="button"
                  className="btn pri-b"
                  disabled={addWorkspaceMutation.isPending || createWorkspaceMutation.isPending}
                  onClick={() => addWorkspaceMutation.mutate()}
                >
                  Add existing folder
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={addWorkspaceMutation.isPending || createWorkspaceMutation.isPending}
                  onClick={() => createWorkspaceMutation.mutate()}
                >
                  Create new workspace
                </button>
              </div>
            </div>

            <div className="card">
              <h2>Data folder</h2>

            {configConflict && (
              <ConflictBanner
                message={configConflict.message}
                busy={saveConfigMutation.isPending}
                onReload={() => void handleReloadConfig()}
                onKeepMine={handleKeepMineConfig}
              />
            )}

            <div className="data-meta-grid">
              <div className="field">
                <span className="flabel">Folder path</span>
                <div className="input mono data-readonly-val">{meta?.dataPath ?? ""}</div>
              </div>
              <div className="field">
                <span className="flabel">Schema version</span>
                <div className="input mono data-readonly-val">
                  {meta?.config?.schemaVersion ?? "—"}
                </div>
              </div>
            </div>

            <form className="panel-form" onSubmit={handleConfigSubmit}>
              <div className="panel-grid">
                <div className="field">
                  <label htmlFor="settings-timezone">Timezone</label>
                  <input
                    id="settings-timezone"
                    type="text"
                    list="settings-timezone-list"
                    className="input"
                    value={timezone}
                    disabled={readOnly || saveConfigMutation.isPending}
                    onChange={(e) => {
                      setConfigDirty(true);
                      setConfigStatus(null);
                      setTimezone(e.target.value);
                    }}
                  />
                  <datalist id="settings-timezone-list">
                    {timezones.map((tz) => (
                      <option key={tz} value={tz} />
                    ))}
                  </datalist>
                </div>

                <div className="field">
                  <label htmlFor="settings-display-name">Display name</label>
                  <input
                    id="settings-display-name"
                    type="text"
                    className="input"
                    placeholder="Alex"
                    value={displayName}
                    disabled={readOnly || saveConfigMutation.isPending}
                    onChange={(e) => {
                      setConfigDirty(true);
                      setConfigStatus(null);
                      setDisplayName(e.target.value);
                    }}
                  />
                </div>
              </div>

              {configError && (
                <div className="err" role="alert">
                  {configError}
                </div>
              )}

              {configStatus && (
                <div className="settings-status" role="status">
                  {configStatus}
                </div>
              )}

              <div className="panel-actions">
                <button
                  type="submit"
                  className="btn pri-b"
                  disabled={readOnly || saveConfigMutation.isPending || !timezone.trim()}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={chooseFolderMutation.isPending}
                  onClick={() => chooseFolderMutation.mutate()}
                >
                  Change folder
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={revealMutation.isPending}
                  onClick={() => revealMutation.mutate()}
                >
                  Reveal
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={validateMutation.isPending}
                  onClick={() => validateMutation.mutate()}
                >
                  Validate now
                </button>
              </div>
            </form>

            {folderError && (
              <div className="err" role="alert">
                {folderError}
              </div>
            )}

            {validateResult && (
              <div
                className={validateResult.errors > 0 ? "err" : validateResult.warnings > 0 ? "warn" : "settings-status"}
                role="status"
              >
                <div>
                  Checked {validateResult.filesChecked}{" "}
                  {pluralize(validateResult.filesChecked, "file")} · {validateResult.errors}{" "}
                  {pluralize(validateResult.errors, "error")} · {validateResult.warnings}{" "}
                  {pluralize(validateResult.warnings, "warning")}
                </div>
                {validateResult.problems.length > 0 && (
                  <ul className="validate-problems-list">
                    {validateResult.problems.map((p, idx) => (
                      <li key={`${p.path}-${idx}`}>
                        <span className="mono">{p.path}</span>: {p.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            </div>
          </>
        )}

        {activeTab === "ai" && (
          <>
            <div className="card">
              <div className="card-head">
                <div>
                  <h2>Local AI &amp; API Server</h2>
                  <p className="muted small">
                    Expose a loopback-only REST API and MCP Streamable HTTP endpoint for AI agents
                    while InTheLoop is running.
                  </p>
                </div>
                <span className={apiInfo?.running ? "chip c-green" : "chip c-gray"}>
                  {apiInfo?.running
                    ? `Running on http://127.0.0.1:${apiInfo.port}`
                    : "Stopped"}
                </span>
              </div>

              {apiError && (
                <div className="err" role="alert">
                  {apiError}
                </div>
              )}
              {apiInfo?.error && (
                <div className="err" role="alert">
                  Server error: {apiInfo.error}
                </div>
              )}

              <div className="panel-form">
                <label className="ai-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(apiInfo?.enabled)}
                    disabled={updateApiServerMutation.isPending}
                    onChange={(e) =>
                      updateApiServerMutation.mutate({ enabled: e.target.checked })
                    }
                  />
                  <span>Enable Local API &amp; MCP Server (127.0.0.1 only)</span>
                </label>

                <div className="panel-grid">
                  <div className="field">
                    <label htmlFor="api-access-mode">Access mode</label>
                    <select
                      id="api-access-mode"
                      className="input"
                      aria-label="API access mode"
                      value={apiInfo?.mode ?? "read_only"}
                      disabled={updateApiServerMutation.isPending}
                      onChange={(e) =>
                        updateApiServerMutation.mutate({
                          mode: e.target.value as ApiServerAccessMode,
                        })
                      }
                    >
                      <option value="read_only">Read-only (query &amp; browse only)</option>
                      <option value="read_write">Read &amp; Write (create, update, append notes)</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="api-server-port">Port (1024–65535)</label>
                    <div className="ai-inline-row">
                      <input
                        id="api-server-port"
                        type="number"
                        className="input mono"
                        min={1024}
                        max={65535}
                        value={apiPortText}
                        onChange={(e) => setApiPortText(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn"
                        disabled={updateApiServerMutation.isPending}
                        onClick={() => {
                          const parsed = parseBoundedInt(apiPortText, 1024, 65535);
                          if (parsed === null) {
                            setApiError("Port must be an integer between 1024 and 65535");
                            return;
                          }
                          updateApiServerMutation.mutate({ port: parsed });
                        }}
                      >
                        Apply port
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="card">
              <h2>Authentication</h2>
              <p className="muted small">
                Every REST and MCP request requires this Bearer token. Stored locally in app
                settings (never in your data folder).
              </p>
              <div className="ai-inline-row">
                <input
                  type={showApiToken ? "text" : "password"}
                  readOnly
                  aria-label="API Bearer token"
                  className="input mono"
                  value={apiInfo?.token ?? ""}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowApiToken((v) => !v)}
                >
                  {showApiToken ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!apiInfo?.token}
                  onClick={() => void handleCopyApiText("Token", apiInfo?.token ?? "")}
                >
                  Copy token
                </button>
                {!confirmRegenToken ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmRegenToken(true)}
                  >
                    Regenerate
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={regenerateApiTokenMutation.isPending}
                      onClick={() => regenerateApiTokenMutation.mutate()}
                    >
                      Confirm regenerate
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setConfirmRegenToken(false)}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
              {apiCopyStatus && <div className="settings-status">{apiCopyStatus}</div>}
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <h2>MCP Configuration</h2>
                  <p className="muted small">
                    Use this when your AI client supports MCP over Streamable HTTP.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleCopyApiText("MCP config", mcpConfigSnippet)}
                >
                  Copy MCP config
                </button>
              </div>
              <label className="ai-check-row">
                <input
                  type="checkbox"
                  checked={inlineTokenInDocs}
                  onChange={(e) => setInlineTokenInDocs(e.target.checked)}
                />
                <span>Include token directly in MCP config &amp; Skill (instead of $INTHELOOP_API_TOKEN)</span>
              </label>
              <pre className="ai-code-block">{mcpConfigSnippet}</pre>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <h2>Agent Skill Fallback (SKILL.md)</h2>
                  <p className="muted small">
                    When MCP is blocked in your organization, give your AI agent this Skill so it
                    can call the local REST API directly.
                  </p>
                </div>
                <div className="ai-inline-row">
                  <button
                    type="button"
                    className="btn"
                    disabled={!apiSkillQuery.data}
                    onClick={() => void handleCopyApiText("Skill", apiSkillQuery.data ?? "")}
                  >
                    Copy Skill
                  </button>
                  <button
                    type="button"
                    className="btn pri-b"
                    disabled={!apiSkillQuery.data}
                    onClick={handleDownloadSkill}
                  >
                    Download SKILL.md
                  </button>
                </div>
              </div>
              <textarea
                readOnly
                aria-label="Generated SKILL.md"
                className="ai-skill-textarea"
                rows={16}
                value={apiSkillQuery.data ?? ""}
              />
            </div>
          </>
        )}
      </section>

      {activeTab === "day" && (
        <aside className="aside">
          <div className="card">
            <h2>Workdays</h2>
            <div className="weekday-group" role="group" aria-label="Workdays">
              {WEEKDAY_ITEMS.map((day) => {
                const selected = workdays.includes(day.code);
                return (
                  <button
                    key={day.code}
                    type="button"
                    className={selected ? "weekday-btn on" : "weekday-btn"}
                    aria-pressed={selected}
                    aria-label={day.full}
                    disabled={readOnly}
                    onClick={() => toggleWorkday(day.code)}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
            <p className="muted small">
              Current timezone: <span className="mono">{meta?.config?.timezone ?? "—"}</span>
            </p>
          </div>
        </aside>
      )}
    </main>
  );
}
