import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { describeRuleDraft } from "@intheloop/core/ipc-contract";
import type {
  CreateRuleInput,
  Frequency,
  Initiative,
  Person,
  Priority,
  Project,
  RepeatRule,
  RuleNextInfo,
  ScheduleRunResult,
  UpdateRulePatch,
  Weekday,
  WithEtag,
} from "../api/types";
import {
  queryKeys,
  useClock,
  useInitiatives,
  useMeta,
  usePeople,
  useProjects,
  useRules,
  useRulesNext,
} from "../api/queries";
import { ConflictBanner } from "../components/ConflictBanner";
import { DateField } from "../components/DateField";
import { RiskBadge } from "../components/RiskBadge";
import { chipProps } from "../utils/ui";
import {
  formatAbbrevDayDate,
  formatErrorMessage,
  formatShortDayDate,
  getErrorCode,
  isValidCalendarDate,
  pluralize,
} from "../utils/date";
import { extractConflictPayload } from "../utils/ui";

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

interface RuleConflictState {
  id: string;
  patch: UpdateRulePatch;
  current?: WithEtag<RepeatRule>;
  message: string;
}

function formatScheduleSummary(result: ScheduleRunResult): string {
  const parts: string[] = [];
  if (result.created.length > 0) {
    parts.push(`Created ${result.created.length} ${pluralize(result.created.length, "task")}`);
  }
  if (result.marked.length > 0) {
    parts.push(
      `Marked ${result.marked.length} existing ${pluralize(result.marked.length, "task")}`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : "Nothing due today";
}

function parseBoundedInt(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function sortWeekdays(days: readonly Weekday[]): Weekday[] {
  return WEEKDAY_ORDER.filter((code) => days.includes(code));
}

/** Recurring rules list, live-preview editor, and manual repeat scheduler trigger. */
export function RecurringScreen() {
  const queryClient = useQueryClient();

  const metaQuery = useMeta();
  const clockQuery = useClock();
  const rulesQuery = useRules();
  const rulesNextQuery = useRulesNext();
  const projectsQuery = useProjects();
  const initiativesQuery = useInitiatives();
  const peopleQuery = usePeople();

  const meta = metaQuery.data;
  const readOnly = Boolean(meta?.readOnly);
  const today = clockQuery.data?.today ?? meta?.today ?? "";

  const [schedulerMessage, setSchedulerMessage] = useState<string | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  // Editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingEtag, setEditingEtag] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("weekly");
  const [intervalText, setIntervalText] = useState("1");
  const [weekdays, setWeekdays] = useState<Weekday[]>(["mon"]);
  const [dayOfMonthText, setDayOfMonthText] = useState("1");
  const [startDate, setStartDate] = useState(today);
  const [startDateTouched, setStartDateTouched] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [projectSlug, setProjectSlug] = useState("");
  const [initiativeSlug, setInitiativeSlug] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [risk, setRisk] = useState(false);
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<RuleConflictState | null>(null);

  // Sync default startDate to today when creating and not yet edited.
  useEffect(() => {
    if (!editingId && !startDateTouched && today) {
      setStartDate(today);
    }
  }, [editingId, startDateTouched, today]);

  const projectsBySlug = useMemo(() => {
    const map = new Map<string, Project>();
    for (const entry of projectsQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [projectsQuery.data]);

  const activeProjects = useMemo(
    () => (projectsQuery.data ?? []).map((e) => e.data).filter((p) => !p.archived),
    [projectsQuery.data],
  );

  const initiativesBySlug = useMemo(() => {
    const map = new Map<string, Initiative>();
    for (const entry of initiativesQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [initiativesQuery.data]);

  const activeInitiatives = useMemo(
    () => (initiativesQuery.data ?? []).map((e) => e.data).filter((i) => !i.archived),
    [initiativesQuery.data],
  );

  const peopleBySlug = useMemo(() => {
    const map = new Map<string, Person>();
    for (const entry of peopleQuery.data ?? []) {
      map.set(entry.data.slug, entry.data);
    }
    return map;
  }, [peopleQuery.data]);

  const activePeople = useMemo(
    () => (peopleQuery.data ?? []).map((e) => e.data).filter((p) => !p.archived),
    [peopleQuery.data],
  );

  const nextInfoById = useMemo(() => {
    const map = new Map<string, RuleNextInfo>();
    for (const info of rulesNextQuery.data ?? []) {
      map.set(info.id, info);
    }
    return map;
  }, [rulesNextQuery.data]);

  const invalidateRuleQueries = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.rulesRoot });
    void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
  };

  const resetEditor = (nextToday = today) => {
    setEditingId(null);
    setEditingEtag(null);
    setTitle("");
    setFrequency("weekly");
    setIntervalText("1");
    setWeekdays(["mon"]);
    setDayOfMonthText("1");
    setStartDate(nextToday);
    setStartDateTouched(false);
    setEndDate("");
    setProjectSlug("");
    setInitiativeSlug("");
    setPriority("normal");
    setRisk(false);
    setSelectedPeople([]);
    setFormError(null);
    setConflict(null);
  };

  const loadRuleIntoEditor = (rule: RepeatRule, etag: string) => {
    setEditingId(rule.id);
    setEditingEtag(etag);
    setTitle(rule.task.title);
    setFrequency(rule.frequency);
    setIntervalText(String(rule.interval));
    setWeekdays(
      rule.weekdays && rule.weekdays.length > 0 ? sortWeekdays(rule.weekdays) : ["mon"],
    );
    setDayOfMonthText(String(rule.dayOfMonth ?? (Number(rule.startDate.slice(8, 10)) || 1)));
    setStartDate(rule.startDate);
    setStartDateTouched(true);
    setEndDate(rule.endDate ?? "");
    setProjectSlug(rule.task.project);
    setInitiativeSlug(rule.task.initiative ?? "");
    setPriority(rule.task.priority);
    setRisk(rule.task.risk);
    setSelectedPeople([...rule.task.people]);
    setFormError(null);
    setConflict(null);
  };

  const runSchedulerMutation = useMutation({
    mutationFn: () => window.intheloop.schedule.run(),
    onSuccess: (result) => {
      setSchedulerError(null);
      setSchedulerMessage(formatScheduleSummary(result));
      void queryClient.invalidateQueries({ queryKey: queryKeys.rulesRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myDayRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasksRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.viewsRoot });
      void queryClient.invalidateQueries({ queryKey: queryKeys.meta });
    },
    onError: (err) => {
      setSchedulerMessage(null);
      setSchedulerError(formatErrorMessage(err));
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: (input: CreateRuleInput) => window.intheloop.rules.create(input),
    onSuccess: () => {
      resetEditor();
      invalidateRuleQueries();
    },
    onError: (err) => {
      setFormError(formatErrorMessage(err));
    },
  });

  const updateRuleMutation = useMutation({
    mutationFn: ({
      id,
      patch,
      etag,
    }: {
      id: string;
      patch: UpdateRulePatch;
      etag: string;
    }) => window.intheloop.rules.update(id, patch, etag),
    onSuccess: (updated, variables) => {
      setListError(null);
      setFormError(null);
      setConflict(null);
      if (editingId === updated.data.id && variables.patch.task) {
        resetEditor();
      } else if (editingId === updated.data.id) {
        setEditingEtag(updated.etag);
      }
      invalidateRuleQueries();
    },
    onError: (err, variables) => {
      if (getErrorCode(err) === "conflict") {
        setFormError(null);
        setListError(null);
        setConflict({
          id: variables.id,
          patch: variables.patch,
          current: extractConflictPayload<RepeatRule>(err),
          message: formatErrorMessage(err),
        });
      } else if (variables.patch.task) {
        setFormError(formatErrorMessage(err));
      } else {
        setListError(formatErrorMessage(err));
      }
    },
  });

  const handleFrequencyChange = (nextFreq: Frequency) => {
    setFrequency(nextFreq);
    setFormError(null);
    if (nextFreq === "weekly" && weekdays.length === 0) {
      setWeekdays(["mon"]);
    }
    if (nextFreq === "monthly") {
      const parsedDom = parseBoundedInt(dayOfMonthText, 1, 31);
      if (parsedDom === null) {
        const fromStart = startDate ? Number(startDate.slice(8, 10)) : 1;
        setDayOfMonthText(String(fromStart >= 1 && fromStart <= 31 ? fromStart : 1));
      }
    }
  };

  const toggleWeekday = (code: Weekday) => {
    setWeekdays((prev) =>
      prev.includes(code) ? prev.filter((d) => d !== code) : sortWeekdays([...prev, code]),
    );
  };

  const togglePerson = (slug: string) => {
    setSelectedPeople((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  const previewInterval = parseBoundedInt(intervalText, 1, 99) ?? 1;
  const previewDayOfMonth = parseBoundedInt(dayOfMonthText, 1, 31) ?? 1;
  const previewDescription = useMemo(() => {
    if (frequency === "weekly" && weekdays.length === 0) {
      return "Select at least one day of the week.";
    }
    return describeRuleDraft({
      frequency,
      interval: previewInterval,
      weekdays,
      dayOfMonth: previewDayOfMonth,
    });
  }, [frequency, previewInterval, weekdays, previewDayOfMonth]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || createRuleMutation.isPending || updateRuleMutation.isPending) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError("Task title is required.");
      return;
    }

    if (!projectSlug) {
      setFormError("Choose a project: every repeat rule creates tasks in a project.");
      return;
    }

    const parsedInterval = parseBoundedInt(intervalText, 1, 99);
    if (parsedInterval === null) {
      setFormError("Interval must be a whole number from 1 to 99.");
      return;
    }

    if (frequency === "weekly" && weekdays.length === 0) {
      setFormError("Pick at least one weekday.");
      return;
    }

    let parsedDayOfMonth: number | undefined;
    if (frequency === "monthly") {
      const dom = parseBoundedInt(dayOfMonthText, 1, 31);
      if (dom === null) {
        setFormError("Day of month must be a whole number from 1 to 31.");
        return;
      }
      parsedDayOfMonth = dom;
    }

    if (!isValidCalendarDate(startDate)) {
      setFormError("Start date must be a valid date.");
      return;
    }

    const trimmedEnd = endDate.trim();
    if (trimmedEnd && !isValidCalendarDate(trimmedEnd)) {
      setFormError("End date must be a valid date.");
      return;
    }
    if (trimmedEnd && trimmedEnd < startDate) {
      setFormError("End date cannot be earlier than the start date.");
      return;
    }

    setFormError(null);
    const orderedWeekdays = sortWeekdays(weekdays);

    if (editingId && editingEtag) {
      const patch: UpdateRulePatch = {
        task: {
          title: trimmedTitle,
          priority,
          risk,
          people: selectedPeople,
          project: projectSlug,
          initiative: initiativeSlug || undefined,
        },
        frequency,
        interval: parsedInterval,
        ...(frequency === "weekly" ? { weekdays: orderedWeekdays } : {}),
        ...(frequency === "monthly" ? { dayOfMonth: parsedDayOfMonth } : {}),
        startDate,
        endDate: trimmedEnd || undefined,
      };
      updateRuleMutation.mutate({ id: editingId, patch, etag: editingEtag });
      return;
    }

    const input: CreateRuleInput = {
      task: {
        title: trimmedTitle,
        priority,
        risk,
        people: selectedPeople,
        project: projectSlug,
        ...(initiativeSlug ? { initiative: initiativeSlug } : {}),
      },
      frequency,
      interval: parsedInterval,
      ...(frequency === "weekly" ? { weekdays: orderedWeekdays } : {}),
      ...(frequency === "monthly" ? { dayOfMonth: parsedDayOfMonth } : {}),
      startDate,
      ...(trimmedEnd ? { endDate: trimmedEnd } : {}),
    };
    createRuleMutation.mutate(input);
  };

  const handleConflictReload = () => {
    const current = conflict?.current;
    setConflict(null);
    setFormError(null);
    setListError(null);
    if (current && editingId === current.data.id) {
      loadRuleIntoEditor(current.data, current.etag);
    }
    invalidateRuleQueries();
  };

  const handleConflictKeepMine = () => {
    if (!conflict) return;
    const nextEtag = conflict.current?.etag;
    if (!nextEtag) {
      setFormError("This repeating task no longer exists on disk.");
      setConflict(null);
      return;
    }
    updateRuleMutation.mutate({
      id: conflict.id,
      patch: conflict.patch,
      etag: nextEtag,
    });
  };

  const rules = rulesQuery.data ?? [];
  const isEditing = Boolean(editingId);
  const isSaving = createRuleMutation.isPending || updateRuleMutation.isPending;

  const archivedSelectedProject =
    projectSlug && !activeProjects.some((p) => p.slug === projectSlug)
      ? projectsBySlug.get(projectSlug)
      : undefined;
  const archivedSelectedInitiative =
    initiativeSlug && !activeInitiatives.some((i) => i.slug === initiativeSlug)
      ? initiativesBySlug.get(initiativeSlug)
      : undefined;

  const peopleOptions = useMemo(() => {
    const list = [...activePeople];
    for (const slug of selectedPeople) {
      if (!list.some((p) => p.slug === slug)) {
        const archived = peopleBySlug.get(slug);
        if (archived) list.push(archived);
      }
    }
    return list;
  }, [activePeople, selectedPeople, peopleBySlug]);

  return (
    <main className="recurring-main">
      <section className="mainc">
        <header className="recurring-header">
          <div className="recurring-header-text">
            <h1>Recurring</h1>
            <p className="sub">
              A repeating task shows up in My Day on its day, as a normal task. If you were away,
              you get one for the latest missed day, never a pile.
            </p>
          </div>
          <div className="recurring-header-actions">
            <button
              type="button"
              className="btn"
              disabled={readOnly || runSchedulerMutation.isPending}
              onClick={() => runSchedulerMutation.mutate()}
            >
              {runSchedulerMutation.isPending ? "Running…" : "Run scheduler now"}
            </button>
          </div>
        </header>

        {schedulerMessage && (
          <div className="card recurring-status" role="status">
            {schedulerMessage}
          </div>
        )}

        {schedulerError && (
          <div className="err" role="alert">
            {schedulerError}
          </div>
        )}

        {listError && (
          <div className="err" role="alert">
            {listError}
          </div>
        )}

        {rulesQuery.isLoading ? (
          <p className="muted">Loading repeating tasks…</p>
        ) : rulesQuery.isError ? (
          <div className="err" role="alert">
            {formatErrorMessage(rulesQuery.error)}
          </div>
        ) : rules.length === 0 ? (
          <div className="card">
            <p className="muted">
              No repeating tasks yet. Add one on the right to have it show up in My Day
              automatically.
            </p>
          </div>
        ) : (
          <div className="rule-list">
            {rules.map(({ data: rule, etag }) => {
              const info = nextInfoById.get(rule.id);
              const description =
                info?.description ??
                describeRuleDraft({
                  frequency: rule.frequency,
                  interval: rule.interval,
                  weekdays: rule.weekdays,
                  dayOfMonth: rule.dayOfMonth,
                });
              const project = rule.task.project
                ? projectsBySlug.get(rule.task.project)
                : undefined;

              let statusText: string;
              if (rule.paused) {
                statusText = "Paused";
              } else if (info?.nextDate) {
                statusText = `Next: ${formatAbbrevDayDate(info.nextDate)}`;
              } else if (info) {
                statusText = "No upcoming dates";
              } else {
                statusText = "Checking next date…";
              }

              return (
                <article
                  key={rule.id}
                  className={`rule-card${rule.paused ? " paused" : ""}${editingId === rule.id ? " editing" : ""}`}
                >
                  <div className="rule-card-body">
                    <span className="rule-title">{rule.task.title}</span>
                    <span className="rule-desc">{description}</span>
                    <div className="rule-meta">
                      {rule.task.project && (
                        <span {...chipProps(project?.color)}>
                          {project?.name ?? rule.task.project}
                        </span>
                      )}
                      {rule.task.risk && <RiskBadge />}
                      <span className={`rule-next${rule.paused ? " muted" : ""}`}>
                        {statusText}
                      </span>
                    </div>
                  </div>
                  <div className="rule-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={isSaving}
                      onClick={() => loadRuleIntoEditor(rule, etag)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={readOnly || isSaving}
                      onClick={() =>
                        updateRuleMutation.mutate({
                          id: rule.id,
                          patch: { paused: !rule.paused },
                          etag,
                        })
                      }
                    >
                      {rule.paused ? "Resume" : "Pause"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <aside className="aside" aria-label={isEditing ? "Edit repeating task" : "New repeating task"}>
        <div className="card panel-card">
          <h2>{isEditing ? "Edit repeating task" : "New repeating task"}</h2>

          {conflict && (
            <ConflictBanner
              message={conflict.message}
              onReload={handleConflictReload}
              onKeepMine={handleConflictKeepMine}
              busy={isSaving}
            />
          )}

          <form className="panel-form" onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="rule-task-title">Task</label>
              <input
                id="rule-task-title"
                type="text"
                className="input"
                placeholder="Prep standup notes"
                value={title}
                disabled={readOnly || isSaving}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="rule-split">
              <div className="field rule-split-main">
                <label htmlFor="rule-frequency">Repeats</label>
                <select
                  id="rule-frequency"
                  className="input"
                  value={frequency}
                  disabled={readOnly || isSaving}
                  onChange={(e) => handleFrequencyChange(e.target.value as Frequency)}
                >
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </select>
              </div>

              <div className="field rule-split-interval">
                <label htmlFor="rule-interval">Every</label>
                <input
                  id="rule-interval"
                  type="number"
                  className="input"
                  min={1}
                  max={99}
                  value={intervalText}
                  disabled={readOnly || isSaving}
                  onChange={(e) => setIntervalText(e.target.value)}
                />
              </div>
            </div>

            {frequency === "weekly" && (
              <div className="field">
                <span className="flabel">On</span>
                <div className="weekday-group" role="group" aria-label="Days of the week">
                  {WEEKDAY_ITEMS.map((day) => {
                    const active = weekdays.includes(day.code);
                    return (
                      <button
                        key={day.code}
                        type="button"
                        className={`weekday-btn${active ? " on" : ""}`}
                        aria-pressed={active}
                        aria-label={day.full}
                        disabled={readOnly || isSaving}
                        onClick={() => toggleWeekday(day.code)}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {frequency === "monthly" && (
              <div className="field">
                <label htmlFor="rule-day-of-month">Day of month</label>
                <input
                  id="rule-day-of-month"
                  type="number"
                  className="input"
                  min={1}
                  max={31}
                  value={dayOfMonthText}
                  disabled={readOnly || isSaving}
                  onChange={(e) => setDayOfMonthText(e.target.value)}
                />
              </div>
            )}

            <div className="panel-grid">
              <div className="field">
                <label htmlFor="rule-start-date">Starts</label>
                <DateField
                  id="rule-start-date"
                  value={startDate}
                  disabled={readOnly || isSaving}
                  onChange={(v) => {
                    setStartDateTouched(true);
                    setStartDate(v);
                  }}
                />
              </div>

              <div className="field">
                <label htmlFor="rule-end-date">Ends</label>
                <DateField
                  id="rule-end-date"
                  value={endDate}
                  disabled={readOnly || isSaving}
                  onChange={setEndDate}
                />
              </div>
            </div>

            <div className="panel-grid">
              <div className="field">
                <label htmlFor="rule-project">Project</label>
                <select
                  id="rule-project"
                  className="input"
                  value={projectSlug}
                  disabled={readOnly || isSaving}
                  onChange={(e) => setProjectSlug(e.target.value)}
                >
                  <option value="">Choose a project…</option>
                  {activeProjects.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                  {projectSlug && !activeProjects.some((p) => p.slug === projectSlug) && (
                    <option value={projectSlug}>
                      {archivedSelectedProject?.name ?? projectSlug}
                    </option>
                  )}
                </select>
              </div>

              <div className="field">
                <label htmlFor="rule-initiative">Initiative</label>
                <select
                  id="rule-initiative"
                  className="input"
                  value={initiativeSlug}
                  disabled={readOnly || isSaving}
                  onChange={(e) => setInitiativeSlug(e.target.value)}
                >
                  <option value="">None</option>
                  {activeInitiatives.map((init) => (
                    <option key={init.slug} value={init.slug}>
                      {init.name}
                    </option>
                  ))}
                  {initiativeSlug && !activeInitiatives.some((i) => i.slug === initiativeSlug) && (
                    <option value={initiativeSlug}>
                      {archivedSelectedInitiative?.name ?? initiativeSlug}
                    </option>
                  )}
                </select>
              </div>
            </div>

            <div className="rule-split">
              <div className="field rule-split-main">
                <label htmlFor="rule-priority">Priority</label>
                <select
                  id="rule-priority"
                  className="input"
                  value={priority}
                  disabled={readOnly || isSaving}
                  onChange={(e) => setPriority(e.target.value as Priority)}
                >
                  <option value="later">Later</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                </select>
              </div>

              <div className="field">
                <label id="rule-risk-label">Risk</label>
                <div className="switch-row">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={risk}
                    aria-labelledby="rule-risk-label"
                    className={`toggle${risk ? " on" : ""}`}
                    disabled={readOnly || isSaving}
                    onClick={() => setRisk((prev) => !prev)}
                  />
                  <span className="small">{risk ? "Flagged" : "Not flagged"}</span>
                </div>
              </div>
            </div>

            {peopleOptions.length > 0 && (
              <fieldset className="checkbox-fieldset">
                <legend className="flabel">People</legend>
                <div className="checkbox-grid">
                  {peopleOptions.map((person) => (
                    <label key={person.slug} className="checkbox-item">
                      <input
                        type="checkbox"
                        checked={selectedPeople.includes(person.slug)}
                        disabled={readOnly || isSaving}
                        onChange={() => togglePerson(person.slug)}
                      />
                      <span>{person.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="preview-card" aria-live="polite">
              <span className="preview-label">Preview</span>
              <span className="preview-text">{previewDescription}</span>
              {(startDate || endDate) && (
                <span className="preview-meta">
                  {startDate && isValidCalendarDate(startDate)
                    ? `Starts ${formatShortDayDate(startDate)}`
                    : ""}
                  {startDate &&
                  isValidCalendarDate(startDate) &&
                  endDate &&
                  isValidCalendarDate(endDate)
                    ? " · "
                    : ""}
                  {endDate && isValidCalendarDate(endDate)
                    ? `Ends ${formatShortDayDate(endDate)}`
                    : ""}
                </span>
              )}
            </div>

            {formError && (
              <div className="err" role="alert">
                {formError}
              </div>
            )}

            <div className="panel-actions">
              <button type="submit" className="btn pri-b" disabled={readOnly || isSaving}>
                {isSaving ? "Saving…" : "Save repeating task"}
              </button>
              {isEditing && (
                <button
                  type="button"
                  className="btn"
                  disabled={isSaving}
                  onClick={() => resetEditor()}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </div>
      </aside>
    </main>
  );
}
