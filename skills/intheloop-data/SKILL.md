---
name: intheloop-data
description: Read, add or change InTheLoop data by editing the JSON and Markdown files in an InTheLoop data folder, then validating them. Covers tasks, task notes, blockers, people, initiatives, projects, repeat rules, day state, day logs and the day template. Use when the user asks Claude to add or update a task, flag or unblock a task, write in a day log, check or fix the data folder, or run the repeat scheduler for InTheLoop.
---

# InTheLoop data

InTheLoop keeps everything in one data folder of small JSON and Markdown files, usually its own git repository. The desktop app watches the folder and shows your edits within a second, so editing a file is the same as using the app. This file is the data contract: sections 1 to 5A are the rules the app and these scripts enforce, and section 6 onward says how to make common changes.

## 0. Before you change anything

- Find the data folder. Ask the user if you do not know it. It contains `config.json`.
- Check that Bun is installed: run `bun --version`. If it fails, stop and tell the user. The scripts need Bun and nothing else.
- Validate first, so you know which problems were already there: `bun scripts/validate.ts <data folder>`.
- Never touch `.intheloop/`. It holds the app's private recovery files.- Never run git commands unless the user asks. Git is the user's history tool.
- Use only the people's names and content the user gives you. Do not invent people or tasks.

## 1. Folder layout

```text
<data folder>/
  config.json                         schema version, timezone, display name
  schedule.json                       day template, focus timer, notifications, workdays
  people/<slug>.json                  one file per person
  initiatives/<slug>.json             one file per initiative
  projects/<slug>.json                one file per project
  tasks/<task id>.json                one file per task
  tasks/<task id>.md                  optional Markdown notes for that task
  rules/<rule id>.json                repeat rules
  journal/YYYY/MM/DD/day-state.json   focus sessions and shutdown ritual progress
  journal/YYYY/MM/DD/day-log.md    breadcrumbs and loose thoughts
  .gitattributes                      *.json and *.md use LF line endings
  .gitignore                          ignores .intheloop/
  .intheloop/                         app-private; never edit
```

A missing folder means no items of that kind; it is not an error. Files the app does not know about in the root are ignored.

## 2. File rules

- **Canonical JSON.** UTF-8 without a byte-order mark, 2-space indent, keys sorted alphabetically at every level, arrays one item per line, LF line endings, exactly one trailing newline, non-ASCII written as is. `bun scripts/canon.ts <file or folder>` rewrites files this way. Write files in this form so git diffs stay small.
- **Ids never change.** Tasks `t-xxxxxx`, rules `r-xxxxxx`, with 6 characters from `a-z0-9`. Get a fresh one with `bun scripts/common.ts new-id task <data folder>`. The file name is the id plus `.json` and must match the `id` field.
- **Slugs.** People, initiatives and projects use a slug: lowercase letters, digits and single hyphens, at most 40 characters, such as `anna-k`. The file name is the slug plus `.json`. Renaming changes `name` only; the slug stays. The slugs `risk` and `blocked` are reserved.
- **Time.** Timestamps (`createdAt`, `completedAt`, `updatedAt`) are UTC with seconds and a `Z`: `2026-11-24T09:30:00Z`. Get the current one with `bun scripts/common.ts now`. Dates (`due`, `startDate`, day folders) are calendar dates `YYYY-MM-DD` in the timezone from `config.json`; `bun scripts/common.ts today <data folder>` prints today. Times of day in `schedule.json` are `HH:MM`, 24-hour, local.
- **No nulls.** Leave an optional key out instead of writing `null`.
- **Unknown keys are kept.** The app keeps keys it does not know when it saves, and the validator lists them as warnings. Do not add keys to work around a missing feature; ask the user.
- **Nothing derived is stored.** Counts, overdue flags, Triage membership, My Day, initiative roll-ups, filters, and the next repeat date are computed. Never write them into files.
- **Archive, do not delete.** Archive people, projects, initiatives and completed tasks with `"archived": true`. Unblock tasks by removing `"blocked"`. A project can only be archived when it has no open tasks (all tasks are `done` or none). Delete a file only when the user explicitly asks; deleting a person also means removing its slug from every task and rule that uses it, a project that still has open tasks or repeat rules cannot be deleted (deleting a project with only `done` tasks also deletes those done tasks, their `.md` notes, and their `dependsOn` references), and deleting a task also removes `tasks/<id>.md` if present and removes its id from any other task's `dependsOn` list.
- **Read-only fields.** Never change `id`, `slug`, `createdAt`, `recurringId` or `source` after creation. Only the scheduler writes `lastGeneratedFor`.

## 3. Item files

### config.json

`config.json`

```json
{
  "displayName": "Alex",
  "schemaVersion": 1,
  "timezone": "Europe/London"
}
```

`schemaVersion` (required) is `1`. A higher number means a newer app wrote the folder: stop and tell the user. `timezone` (required) is an IANA name. `displayName` (optional) is the name used in greetings.

### schedule.json

`schedule.json`

```json
{
  "blocks": [
    {
      "end": "11:30",
      "name": "Deep work",
      "notify": true,
      "start": "09:00",
      "type": "deep_work"
    },
    {
      "end": "12:00",
      "name": "Inbox and messages",
      "notify": true,
      "start": "11:30",
      "type": "communication"
    },
    {
      "end": "12:45",
      "name": "Lunch",
      "notify": true,
      "start": "12:00",
      "type": "break"
    },
    {
      "end": "15:30",
      "name": "Deep work",
      "notify": true,
      "start": "12:45",
      "type": "deep_work"
    },
    {
      "end": "16:30",
      "name": "1:1s and unblocking",
      "notify": true,
      "start": "15:30",
      "type": "communication"
    },
    {
      "end": "17:00",
      "name": "Shutdown ritual",
      "notify": true,
      "start": "16:45",
      "type": "shutdown"
    }
  ],
  "focusTimer": {
    "focusMinutes": 25,
    "longBreakAfter": 4,
    "longBreakMinutes": 15,
    "shortBreakMinutes": 5
  },
  "notifications": {
    "enabled": true,
    "openShutdownRitual": true,
    "sound": true
  },
  "workdays": [
    "mon",
    "tue",
    "wed",
    "thu",
    "fri"
  ]
}
```

- `blocks`: each needs `name` (1 to 60 characters), `type` (`deep_work`, `communication`, `break`, `shutdown`, `custom`), `start` and `end` (`HH:MM`, end after start, same day) and `notify`. Blocks may touch but must not overlap. At most one block has type `shutdown`; the shutdown ritual opens when it starts. Order in the file does not matter.
- `focusTimer`: `focusMinutes` 1 to 180, `shortBreakMinutes` 1 to 60, `longBreakMinutes` 1 to 120, `longBreakAfter` 1 to 12 sessions.
- `notifications`: `enabled`, `sound` and `openShutdownRitual`, all true or false.
- `workdays`: distinct days from `mon tue wed thu fri sat sun`. Blocks apply only on workdays.

### People, initiatives and projects

`people/anna-m.json`

```json
{
  "color": "blue",
  "createdAt": "2026-10-01T09:00:00Z",
  "name": "Anna Meyer",
  "notes": "# Harbour Café\n\n- Prefers email over calls\n- Opens at **07:00**, best to reach her before the rush\n",
  "role": "Harbour Café, client contact",
  "slug": "anna-m"
}
```

Person: `slug`, `name` (1 to 80 characters) and `createdAt` are required; `role` (up to 120 characters, the role or context, such as a company), `notes` (free-form Markdown, up to 20000 characters, stored inside the person's JSON file; leave the key out when empty), `color` (one of `blue`, `orange`, `green`, `purple`, `teal`, `pink`, `gray`, or a lowercase 6-digit hex color `#rrggbb`), and `archived` are optional. Two people may share a name; their slugs differ.

`initiatives/website-relaunch.json`

```json
{
  "active": true,
  "color": "blue",
  "createdAt": "2026-10-01T09:00:00Z",
  "description": "New site live before the January campaign.",
  "due": "2027-01-15",
  "name": "Website relaunch",
  "slug": "website-relaunch"
}
```

Initiative: `slug`, `name`, `active` (boolean: `true` when underway, `false` when in planning stage; defaults to `true` on create) and `createdAt` are required; optional `description` (up to 500 characters), `color` (one of `blue`, `orange`, `green`, `purple`, `teal`, `pink`, `gray`, or a lowercase 6-digit hex color `#rrggbb`), `due` (`YYYY-MM-DD`) and `archived`.

`projects/website.json`

```json
{
  "color": "blue",
  "createdAt": "2026-10-01T09:00:00Z",
  "name": "Website relaunch",
  "slug": "website"
}
```

Project: `slug`, `name`, `createdAt`; optional `color` (`blue orange green purple teal pink gray` or a lowercase 6-digit hex color `#rrggbb`) and `archived`. A project has no initiative; initiatives are set on tasks.

A task's `project` is optional. An open task with no project is in Triage (derived, never stored), whatever its initiative, people or waitingOn. Every repeat rule template must have a project; a rule file with no `project` is a problem (rule `no-project`): the app lists it on the Problems screen and offers to assign one, and it is not loaded until it has one.

### Tasks

`tasks/t-k3j9x2.json`

```json
{
  "createdAt": "2026-11-24T17:01:00Z",
  "due": "2026-11-25",
  "external": {
    "key": "WEB-142",
    "provider": "jira",
    "url": "https://example.atlassian.net/browse/WEB-142"
  },
  "id": "t-k3j9x2",
  "initiative": "website-relaunch",
  "links": [
    {
      "label": "Checkout rounding spec",
      "url": "https://example.atlassian.net/wiki/spaces/ENG/pages/1042"
    }
  ],
  "people": [
    "sam"
  ],
  "priority": "high",
  "project": "website",
  "rank": "n",
  "risk": true,
  "source": {
    "date": "2026-11-24",
    "kind": "day_log"
  },
  "status": "in_progress",
  "subtasks": [
    {
      "done": true,
      "title": "Write failing test"
    },
    {
      "done": false,
      "title": "Fix rounding"
    },
    {
      "done": false,
      "title": "Release hotfix"
    }
  ],
  "title": "Fix rounding bug in applyCoupon"
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `id` | yes | `t-` and 6 characters; matches the file name |
| `title` | yes | 1 to 200 characters, one line |
| `status` | yes | `todo`, `in_progress` or `done` |
| `priority` | yes | `later`, `normal` or `high`; use `normal` when unsure |
| `risk` | yes | `true` flags a risk: listed first and reviewed in the shutdown ritual |
| `blocked` | no | `true` when the task is blocked; leave the key out when not blocked |
| `archived` | no | `true` to hide a completed task from active views; only allowed when `status` is `done`, leave the key out otherwise |
| `rank` | yes | order within the status column: lowercase letters, not ending in `a`; `bun scripts/common.ts rank-end <data folder> <status>` gives one for the end of a column |
| `people` | yes | person slugs involved, may be empty |
| `subtasks` | yes | list of `{"done": false, "title": "..."}`, may be empty |
| `createdAt` | yes | UTC timestamp |
| `due` | no | calendar date |
| `dependsOn` | no | list of prerequisite task ids (`t-xxxxxx`), no duplicates, no self-reference, no circular chains; leave the key out when empty |
| `external` | no | 1:1 external ticket reference `{provider, key, url}`: `provider` is a lowercase slug (e.g. `jira`, `github`), `key` is 1 to 64 single-line characters, `url` is a valid `https:` URL; leave the key out when unset |
| `links` | no | list of generic reference links `{url, label?}`: `url` is a valid `https:` URL (no duplicates), optional `label` is 1 to 120 single-line characters; leave the key out when empty |
| `project` | no | project slug; leave the key out when unset (the task is then in Triage, even if it has an initiative, people or waitingOn) |
| `initiative` | no | initiative slug; a label, at most one per task, independent of the project |
| `waitingOn` | no | person slug; the task then shows under "Waiting on others" |
| `completedAt` | only when done | UTC timestamp; required when `status` is `done` and not allowed otherwise |
| `recurringId` | no | the repeat rule that created the task |
| `source` | no | `{"date": "YYYY-MM-DD", "kind": "day_log"}`; set on tasks that older versions promoted from a day log, still valid, never set by the app now |


A blocked task includes `"blocked": true`:

`tasks/t-f3g8sj.json`

```json
{
  "blocked": true,
  "createdAt": "2026-11-10T09:00:00Z",
  "due": "2026-11-25",
  "id": "t-f3g8sj",
  "initiative": "website-relaunch",
  "people": [
    "priya"
  ],
  "priority": "normal",
  "project": "website",
  "rank": "n",
  "risk": false,
  "status": "in_progress",
  "subtasks": [],
  "title": "Footer redesign"
}
```

Task notes live in `tasks/<task id>.md`, plain Markdown, created when first needed:

`tasks/t-k3j9x2.md`

```markdown
# What we know
- Fails only for 15% coupons on totals ending in .x5
- Started after the currency library upgrade (PR #398)

# Next steps
- [x] Reproduce in a unit test
- [ ] Switch to banker's rounding #risk
- [ ] Ask @sam to review
```

### Repeat rules

`rules/r-s7d3nq.json`

```json
{
  "createdAt": "2026-11-01T12:00:00Z",
  "frequency": "weekly",
  "id": "r-s7d3nq",
  "interval": 1,
  "lastGeneratedFor": "2026-11-23",
  "paused": false,
  "startDate": "2026-11-02",
  "task": {
    "initiative": "q1-planning",
    "people": [],
    "priority": "later",
    "project": "q1",
    "risk": false,
    "title": "Prep standup notes"
  },
  "weekdays": [
    "mon",
    "thu"
  ]
}
```

`task` is the template for each generated task: `title`, `priority`, `risk`, `people`, `project` and optional `initiative`. `frequency` is `daily`, `weekly` or `monthly`; `interval` is 1 to 99. Weekly rules need `weekdays`; monthly rules need `dayOfMonth` (1 to 31). `startDate` is required; `endDate` is optional. `paused` is required. `lastGeneratedFor` is written by the scheduler only.

### Day folders

Each day has its own folder, `journal/YYYY/MM/DD/`, holding up to two files. Both are optional. (The folder keeps its name from the earlier Journal feature; the app no longer has a Journal screen or standup files. A `journal.json` left in a day folder is ignored by the app and the validator without any warning; leave it alone or delete it.)

`journal/2026/11/24/day-state.json`

```json
{
  "date": "2026-11-24",
  "focus": {
    "completed": 4
  },
  "shutdown": {
    "checklist": {
      "breadcrumbs": true,
      "dayLog": true,
      "reviewRisks": true
    },
    "completedAt": "2026-11-24T17:04:00Z",
    "promptedAt": "2026-11-24T16:45:00Z",
    "reviewed": [
      "t-h8c2mw",
      "t-q2l5yx"
    ],
    "step": 3
  },
  "updatedAt": "2026-11-24T17:03:00Z"
}
```

`day-state.json` records focus sessions and the shutdown ritual. `focus.completed` counts finished focus sessions. `focus.session`, present only while a timer is running or paused, is `{"phase": "focus" | "short_break" | "long_break", "startedAt": ..., "endsAt": ...}` when running or `{..., "pausedRemainingSeconds": n}` instead of `endsAt` when paused. `shutdown.checklist` has `reviewRisks`, `dayLog` and `breadcrumbs`; `step` is the wizard step 1 to 3; `promptedAt` is when the app opened the ritual; `completedAt` is when the workday was closed; `reviewed` lists task ids. Files written by older versions may also have `checklist.promoteTasks`, a `promoted` list and `step` 4; they stay valid and the app ignores them. Leave this file to the app unless the user asks.

`journal/2026/11/24/day-log.md`

```markdown
# Day log – 2026-11-24

## Breadcrumbs for next day
- Start in checkout.spec.ts: applyCoupon() fails on rounding
- PR #412 needs one more review from @sam

## Loose thoughts
- Ask Maya whether the hero line can drop "effortless"
```

`day-log.md` is free Markdown with a `# Daily sync` paragraph (three blank lines to write in) and two conventional sections, created from this template. Older files without `# Daily sync` stay valid:

```markdown
# Day log – YYYY-MM-DD

# Daily sync



## Breadcrumbs for next day
- 

## Loose thoughts
- 
```

- **Breadcrumbs** are the list items under the heading that starts with `## Breadcrumbs`. The next day's My Day shows them. "Next day" means the next workday (Monday after a Friday). Older files that say `## Breadcrumbs for tomorrow` stay valid and are read the same way.
- Older files may have a `## Task candidates` section, `- [ ]` lines and `<!-- t-xxxxxx -->` markers. They are plain Markdown now: the app no longer reads them, promotes them or checks them.

## 4. Rules beyond the schema

- Setting `status` to `done` sets `completedAt`; leaving `done` removes `completedAt` and `archived`.
- `archived: true` on a task is only allowed when `status` is `done`.
- Every slug or id a file refers to must exist (archived items count). The only exception is `recurringId`, whose rule may have been deleted; that is a warning.
- Day folders must be real dates, and `date` inside `day-state.json` must match the folder.
- An invalid file is left out by the app, which keeps running and lists it under Problems. Formatting-only problems (CRLF, key order) and unknown keys are warnings: the file still loads.

## 5. Repeat rules

- The scheduler runs at app start, when the local date changes, when the window regains focus, and on demand: `bun scripts/schedule.ts <data folder>` (a dry run; add `--write` to apply).
- Each run creates at most one task per rule: for the most recent occurrence on or before today, unless `lastGeneratedFor` is already that date. Missed occurrences are skipped, never backfilled.
- If a task with that `recurringId` and `due` already exists, the run only updates `lastGeneratedFor`. A second run on the same day creates nothing.
- Occurrences: **daily** every `interval` days from `startDate`. **Weekly** on the listed weekdays in every `interval`-th week, counting weeks from the Monday of `startDate`'s week, never before `startDate`. **Monthly** on `dayOfMonth` in every `interval`-th month from `startDate`'s month; when the month is shorter, on its last day. Nothing after `endDate`.
- A generated task copies the template, has `status` `todo`, `due` set to the occurrence, `recurringId` set to the rule, and a rank at the end of the To do column.
- Repeat-after-completion and rules such as "first Monday of the month" are not supported.

## 5A. Quick-add grammar

Quick add uses this grammar. Tokens are separated by spaces; keywords are not case-sensitive.

| Token | Meaning |
| --- | --- |
| `#risk` | sets `risk: true` |
| `#blocked` | sets `blocked: true` |
| `!later` `!normal` `!high` (also `!norm`) | sets `priority` |
| `#name` | project or initiative whose slug is `name`, or whose name in lowercase with spaces as hyphens is `name`. If both a project and an initiative match, the user chooses. |
| `@name` | adds a person to `people`: matches a slug, a whole name in lowercase with spaces as hyphens, or a first name. One match links it; several matches ask the user; none offers to create the person. Never guess. |
| `waiting:@name` | sets `waitingOn` |
| `today`, `tomorrow` | due date |
| `mon` to `sun`, `monday` to `sunday` | the next such day after today (a week ahead when today is that day) |
| `in N days`, `in N weeks` | today plus N days or weeks |
| `next week` | the coming Monday |
| `YYYY-MM-DD` | that date |

Whatever is left becomes the title. Unknown `#` and `@` names stay in the title until the user resolves them; they are never created silently. Phrases such as `every monday` are not parsed; repeats are set on the Recurring screen.

## 6. Recipes

### Add a task

1. `bun scripts/common.ts new-id task <data folder>` for the id, `bun scripts/common.ts rank-end <data folder> todo` for the rank, `bun scripts/common.ts now` for `createdAt`.
2. Check every slug you use exists (`people/`, `projects/`, `initiatives/`). If a person or project is missing, ask the user before creating it.
3. Write `tasks/<id>.json` with `status: "todo"`, all required fields, keys sorted, in canonical form. Leave `project` out if the user names none; the task then shows in Triage.
4. Validate.

### Complete or reopen a task

Set `status` to `done` and add `completedAt` (now). To reopen, set the status back and remove `completedAt`. Do not change `rank` when completing; the Done column is ordered by `completedAt`.

### Flag or unblock a task

Set `"blocked": true` on `tasks/<id>.json` when a task is blocked (optionally with `waitingOn` for who is blocking it). To unblock it, remove the `"blocked"` key.

### Add a person, project or initiative

Pick a slug that is not used yet (for example `anna-k` when there is already an `anna-m`), and write the file with `createdAt`.

### Fix formatting

`bun scripts/canon.ts <data folder>` rewrites every JSON file canonically. It changes only formatting.

## 7. Scripts

All scripts import only `node:` built-ins and run with Bun. Paths are relative to this skill's folder.

| Command | What it does |
| --- | --- |
| `bun scripts/validate.ts <data folder> [--json]` | Checks every file; prints problems; exits 1 when there are errors |
| `bun scripts/schedule.ts <data folder> [--today YYYY-MM-DD] [--write]` | Shows, or with `--write` creates, the tasks repeat rules are due to create |
| `bun scripts/canon.ts [--check] <file or folder>...` | Rewrites JSON canonically, or with `--check` only lists files that are not |
| `bun scripts/common.ts new-id <task\|rule> [data folder]` | Prints an unused id |
| `bun scripts/common.ts rank-end <data folder> <status>` | Prints a rank for the end of a status column |
| `bun scripts/common.ts today <data folder>` | Prints today's date in the folder's timezone |
| `bun scripts/common.ts now` | Prints the current UTC timestamp |

The same TypeScript files are the InTheLoop app's rules engine, so the app and these scripts always agree on what a valid file is.

## 8. After every change

Run `bun scripts/validate.ts <data folder>`. If your change caused an error, fix it or undo it before you finish, and tell the user what you changed in one or two lines.
