import type {
  ApiServerAccessMode,
  ApiServerInfo,
  ApiServerSkillOptions,
  ApiServerUpdatePatch,
  ChannelMap,
  CoreAboutEvent,
  EventMap,
  MetaInfo,
  ResolvedTheme,
  ThemeMode,
  ThemeState,
  InTheLoopApi,
  WorkspaceMutationResult,
  WorkspacesState,
  WorkspaceSummary,
} from "@intheloop/core/ipc-contract";

export type {
  ApiServerAccessMode,
  ApiServerInfo,
  ApiServerSkillOptions,
  ApiServerUpdatePatch,
  ChannelMap,
  CoreAboutEvent,
  EventMap,
  MetaInfo,
  ResolvedTheme,
  ThemeMode,
  ThemeState,
  InTheLoopApi,
  WorkspaceMutationResult,
  WorkspacesState,
  WorkspaceSummary,
};

export type ClockSnapshot = ChannelMap["day:clock"]["result"];
export type CurrentBlockInfo = NonNullable<ClockSnapshot["currentBlock"]>;
export type BlockType = CurrentBlockInfo["type"];

export type MyDayFilter = NonNullable<ChannelMap["views:myDay"]["args"][0]>;
export type MyDayView = ChannelMap["views:myDay"]["result"];
export type MyDaySection = MyDayView["orderedSections"][number];
export type MyDaySectionKey = MyDaySection["key"];
export type Task = MyDaySection["tasks"][number];
export type Priority = Task["priority"];
export type UpdateTaskPatch = ChannelMap["tasks:update"]["args"][1];

export type BreadcrumbsResult = NonNullable<ChannelMap["views:breadcrumbs"]["result"]>;

export type WithEtag<T> = { data: T; etag: string };
export type Person = ChannelMap["people:list"]["result"][number]["data"];
export type CreatePersonInput = ChannelMap["people:create"]["args"][0];
export type UpdatePersonPatch = ChannelMap["people:update"]["args"][1];
export type DeleteImpact = ChannelMap["people:deleteImpact"]["result"];

export type Project = ChannelMap["projects:list"]["result"][number]["data"];
export type ProjectColor = NonNullable<Project["color"]>;
export type CreateProjectInput = ChannelMap["projects:create"]["args"][0];
export type UpdateProjectPatch = ChannelMap["projects:update"]["args"][1];

export type Initiative = ChannelMap["initiatives:list"]["result"][number]["data"];
export type CreateInitiativeInput = ChannelMap["initiatives:create"]["args"][0];
export type UpdateInitiativePatch = ChannelMap["initiatives:update"]["args"][1];

export type WallFilter = NonNullable<ChannelMap["views:wall"]["args"][0]>;
export type WallItem = ChannelMap["views:wall"]["result"][number];
export type WallItemType = WallItem["type"];
export type InitiativeSummary = ChannelMap["views:initiativeSummary"]["result"];

export type TaskListFilter = NonNullable<ChannelMap["tasks:list"]["args"][0]>;

export type QuickAddChoicesInput = NonNullable<ChannelMap["quickAdd:parse"]["args"][1]>;
export type QuickAddChoiceResolution = QuickAddChoicesInput[string];
export type QuickAddParseResult = ChannelMap["quickAdd:parse"]["result"];
export type QuickAddChoice = QuickAddParseResult["choicesNeeded"][number];
export type QuickAddChip = QuickAddParseResult["tokens"][number];
export type QuickMoveAction = ChannelMap["tasks:quickMove"]["args"][1];

export type RepeatRule = ChannelMap["rules:list"]["result"][number]["data"];
export type Frequency = RepeatRule["frequency"];
export type Weekday = NonNullable<RepeatRule["weekdays"]>[number];
export type CreateRuleInput = ChannelMap["rules:create"]["args"][0];
export type UpdateRulePatch = ChannelMap["rules:update"]["args"][1];
export type RuleNextInfo = ChannelMap["rules:next"]["result"][number];
export type ScheduleRunResult = ChannelMap["schedule:run"]["result"];

export type MarkdownDoc = ChannelMap["dayLog:save"]["result"];
export type DayLogGetResult = ChannelMap["dayLog:get"]["result"];

export type Config = NonNullable<MetaInfo["config"]>;
export type UpdateConfigPatch = ChannelMap["meta:updateConfig"]["args"][0];
export type FocusSnapshot = ChannelMap["focus:state"]["result"];
export type SettingsGetResult = ChannelMap["settings:get"]["result"];
export type TestNotificationResult = ChannelMap["settings:testNotification"]["result"];
export type DayState = NonNullable<ChannelMap["day:get"]["result"]>["data"];
export type Schedule = SettingsGetResult["schedule"]["data"];
export type TimeBlock = Schedule["blocks"][number];
export type FocusTimerConfig = Schedule["focusTimer"];
export type NotificationsConfig = Schedule["notifications"];

export type ShutdownStateResult = ChannelMap["shutdown:state"]["result"];
export type ShutdownSummary = ShutdownStateResult["summary"];
export type ShutdownStepPatch = NonNullable<ChannelMap["shutdown:saveStep"]["args"][1]>;
export type ShutdownChecklist = ShutdownStateResult["dayState"]["shutdown"]["checklist"];

export interface ShutdownDueEvent {
  date: string;
  late?: boolean;
  autoOpen?: boolean;
}

export interface CoreNoticeEvent {
  message: string;
  level?: "info" | "warning" | "error";
  playSound?: boolean;
  kind?: "block" | "focus" | "break" | "shutdown" | "test";
  fallback?: boolean;
}
