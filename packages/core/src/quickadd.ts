import {
  RESERVED_SLUGS,
  SLUG_MAX,
  SLUG_RE,
  addDays,
  isValidDate,
  weekdayIndex,
} from "./common.ts";
import type { Initiative, Person, Priority, Project } from "./types.ts";

export interface QuickAddContext {
  today: string;
  people: Person[];
  projects: Project[];
  initiatives: Initiative[];
}

export type QuickAddChipKind =
  | "risk"
  | "blocked"
  | "priority"
  | "project"
  | "initiative"
  | "person"
  | "waitingOn"
  | "due";

export interface QuickAddChip {
  kind: QuickAddChipKind;
  token: string;
  label: string;
  value: string;
}

export type QuickAddWarningCode =
  | "unknown_tag"
  | "unknown_person"
  | "repeat_phrase"
  | "empty_title"
  | "title_too_long";

export interface QuickAddWarning {
  code: QuickAddWarningCode;
  token?: string;
  message: string;
}

export interface QuickAddChoiceOption {
  kind: "project" | "initiative" | "person";
  slug: string;
  name: string;
  detail?: string;
}

export interface QuickAddChoice {
  key: string;
  token: string;
  target: "person" | "waitingOn" | "tag";
  reason: "ambiguous_person" | "ambiguous_tag" | "unknown_person";
  required: boolean;
  message: string;
  options: QuickAddChoiceOption[];
  canCreatePerson?: boolean;
  suggestedName?: string;
}

export type QuickAddChoiceResolution =
  | { action: "person"; slug: string }
  | { action: "project"; slug: string }
  | { action: "initiative"; slug: string }
  | { action: "create_person"; name: string; role?: string }
  | { action: "keep" };

export type QuickAddChoicesInput = Record<string, QuickAddChoiceResolution>;

export interface QuickAddParseResult {
  valid: boolean;
  title: string;
  due?: string;
  project?: string;
  initiative?: string;
  people: string[];
  waitingOn?: string;
  risk: boolean;
  blocked: boolean;
  priority: Priority;
  choicesNeeded: QuickAddChoice[];
  warnings: QuickAddWarning[];
  tokens: QuickAddChip[];
}

export interface PlannedPersonCreation {
  slug: string;
  name: string;
  role?: string;
}

export interface QuickAddParsePlan {
  result: QuickAddParseResult;
  peopleToCreate: PlannedPersonCreation[];
}

const PRIORITY_TOKENS: Record<string, Priority> = {
  "!later": "later",
  "!normal": "normal",
  "!norm": "normal",
  "!high": "high",
};

const PRIORITY_LABELS: Record<Priority, string> = {
  later: "Later",
  normal: "Normal",
  high: "High",
};

const WEEKDAY_INDEX: Record<string, number> = {
  mon: 0,
  monday: 0,
  tue: 1,
  tuesday: 1,
  wed: 2,
  wednesday: 2,
  thu: 3,
  thursday: 3,
  fri: 4,
  friday: 4,
  sat: 5,
  saturday: 5,
  sun: 6,
  sunday: 6,
};

const REPEAT_UNITS = new Set([
  "day",
  "days",
  "week",
  "weeks",
  "month",
  "months",
  "year",
  "years",
]);

const REPEAT_SINGLE_PERIODS = new Set([
  "day",
  "daily",
  "week",
  "weekly",
  "month",
  "monthly",
  "year",
  "yearly",
  "workday",
  "weekday",
  ...Object.keys(WEEKDAY_INDEX),
]);

function toHyphenatedName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

function capitalizeFromToken(raw: string): string {
  return raw
    .split(/[-_]+/)
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

/** Suggests a valid, unique, non-reserved person slug from a display name. */
export function suggestPersonSlug(name: string, existingSlugs: ReadonlySet<string>): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  let base = ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) base = "person";
  if (base.length > SLUG_MAX) {
    base = base.slice(0, SLUG_MAX).replace(/-+$/g, "") || "person";
  }

  if (!existingSlugs.has(base) && !RESERVED_SLUGS.has(base) && SLUG_RE.test(base)) {
    return base;
  }

  let n = RESERVED_SLUGS.has(base) ? 1 : 2;
  for (;;) {
    const suffix = `-${n}`;
    const stem = base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, "") || "person";
    const candidate = `${stem}${suffix}`;
    if (!existingSlugs.has(candidate) && !RESERVED_SLUGS.has(candidate) && SLUG_RE.test(candidate)) {
      return candidate;
    }
    n++;
  }
}

function nextWeekdayAfter(today: string, targetWeekdayIdx: number): string {
  const diff = (targetWeekdayIdx - weekdayIndex(today) + 7) % 7 || 7;
  return addDays(today, diff);
}

function formatDueLabel(due: string, today: string): string {
  if (due === today) return "Today";
  if (due === addDays(today, 1)) return "Tomorrow";
  return due;
}

function matchPeople(query: string, people: readonly Person[]): Person[] {
  const matches: Person[] = [];
  for (const person of people) {
    const slugMatch = person.slug.toLowerCase() === query;
    const fullMatch = toHyphenatedName(person.name) === query;
    const firstWord = person.name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    const firstMatch = firstWord.length > 0 && firstWord === query;
    if (slugMatch || fullMatch || firstMatch) {
      matches.push(person);
    }
  }
  return matches;
}

function upsertChip(chips: QuickAddChip[], next: QuickAddChip, replaceSameKind: boolean): void {
  if (replaceSameKind) {
    const idx = chips.findIndex((c) => c.kind === next.kind);
    if (idx !== -1) {
      chips[idx] = next;
      return;
    }
  } else if (chips.some((c) => c.kind === next.kind && c.value === next.value)) {
    return;
  }
  chips.push(next);
}

function detectRepeatPhraseLength(words: readonly string[], i: number): number {
  if (words[i].toLowerCase() !== "every") return 0;
  const w1 = words[i + 1]?.toLowerCase();
  if (!w1) return 0;

  if (/^\d+$/.test(w1)) {
    const w2 = words[i + 2]?.toLowerCase();
    if (w2 && REPEAT_UNITS.has(w2)) return 3;
    return 0;
  }

  if (w1 === "other") {
    const w2 = words[i + 2]?.toLowerCase();
    if (w2 && REPEAT_SINGLE_PERIODS.has(w2)) return 3;
    return 0;
  }

  if (REPEAT_SINGLE_PERIODS.has(w1)) return 2;
  return 0;
}

/**
 * Parses quick-add text into structured task fields, display chips, warnings,
 * and pending disambiguation/creation choices without mutating disk state.
 */
export function parseQuickAddWithCreations(
  text: string,
  context: QuickAddContext,
  choices?: QuickAddChoicesInput,
): QuickAddParsePlan {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      result: {
        valid: false,
        title: "",
        people: [],
        risk: false,
        blocked: false,
        priority: "normal",
        choicesNeeded: [],
        warnings: [{ code: "empty_title", message: "Task title cannot be empty." }],
        tokens: [],
      },
      peopleToCreate: [],
    };
  }

  const words = trimmed.split(/\s+/);
  const titleWords: string[] = [];
  const people: string[] = [];
  const chips: QuickAddChip[] = [];
  const choicesNeeded: QuickAddChoice[] = [];
  const warnings: QuickAddWarning[] = [];
  const peopleToCreate: PlannedPersonCreation[] = [];

  const existingSlugs = new Set(context.people.map((p) => p.slug));
  const plannedPeopleByKey = new Map<string, PlannedPersonCreation>();
  const seenChoiceKeys = new Set<string>();

  let due: string | undefined;
  let project: string | undefined;
  let initiative: string | undefined;
  let waitingOn: string | undefined;
  let risk = false;
  let blocked = false;
  let priority: Priority = "normal";

  const addChoiceOnce = (choice: QuickAddChoice) => {
    if (seenChoiceKeys.has(choice.key)) return;
    seenChoiceKeys.add(choice.key);
    choicesNeeded.push(choice);
  };

  const resolvePersonBySlug = (slug: string): { slug: string; name: string } | undefined => {
    const existing = context.people.find((p) => p.slug === slug);
    if (existing) return { slug: existing.slug, name: existing.name };
    for (const planned of peopleToCreate) {
      if (planned.slug === slug) return { slug: planned.slug, name: planned.name };
    }
    return undefined;
  };

  const applyCreatePerson = (
    choiceKey: string,
    name: string,
    role: string | undefined,
  ): PlannedPersonCreation | undefined => {
    const cleanName = name.trim();
    if (!cleanName) return undefined;
    const existingPlanned = plannedPeopleByKey.get(choiceKey);
    if (existingPlanned) return existingPlanned;

    const slug = suggestPersonSlug(cleanName, existingSlugs);
    existingSlugs.add(slug);
    const created: PlannedPersonCreation = {
      slug,
      name: cleanName,
      ...(role !== undefined && role.trim().length > 0 ? { role: role.trim() } : {}),
    };
    plannedPeopleByKey.set(choiceKey, created);
    peopleToCreate.push(created);
    return created;
  };

  const handlePersonRef = (rawToken: string, rawName: string, isWaiting: boolean): void => {
    const query = rawName.toLowerCase();
    const key = isWaiting ? `waiting:@${query}` : `@${query}`;
    const resolution = isWaiting
      ? (choices?.[key] ?? choices?.[rawToken] ?? choices?.[`@${query}`])
      : (choices?.[key] ?? choices?.[rawToken]);

    const applyResolvedPerson = (slug: string, name: string) => {
      if (isWaiting) {
        waitingOn = slug;
        upsertChip(
          chips,
          { kind: "waitingOn", token: rawToken, label: `Waiting: ${name}`, value: slug },
          true,
        );
      } else {
        if (!people.includes(slug)) people.push(slug);
        titleWords.push(name);
        upsertChip(chips, { kind: "person", token: rawToken, label: name, value: slug }, false);
      }
    };

    if (resolution) {
      if (resolution.action === "keep") {
        titleWords.push(rawToken);
        return;
      }
      if (resolution.action === "create_person") {
        const created = applyCreatePerson(key, resolution.name, resolution.role);
        if (created) {
          applyResolvedPerson(created.slug, created.name);
          return;
        }
      }
      if (resolution.action === "person") {
        const found = resolvePersonBySlug(resolution.slug);
        if (found) {
          applyResolvedPerson(found.slug, found.name);
          return;
        }
      }
    }

    const matches = matchPeople(query, context.people);
    if (matches.length === 1) {
      applyResolvedPerson(matches[0].slug, matches[0].name);
      return;
    }

    titleWords.push(rawToken);

    if (matches.length > 1) {
      addChoiceOnce({
        key,
        token: rawToken,
        target: isWaiting ? "waitingOn" : "person",
        reason: "ambiguous_person",
        required: true,
        message: `@${rawName} matches multiple people. Choose one.`,
        options: matches.map((p) => ({
          kind: "person",
          slug: p.slug,
          name: p.name,
          ...(p.role !== undefined ? { detail: p.role } : {}),
        })),
      });
      return;
    }

    warnings.push({
      code: "unknown_person",
      token: rawToken,
      message: `@${rawName} is not in People`,
    });
    addChoiceOnce({
      key,
      token: rawToken,
      target: isWaiting ? "waitingOn" : "person",
      reason: "unknown_person",
      required: false,
      message: `@${rawName} is not in People`,
      options: [],
      canCreatePerson: true,
      suggestedName: capitalizeFromToken(rawName),
    });
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const lower = word.toLowerCase();

    // 1. Repeat phrases (e.g. "every monday", "every day", "every 2 weeks")
    const repeatLen = detectRepeatPhraseLength(words, i);
    if (repeatLen > 0) {
      const phrase = words.slice(i, i + repeatLen).join(" ");
      for (let k = 0; k < repeatLen; k++) titleWords.push(words[i + k]);
      warnings.push({
        code: "repeat_phrase",
        token: phrase,
        message: `Repeats like "${phrase}" are not parsed here; set them on the Recurring screen.`,
      });
      i += repeatLen - 1;
      continue;
    }

    // 2. Multi-word due dates: "in N days|weeks" and "next week"
    if (lower === "in" && i + 2 < words.length && /^\d+$/.test(words[i + 1])) {
      const n = Number(words[i + 1]);
      const unit = words[i + 2].toLowerCase();
      if (
        Number.isInteger(n) &&
        n >= 0 &&
        n <= 36500 &&
        (unit === "day" || unit === "days" || unit === "week" || unit === "weeks")
      ) {
        const offset = unit.startsWith("week") ? n * 7 : n;
        const rawPhrase = words.slice(i, i + 3).join(" ");
        due = addDays(context.today, offset);
        upsertChip(
          chips,
          { kind: "due", token: rawPhrase, label: formatDueLabel(due, context.today), value: due },
          true,
        );
        i += 2;
        continue;
      }
    }

    if (lower === "next" && i + 1 < words.length && words[i + 1].toLowerCase() === "week") {
      const rawPhrase = `${word} ${words[i + 1]}`;
      due = nextWeekdayAfter(context.today, 0);
      upsertChip(
        chips,
        { kind: "due", token: rawPhrase, label: formatDueLabel(due, context.today), value: due },
        true,
      );
      i += 1;
      continue;
    }

    // 3. #risk
    if (lower === "#risk") {
      risk = true;
      upsertChip(chips, { kind: "risk", token: word, label: "Risk", value: "true" }, true);
      continue;
    }

    // 3b. #blocked
    if (lower === "#blocked") {
      blocked = true;
      upsertChip(chips, { kind: "blocked", token: word, label: "Blocked", value: "true" }, true);
      continue;
    }

    // 4. !priority
    if (lower in PRIORITY_TOKENS) {
      priority = PRIORITY_TOKENS[lower];
      upsertChip(
        chips,
        { kind: "priority", token: word, label: PRIORITY_LABELS[priority], value: priority },
        true,
      );
      continue;
    }

    // 5. waiting:@name
    if (lower.startsWith("waiting:@") && word.length > "waiting:@".length) {
      handlePersonRef(word, word.slice("waiting:@".length), true);
      continue;
    }

    // 6. @name
    if (word.startsWith("@") && word.length > 1) {
      handlePersonRef(word, word.slice(1), false);
      continue;
    }

    // 7. #name (project or initiative)
    if (word.startsWith("#") && word.length > 1) {
      const rawName = word.slice(1);
      const query = rawName.toLowerCase();
      const key = `#${query}`;
      const resolution = choices?.[key] ?? choices?.[word];

      const applyProject = (proj: Project) => {
        project = proj.slug;
        upsertChip(
          chips,
          { kind: "project", token: word, label: proj.name, value: proj.slug },
          true,
        );
      };

      const applyInitiative = (init: Initiative) => {
        initiative = init.slug;
        upsertChip(
          chips,
          { kind: "initiative", token: word, label: init.name, value: init.slug },
          true,
        );
      };

      if (resolution) {
        if (resolution.action === "keep") {
          titleWords.push(word);
          continue;
        }
        if (resolution.action === "project") {
          const proj = context.projects.find((p) => p.slug === resolution.slug);
          if (proj) {
            applyProject(proj);
            continue;
          }
        }
        if (resolution.action === "initiative") {
          const init = context.initiatives.find((x) => x.slug === resolution.slug);
          if (init) {
            applyInitiative(init);
            continue;
          }
        }
      }

      const matchedProjects = context.projects.filter(
        (p) => p.slug.toLowerCase() === query || toHyphenatedName(p.name) === query,
      );
      const matchedInitiatives = context.initiatives.filter(
        (x) => x.slug.toLowerCase() === query || toHyphenatedName(x.name) === query,
      );
      const totalMatches = matchedProjects.length + matchedInitiatives.length;

      if (totalMatches === 1) {
        if (matchedProjects.length === 1) {
          applyProject(matchedProjects[0]);
        } else {
          applyInitiative(matchedInitiatives[0]);
        }
        continue;
      }

      titleWords.push(word);

      if (totalMatches > 1) {
        const options: QuickAddChoiceOption[] = [
          ...matchedProjects.map((p) => ({
            kind: "project" as const,
            slug: p.slug,
            name: p.name,
            detail: "Project",
          })),
          ...matchedInitiatives.map((x) => ({
            kind: "initiative" as const,
            slug: x.slug,
            name: x.name,
            detail: "Initiative",
          })),
        ];
        addChoiceOnce({
          key,
          token: word,
          target: "tag",
          reason: "ambiguous_tag",
          required: true,
          message: `${word} matches multiple items. Choose a project or initiative.`,
          options,
        });
      } else {
        warnings.push({
          code: "unknown_tag",
          token: word,
          message: `Unknown tag ${word}`,
        });
      }
      continue;
    }

    // 8. Single-word due dates
    if (lower === "today") {
      due = context.today;
      upsertChip(
        chips,
        { kind: "due", token: word, label: formatDueLabel(due, context.today), value: due },
        true,
      );
      continue;
    }

    if (lower === "tomorrow") {
      due = addDays(context.today, 1);
      upsertChip(
        chips,
        { kind: "due", token: word, label: formatDueLabel(due, context.today), value: due },
        true,
      );
      continue;
    }

    if (lower in WEEKDAY_INDEX) {
      due = nextWeekdayAfter(context.today, WEEKDAY_INDEX[lower]);
      upsertChip(
        chips,
        { kind: "due", token: word, label: formatDueLabel(due, context.today), value: due },
        true,
      );
      continue;
    }

    if (isValidDate(word)) {
      due = word;
      upsertChip(
        chips,
        { kind: "due", token: word, label: formatDueLabel(due, context.today), value: due },
        true,
      );
      continue;
    }

    // 9. Plain title word
    titleWords.push(word);
  }

  const title = titleWords.join(" ").trim();
  let valid = true;
  if (title.length === 0) {
    valid = false;
    warnings.push({ code: "empty_title", message: "Task title cannot be empty." });
  } else if (title.length > 200) {
    valid = false;
    warnings.push({
      code: "title_too_long",
      message: "Task title must be 200 characters or fewer.",
    });
  }

  const result: QuickAddParseResult = {
    valid,
    title,
    ...(due !== undefined ? { due } : {}),
    ...(project !== undefined ? { project } : {}),
    ...(initiative !== undefined ? { initiative } : {}),
    people,
    ...(waitingOn !== undefined ? { waitingOn } : {}),
    risk,
    blocked,
    priority,
    choicesNeeded,
    warnings,
    tokens: chips,
  };

  return { result, peopleToCreate };
}

/** Pure quick-add parser implementing SKILL.md section 5A. */
export function parseQuickAdd(
  text: string,
  context: QuickAddContext,
  choices?: QuickAddChoicesInput,
): QuickAddParseResult {
  return parseQuickAddWithCreations(text, context, choices).result;
}
