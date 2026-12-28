# InTheLoop

<p align="center">
  <img src="public/icon.png" alt="InTheLoop Logo" width="100" />
</p>

<h1 align="center">InTheLoop</h1>

<p align="center">
  <em>A local-first desktop app for daily tasks, focus blocks, day logs, and an end-of-day shutdown ritual — built with Electron, React, TypeScript, and Bun.</em>
</p>

---

## 🎯 Overview

<p align="center">
  <img src="public/intheloop.png" width="800" alt="InTheLoop Desktop App Screenshot" />
</p>

InTheLoop is a cross-platform, local-first desktop workspace designed to combine structured task management with active focus protection. All user data lives in a plain folder of canonical LF JSON and Markdown files validated against [skills/intheloop-data/SKILL.md](skills/intheloop-data/SKILL.md) — ready to version with Git, inspect in any editor, or collaborate on with AI agents via the bundled skill, local REST API, and MCP server.

### Why InTheLoop?

| Challenge | InTheLoop Solution |
|-----------|--------------------|
| Cloud task apps lock your data in proprietary databases | **Local-First Plain Files** — canonical JSON and Markdown files in a folder you own and can back up with Git |
| Context switching destroys deep work | **Time Guardian & Focus Timer** — day template of time blocks, live progress bar, Pomodoro timer, and privacy-safe notifications |
| Important risks get buried in long backlogs | **Risk Flags & Priority Sorting** — risks surface first in My Day, filterable with one click, and audited before shutdown |
| Workdays end abruptly with loose threads left in your head | **End-of-Day Shutdown Ritual** — 3-step guided closeout (risk audit, day log, close workday) |
| Capture friction makes you lose ideas mid-flow | **Quick Add & Triage** — parse dates, `#project`, `@person`, `#risk`, and `!priority` from plain text, with Triage for unassigned items |
| Hard to see how initiatives and tasks span across weeks | **Timeline Gantt & Day Log** — Week/Month Gantt view with Initiatives → Projects → Tasks and per-day Day Log modals |

---

## 🍏 macOS Installation Note

If macOS displays a message saying **`"InTheLoop" is damaged and can't be opened. You should move it to the Bin.`** when launching the downloaded app:

This occurs because macOS Gatekeeper flags unnotarized apps downloaded from the internet with the `com.apple.quarantine` attribute. To allow InTheLoop to run, open **Terminal** and run:

```bash
xattr -cr /Applications/InTheLoop.app
```
*(Replace `/Applications/InTheLoop.app` with the path where you saved the app if different).*

---

## ⚡ Quick Start Guide

New to InTheLoop? Here is how to get up and running in 60 seconds.

### 1. Set Up or Open a Data Folder
- On first launch, choose **Create data folder** or **Open existing folder** (or try the included sample dataset `data.example`).
- Creating a new data folder initializes canonical LF `config.json` and `schedule.json` files along with `.gitattributes` (enforcing LF line endings across OSes) and `.gitignore` (ignoring `.intheloop/`).
- Keep your personal data folder in its own separate Git repository outside this app repository. InTheLoop watches the folder with `chokidar` and live-reloads changes made by Git, text editors, or AI agents.

### 2. Capture & Triage Tasks
- Press `Ctrl/Cmd+N` to focus **Quick Add** and type naturally with tokens like `#project`, `@person`, `#risk`, `!high`, or dates.
- Unassigned tasks land in **Triage**, where you can quickly dispatch them to initiatives, projects, and people.

### 3. Work from My Day & Protect Your Focus
- **My Day** organizes open work into exclusive sections: **Overdue**, **Today**, **In progress**, **Waiting on others**, and a collapsed **Backlog**.
- Filter by **Risks only** or by **person**, and review yesterday's **breadcrumbs** in the aside panel.
- Follow your day template in the **Time Guardian bar** and run Pomodoro sessions from the sidebar **Focus Timer**.

### 4. Plan Across Initiatives, Projects & Timeline
- Switch to **Timeline** for a Week/Month Gantt overview of Initiatives, Projects, Tasks, and daily Day Log markers.
- Use **Projects** (List and Board views), **Initiatives** (wall of tasks, notes, and blockers), **Recurring** rules, and **People** to keep context organized.

### 5. Close Your Workday
- Click **End workday** (or press `Ctrl/Cmd+Shift+E`) to launch the 3-step **Shutdown Ritual**: audit risks, write your day log & breadcrumbs for the next day, and close the workday.

---

## ✨ Features

### 📋 My Day, Quick Add & Triage
- **Smart Sections**: Overdue, Today, In progress, Waiting on others, and Backlog — sorted by risk, priority, due date, and rank.
- **Quick Add Parser**: Extract `#project`, `@person`, `#risk`, `!priority`, and due dates from a single line, with interactive disambiguation for ambiguous names.
- **Triage**: New unassigned tasks are surfaced cleanly so they can be routed to initiatives and projects.
- **Multi-Workspace Support**: Switch between multiple data folders (workspaces) directly from the sidebar.

### 📅 Timeline & Daily Day Log
- **Timeline Gantt**: Read-only Week/Month view expanding Initiatives (color-coded) → Projects → Tasks, plus a Random group and `∞` markers for ongoing undated tasks.
- **Day Log Modal**: Accessible from My Day, Timeline day headers, and the Shutdown Ritual, with View/Edit modes, autosave, and ETag conflict protection.

### 🗂 Projects, Initiatives, Recurring & People
- **Projects**: Toggle between List and Board views, drag cards across columns, and attach Markdown notes, subtasks, external ticket bindings (`external`), and reference links (`links`).
- **Initiatives Wall**: Combined view of tasks, sticky notes, and blockers with summary stats and multi-facet filtering.
- **Recurring Tasks**: Daily, weekly, and monthly repeat rules with automatic scheduling on startup, day change, and window focus.
- **People**: Track collaborators with roles/contexts, handle duplicate names cleanly via slugs, and safely unlink references on delete.

### ⏱ Time Guardian, Focus Timer & Shutdown Ritual
- **Day Template**: Configure deep work, communication, break, shutdown, and custom time blocks in Settings.
- **Focus Timer**: Deadline-driven Pomodoro timer (focus, short break, long break) with daily session counts that survive sleep and restarts.
- **Shutdown Ritual**: Guided 3-step end-of-day flow with a closing celebration and option to reopen the workday.

### 🛡 Local-First Reliability & Polish
- **Canonical Plain Files**: 2-space sorted-key LF JSON via `canonicalJson()`, atomic writes via `write-file-atomic`, SHA-256 ETag conflict detection, and an intent log for multi-file operations.
- **Live Reload**: Automatic `chokidar` watching for external edits from Git, text editors, or Claude.
- **Day / Night / Auto Themes**: Clean light and dark themes synced with OS preferences or toggled from the sidebar.
- **About Dialog**: Accessible from the sidebar info button showing app version, license, platform, and diagnostic details.

---

## 🚀 Getting Started

### Prerequisites

| Requirement | Version |
|-------------|---------|
| [Bun](https://bun.sh/) | v1.1 or higher (package manager, scripts, tests, skill scripts) |
| [Node.js](https://nodejs.org/) | v20 or v22 (required only by `electron-builder` and Playwright) |

### Install & Run in Development

```bash
# Clone the repository
git clone https://github.com/CamelDev/in-the-loop.git
cd in-the-loop

# Install dependencies
bun install

# Run development server
bun run dev
```

To point the app at a specific data folder (such as `data.example` during development) without modifying your saved settings:

```bash
bun run dev -- --data ./data.example
```

Data folder resolution precedence at startup is `--data PATH` (or `--data=PATH`), then `INTHELOOP_DATA`, then the folder saved in Electron's `settings.json`. Never point development or tests at your personal data folder.

---

## 🏗 Architecture & Tech Stack

| Layer | Technology |
|-------|------------|
| **Framework** | Electron (main process + preload bridge + renderer) |
| **Frontend** | React 19 + TypeScript + React Router (`HashRouter`) |
| **Data Fetching** | TanStack Query invalidated by main-process IPC events |
| **Core Engine** | `@intheloop/core` — pure TypeScript validators, store, repeat engine, parsers, day plan, focus state machine |
| **File Persistence** | `chokidar` file watcher + `write-file-atomic` + canonical LF JSON |
| **Markdown** | `markdown-it` (HTML disabled, `https:` external links only) |
| **Styling & Fonts** | Plain CSS with Day/Night CSS variables + bundled `@fontsource/inter` & `@fontsource/jetbrains-mono` |
| **Package Manager & Runtime** | Bun |
| **Testing** | `bun test` (`happy-dom`, Testing Library, `fast-check`) + Playwright (Electron E2E + Axe) |

---

## 📦 Build & Package

Build the application and platform installers into `release/`:

```bash
# Build main, preload, and renderer bundles
bun run build

# Build and package installers for the current platform
bun run dist
```

Release artifacts by platform (configured in `apps/desktop/electron-builder.yml`):

### 🍎 macOS
Generates DMG and ZIP archives (`arm64` and `x64`).
- **Output**: `release/InTheLoop-<version>.dmg`, `release/InTheLoop-<version>.zip`

### 🪟 Windows
Generates an NSIS installer (`x64`).
- **Output**: `release/InTheLoop Setup <version>.exe`

### 🐧 Linux
Creates a portable AppImage and `.deb` package (`x64`).
- **Output**: `release/InTheLoop-<version>.AppImage`, `release/intheloop_<version>_amd64.deb`

---

## 🛡️ Running Unsigned Applications

Since InTheLoop builds are unsigned (`forceCodeSigning: false`, `mac.identity: null`), your OS may block the app by default. Here is how to run it anyway:

### 🍎 macOS ("Open Anyway")

Since InTheLoop is not code-signed with an Apple Developer certificate, macOS may block it by default with an unverified developer warning. Follow these steps to grant an exception (or run `xattr -cr /Applications/InTheLoop.app` in Terminal as shown above):

1. **Initial Warning**: When you first try to open **InTheLoop.app** from your Applications folder, you will see a dialog stating it cannot be opened because the developer cannot be verified. Click **Done**.

   <p align="center">
     <img src="public/screenshots/ultra-not-opened-mac.png" alt="Apple cannot check it for malicious software" width="300" />
   </p>

2. **Open Privacy Settings**: Go to **System Settings > Privacy & Security**.

   <p align="center">
     <img src="public/screenshots/privacy-security-mac.png" alt="System Settings Privacy & Security" width="600" />
   </p>

3. **Click Open Anyway**: Scroll down to the "Security" section. You will see a message about the app being blocked. Click the **Open Anyway** button.

   <p align="center">
     <img src="public/screenshots/privacy-open-anyway.png" alt="Click Open Anyway" width="400" />
   </p>

4. **Confirm Open**: A final confirmation dialog will appear. Click **Open Anyway** to launch the application and confirm with your password. You will only need to do this once for each new version installed.

   <p align="center">
     <img src="public/screenshots/open-ultra-anyway.png" alt="Confirm Open Anyway" width="300" />
   </p>

### 🪟 Windows ("Run Anyway")

When you run the Windows installer (`InTheLoop Setup <version>.exe`), Windows SmartScreen may show a "Windows protected your PC" blue window.

1. Click the **More info** link under the main text.
2. A new button **Run anyway** will appear. Click it to proceed with the installation.

   <p align="center">
     <img src="public/screenshots/windows-protection.png" alt="More info - Run Anyway" width="300" />
   </p>

---

## 🔔 Notifications per OS

InTheLoop dispatches privacy-safe OS notifications from the main process for schedule block starts, focus/break timer completion, and the shutdown ritual (never including task titles, notes, or people's names). Notifications are sent silently so the renderer can play the optional bundled chime once without doubling sound.

- **Windows:** InTheLoop sets the application user model ID to `com.intheloop.desktop` at startup (unpackaged dev runs use `com.intheloop.desktop.dev`). Windows requires a registered app ID and a Start-menu shortcut (installed by the NSIS installer) to show native toasts reliably; unpackaged `dev` runs may fall back cleanly.
- **macOS:** Grant notification permissions for InTheLoop in **System Settings → Notifications** if prompted.
- **Linux:** Native notifications require a running notification daemon (`libnotify` / `org.freedesktop.Notifications`).
- **Fallback:** Whenever desktop notifications are unsupported or blocked on any OS, InTheLoop displays the same notice in the Time Guardian bar for 10 seconds without throwing.

---

## 🤖 Using the `intheloop-data` Skill with Claude

Copy `skills/intheloop-data/` into your Claude skills directory (for Claude Code: `~/.claude/skills/intheloop-data/`). Claude can then inspect your data folder, add tasks, log blockers, record day logs, run the repeat scheduler (`schedule.ts`), and validate every write (`validate.ts`) while the running InTheLoop app refreshes live.

If you edit shared core contract files in `packages/core/src/`, run `bun run sync-skill` to keep `skills/intheloop-data/scripts/` byte-for-byte identical.

---

## 🚢 Release Process

Creating a new release is automated via GitHub Actions (`.github/workflows/release.yml`). Pushing a tag matching `v*` (e.g. `v0.1.7`) builds native installers on Windows, macOS, and Linux runners, runs the packaged smoke test (`e2e/smoke.e2e.ts`) against each unpacked binary, and attaches all installers to the GitHub Release.

### Step-by-Step

1. **Create a new git tag** matching the `v*` pattern, using [Semantic Versioning](https://semver.org/):

   ```bash
   git tag -a v0.1.7 -m "Release v0.1.7"
   ```

2. **Push the tag to the remote repository**:

   ```bash
   git push origin v0.1.7
   ```

3. **GitHub Actions builds & publishes**:
   - Builds **Windows (x64)**, **macOS (arm64 + x64)**, and **Linux (x64)** installers in parallel.
   - Runs `bun run test:smoke` against each platform's unpacked binary.
   - Uploads and attaches all installers to the GitHub Release with generated release notes.

> [!TIP]
> **Pre-flight checklist before tagging a release**
> - Ensure CI (`.github/workflows/ci.yml`) is green.
> - Run `bun test`, `bun run typecheck`, `bun run lint`, and `bun run test:e2e`.
> - Ensure `apps/desktop/package.json` version matches the release tag.

---

## 🧪 Testing & Validation

```bash
bun test                                                   # Unit and integration tests
bun run typecheck                                          # TypeScript checks (core, main/preload, renderer)
bun run lint                                               # ESLint across packages, apps, and scripts
bun skills/intheloop-data/scripts/validate.ts data.example # Validate dataset against the data contract
bun run build                                              # Build main, preload, and renderer bundles
bun run test:e2e                                           # Playwright Electron E2E + Axe accessibility audit
```

To run the packaged smoke test against a built binary:

```bash
INTHELOOP_PACKAGED_EXE=release/win-unpacked/InTheLoop.exe bun run test:smoke
```

---

## 🗺 Roadmap

Planned features, not built yet. Anything that needs a new dependency, field or screen must be agreed first (see [AGENTS.md](AGENTS.md)).

- [x] Animation when the day is closed (end of the shutdown ritual).
- [x] Remove the application menu bar.
- [x] External ticket binding (`external`) and generic reference links (`links`) on tasks, exposed in UI, MCP, and REST API.
- [ ] Board-level Jira mapping on projects (`projects/<slug>.json`: boardId, JQL, statusMap) for agent-driven board sync.
- [ ] Git commit and sync of the data folder from the app.
- [x] Workspaces: switch between several data folders (one workspace per directory) from within the app.
- [x] Triage: all new tasks should go to triage and be dispatched to relevant initiatives and projects.
- [ ] Mail inbox processor.
- [ ] Claude CLI integration.
- [ ] Communicator integration (Teams and Slack API).

---

## 📄 License

MIT https://mit-license.org/
