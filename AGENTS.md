# InTheLoop agent rules

Product name: **InTheLoop**.

[skills/intheloop-data/SKILL.md](skills/intheloop-data/SKILL.md) is the data contract. Read it first.

**How to work**

1. Read `skills/intheloop-data/SKILL.md` before writing code.
2. Make one focused change at a time. Run `bun test` before and after.
3. Keep changes in the layer they belong to: rules in `packages/core`, windows, files and timers in `apps/desktop/src/main`, screens in `apps/desktop/src/renderer`.
4. Use only Bun for tooling: `bun install`, `bun run`, `bun test`, `bunx`. Never run `npm`, `npx`, `pnpm` or `yarn`, and never commit a `package-lock.json`.
5. Use only the approved dependencies below. Ask before adding any other.
6. Write the test first for anything in the data contract, the repeat engine, the parsers, the intent log, the day plan or the focus timer.

**Approved dependencies**

- Runtime: `electron`, `react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `chokidar`, `write-file-atomic`, `markdown-it`, `@fontsource/inter`, `@fontsource/jetbrains-mono`
- Build and test: `electron-vite`, `electron-builder`, `typescript`, `vite`, `@vitejs/plugin-react`, `@types/react`, `@types/react-dom`, `@types/node`, `@types/markdown-it`, `@types/write-file-atomic`, `fast-check`, `happy-dom`, `@testing-library/react`, `@playwright/test`, `@axe-core/playwright`, `eslint`, `@eslint/js`, `typescript-eslint`, `prettier`
- Tooling: Bun only (`bun` and `bunx`)

**Never**

- Change a schema, folder layout, id format or file format without updating `validate.ts`, `SKILL.md`, `data.example/` and the tests in the same commit, and telling the user.
- Store anything derived (counts, summaries, My Day, next dates).
- Write to the data folder from anywhere except the store.
- Run git commands from the app.
- Put task titles, notes or names in notifications.
- Delete user data to make a test pass, or point development at a real data folder.
- Sign the app or its installers, or add signing certificates or signing config. Builds are always unsigned (`forceCodeSigning: false` with `win.signAndEditExecutable: true` in `electron-builder.yml` so the `.exe` icon and metadata are still embedded without signing).
- Invent features, copy or screens the user did not ask for.

**Stop and ask the user when**

- A request contradicts the data contract in `SKILL.md`.
- A requirement needs a new field, a new file type or a new dependency.
- A test can only pass by weakening a rule.
- Something in the user's environment (Node version, install limits, proxy, notification permissions, signing certificates) blocks a step.

**Electron security** (all required)

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; the renderer gets only `window.intheloop`.
- A strict Content Security Policy in `index.html`: no remote scripts, styles or fonts, no `eval`.
- Block `window.open` and navigation away from the app; open links only through `shell.openExternal` for `https:` URLs.
- Markdown preview renders with HTML disabled; links in previews open externally only after the same `https:` check.
- Check the shape of every IPC argument in the main process; never pass a renderer-supplied path to the file system.
- Never log file contents.
