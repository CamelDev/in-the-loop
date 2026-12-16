import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

const MAIN_ENTRY = path.resolve("apps/desktop/out/main/index.js");
const DATA_EXAMPLE = path.resolve("data.example");
const FIXED_CLOCK_ISO = "2026-11-25T10:00:00Z";

interface LaunchedApp {
  electronApp: ElectronApplication;
  page: Page;
  dataDir: string;
  cleanup: () => Promise<void>;
}

function createTempDataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "intheloop-e2e-"));
  cpSync(DATA_EXAMPLE, dir, { recursive: true });
  return dir;
}

async function launchApp(
  tempDataDir?: string,
  extraEnv?: Record<string, string>,
): Promise<LaunchedApp> {
  const dataDir = tempDataDir ?? createTempDataDir();
  const userDataDir = mkdtempSync(path.join(tmpdir(), "intheloop-e2e-userdata-"));

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }
  env["INTHELOOP_TEST"] = "1";
  if (extraEnv) {
    Object.assign(env, extraEnv);
  }

  const electronApp = await electron.launch({
    args: [MAIN_ENTRY, "--data", dataDir, `--user-data-dir=${userDataDir}`],
    env,
  });

  const page = await electronApp.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(
    () => Boolean((window as unknown as { intheloop?: { test?: { setClock?: unknown } } }).intheloop?.test?.setClock),
    undefined,
    { timeout: 15_000 },
  );

  await page.evaluate(async (iso) => {
    const api = (window as unknown as { intheloop: { test: { setClock: (s: string) => Promise<string> } } }).intheloop;
    await api.test.setClock(iso);
  }, FIXED_CLOCK_ISO);

  // Wait for My Day to render with the deterministic clock date (Wednesday 25 November)
  await expect(page.getByText("Wednesday 25 November")).toBeVisible({ timeout: 15_000 });

  const cleanup = async () => {
    await electronApp.close().catch(() => {});
    rmSync(userDataDir, { recursive: true, force: true });
    if (!tempDataDir) {
      rmSync(dataDir, { recursive: true, force: true });
    }
  };

  return { electronApp, page, dataDir, cleanup };
}

async function navigateHash(page: Page, hashRoute: string): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, hashRoute);
}

test.describe("InTheLoop Desktop E2E", () => {
  test("First-run Welcome screen renders without a data folder", async () => {
    const userDataDir = mkdtempSync(path.join(tmpdir(), "intheloop-e2e-welcome-"));
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v;
    }
    env["INTHELOOP_DATA"] = "";

    const electronApp = await electron.launch({
      args: [MAIN_ENTRY, `--user-data-dir=${userDataDir}`],
      env,
    });

    try {
      const page = await electronApp.firstWindow();
      await page.waitForLoadState("domcontentloaded");

      await expect(page.getByRole("heading", { level: 1, name: "Choose a data folder" })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole("button", { name: "Choose data folder" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Create data folder" })).toBeVisible();
      await expect(page).toHaveURL(/#\/welcome$/);

      const windowState = await electronApp.evaluate(({ BrowserWindow, Menu }) => {
        const win = BrowserWindow.getAllWindows()[0];
        return {
          isVisible: win ? win.isVisible() : false,
          hasAppMenu: Menu.getApplicationMenu() !== null,
          isMenuBarVisible: win ? win.isMenuBarVisible() : false,
          platform: process.platform,
        };
      });
      expect(windowState.isVisible).toBe(true);
      expect(windowState.hasAppMenu).toBe(false);
      if (windowState.platform !== "darwin") {
        expect(windowState.isMenuBarVisible).toBe(false);
      }
    } finally {
      await electronApp.close().catch(() => {});
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  test("Core E2E workflows", async () => {
    const { page, dataDir, cleanup } = await launchApp();

    try {
      // 1. My Day loads data.example tasks
      await expect(page.getByRole("link", { name: "Fix rounding bug in applyCoupon" })).toBeVisible();

      // Quick add creates a task file and shows it
      const tasksDir = path.join(dataDir, "tasks");
      const beforeTaskFiles = new Set(readdirSync(tasksDir).filter((f) => f.endsWith(".json")));

      const qaInput = page.locator("#quick-add-input");
      await qaInput.fill("E2E smoke task tomorrow #website #risk !high @sam");
      await qaInput.press("Enter");

      await expect(qaInput).toHaveValue("");

      // Verify a new task JSON file was created on disk
      let createdTaskFile: string | undefined;
      await expect
        .poll(() => {
          const current = readdirSync(tasksDir).filter((f) => f.endsWith(".json"));
          createdTaskFile = current.find((f) => !beforeTaskFiles.has(f));
          return Boolean(createdTaskFile);
        })
        .toBe(true);

      const createdTask = JSON.parse(
        readFileSync(path.join(tasksDir, createdTaskFile!), "utf8"),
      ) as { title: string; project: string; risk: boolean; priority: string; due?: string; people: string[] };
      expect(createdTask.title).toBe("E2E smoke task Sam Ortiz");
      expect(createdTask.project).toBe("website");
      expect(createdTask.risk).toBe(true);
      expect(createdTask.priority).toBe("high");
      expect(createdTask.due).toBe("2026-11-26");
      expect(createdTask.people).toContain("sam");

      // Backlog is visible in My Day so tomorrow's task is listed
      await expect(page.getByRole("link", { name: "E2E smoke task Sam Ortiz" })).toBeVisible();

      // Complete a task via the row action menu
      await page
        .getByRole("button", { name: "Actions for Fix rounding bug in applyCoupon" })
        .click();
      await page.getByRole("menuitem", { name: "Done" }).click();
      await expect(page.getByRole("link", { name: "Fix rounding bug in applyCoupon" })).toHaveCount(0);

      await expect
        .poll(() => {
          const updated = JSON.parse(
            readFileSync(path.join(tasksDir, "t-k3j9x2.json"), "utf8"),
          ) as { status: string };
          return updated.status;
        })
        .toBe("done");

      // 2. Navigate to Project board (#/projects/website), toggle List/Board, open Task detail
      await navigateHash(page, "#/projects/website");
      await expect(page.getByRole("heading", { level: 1, name: /Website/i })).toBeVisible();

      const listBtn = page.getByRole("button", { name: "List", exact: true });
      const boardBtn = page.getByRole("button", { name: "Board", exact: true });
      await listBtn.click();
      await expect(listBtn).toHaveAttribute("aria-pressed", "true");
      await boardBtn.click();
      await expect(boardBtn).toHaveAttribute("aria-pressed", "true");

      // Open a task detail modal from the project board, then close it
      const firstProjectTaskLink = page.locator("main a[href^='#/tasks/']").first();
      await expect(firstProjectTaskLink).toBeVisible();
      await firstProjectTaskLink.click();
      await expect(page).toHaveURL(/#\/tasks\/t-/);
      const taskModal = page.getByRole("dialog");
      await expect(taskModal).toBeVisible();
      await expect(taskModal.getByRole("heading", { level: 1 }).first()).toBeAttached();
      await taskModal.getByRole("button", { name: "Close task dialog" }).click();
      await expect(taskModal).toHaveCount(0);

      // 3. Navigate to Initiatives (#/initiatives), apply filters, unblock a blocked task
      await navigateHash(page, "#/initiatives");
      await expect(page.getByRole("heading", { level: 1, name: "Initiatives" })).toBeVisible();

      // Apply filters: show only Blocked tasks
      const typeGroup = page.getByRole("group", { name: "Show item types" });
      await typeGroup.getByRole("button", { name: "Blocked" }).click();
      await expect(typeGroup.getByRole("button", { name: "Blocked" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Initiatives only lists blocked tasks; unblocking happens from My Day.
      await expect(page.locator(".blocked-chip").first()).toBeVisible();
      await navigateHash(page, "#/");
      const unblockButtons = page.getByRole("button", { name: /^Unblock/ });
      await expect(unblockButtons.first()).toBeVisible();
      const initialBlockerCount = await unblockButtons.count();
      expect(initialBlockerCount).toBeGreaterThan(0);
      await unblockButtons.first().click();
      await expect(unblockButtons).toHaveCount(initialBlockerCount - 1);

      // 4. Navigate to Timeline (#/timeline), verify Gantt chart and filters render
      await navigateHash(page, "#/timeline");
      await expect(page.getByRole("heading", { level: 1, name: "Timeline" })).toBeVisible();
      await expect(page.getByRole("button", { name: /(Expand|Collapse) Website relaunch/i }).first()).toBeVisible();

      // 5. Navigate to Recurring (#/recurring), click Run scheduler now
      await navigateHash(page, "#/recurring");
      await expect(page.getByRole("heading", { level: 1, name: "Recurring" })).toBeVisible();
      await page.getByRole("button", { name: "Run scheduler now" }).click();
      await expect(page.locator(".recurring-status")).toBeVisible();

      // 6. Navigate to Day log (#/day-log/2026-11-24), verify Preview default, switch to Edit, and verify there is no promote panel
      await navigateHash(page, "#/day-log/2026-11-24");
      await expect(page.getByRole("heading", { level: 1, name: "Day log" })).toBeVisible();
      await expect(page.getByText("24 November")).toBeVisible();
      await expect(page.locator(".day-log-preview")).toBeVisible();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page.getByLabel("Day log markdown")).toBeVisible();
      await expect(page.getByRole("heading", { name: /Task candidates/i })).toHaveCount(0);

      // 7. Run the Focus timer (Start, advance test clock, verify phase transition)
      const timerRegion = page.getByRole("timer", { name: "Focus timer" });
      await timerRegion.getByRole("button", { name: "Start" }).click();
      await expect(timerRegion).toContainText("Focus · session 1");

      await page.evaluate(async () => {
        const api = (window as unknown as { intheloop: { test: { setClock: (s: string) => Promise<string> } } }).intheloop;
        await api.test.setClock("2026-11-25T10:25:05Z");
      });
      await expect(timerRegion).toContainText("Short break", { timeout: 10_000 });

      // 8. Return to My Day, run all 3 steps of the Shutdown ritual and verify day-state.json on disk
      await navigateHash(page, "#/");
      await expect(page.getByRole("button", { name: "End workday" })).toBeVisible();
      await page.getByRole("button", { name: "End workday" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "End workday" })).toBeVisible();

      // Step 1 -> Step 2
      await dialog.getByRole("button", { name: "Next: Day log" }).click();
      await expect(dialog.getByText("Step 2 of 3")).toBeVisible();

      // Switch DayLogEditor from Preview to Edit and write a breadcrumb so Step 2 saves cleanly with breadcrumbs: true
      await dialog.getByRole("button", { name: "Edit", exact: true }).click();
      const bdTextarea = dialog.locator("textarea").first();
      await expect(bdTextarea).toBeVisible();
      await bdTextarea.fill("## Breadcrumbs\n- Continue E2E follow-up tomorrow\n");

      // Step 2 -> Step 3
      await dialog.getByRole("button", { name: "Next: Shut down" }).click();
      await expect(dialog.getByText("Step 3 of 3")).toBeVisible();

      // Step 3 -> Complete workday
      await dialog.getByRole("button", { name: "Close the workday" }).click();
      await expect(dialog.getByRole("heading", { name: "Workday closed" })).toBeVisible();

      const celebration = page.getByTestId("day-close-celebration");
      await expect(celebration).toBeAttached();
      await expect(celebration).toHaveAttribute("aria-hidden", "true");
      await expect(celebration).toHaveAttribute(
        "data-animation",
        /^(fireworks|balloons|clapping-hands|thumbs-up)$/,
      );

      const dayStatePath = path.join(dataDir, "journal", "2026", "11", "25", "day-state.json");
      expect(existsSync(dayStatePath)).toBe(true);
      const dayState = JSON.parse(readFileSync(dayStatePath, "utf8")) as {
        shutdown: {
          completedAt?: string;
          checklist: {
            reviewRisks: boolean;
            dayLog: boolean;
            breadcrumbs: boolean;
          };
        };
      };
      expect(typeof dayState.shutdown.completedAt).toBe("string");
      expect(dayState.shutdown.completedAt!.length).toBeGreaterThan(0);
      expect(dayState.shutdown.checklist.reviewRisks).toBe(true);
      expect(dayState.shutdown.checklist.dayLog).toBe(true);
      expect(dayState.shutdown.checklist.breadcrumbs).toBe(true);
      expect("promoteTasks" in dayState.shutdown.checklist).toBe(false);

      // Close shutdown dialog
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);

      // 8. Live reload: write a new valid task JSON file directly to disk and assert it appears without reload
      await navigateHash(page, "#/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const liveTask = {
        createdAt: "2026-11-25T10:26:00Z",
        due: "2026-11-25",
        id: "t-e2e999",
        people: [],
        priority: "high",
        project: "website",
        rank: "z",
        risk: false,
        status: "todo",
        subtasks: [],
        title: "Live reloaded E2E task",
      };
      writeFileSync(
        path.join(tasksDir, "t-e2e999.json"),
        `${JSON.stringify(liveTask, null, 2)}\n`,
        "utf8",
      );

      await expect(page.getByRole("link", { name: "Live reloaded E2E task" })).toBeVisible({
        timeout: 10_000,
      });
    } finally {
      await cleanup();
    }
  });

  test("Axe accessibility audit across all routes and ShutdownDialog at 1280x860 and 480x700", async () => {
    const { electronApp, page, cleanup } = await launchApp();

    const routes = [
      "#/",
      "#/timeline",
      "#/day-log",
      "#/initiatives",
      "#/recurring",
      "#/people",
      "#/settings",
      "#/projects/website",
      "#/tasks/t-k3j9x2",
      "#/problems",
    ];

    const viewports = [
      { width: 1280, height: 860 },
      { width: 480, height: 700 },
    ];

    try {
      for (const vp of viewports) {
        await electronApp.evaluate(({ BrowserWindow }, size) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (win) {
            win.setContentSize(size.width, size.height);
          }
        }, vp);
        await page.setViewportSize(vp);

        for (const route of routes) {
          await navigateHash(page, route);
          await expect(page.locator("main").first()).toBeVisible();
          // Wait briefly for route queries to settle
          if (route.startsWith("#/tasks/")) {
            await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
            await expect(page.getByRole("dialog").locator("h1").first()).toBeAttached({
              timeout: 10_000,
            });
          } else {
            await expect(page.locator("main h1").first()).toBeVisible({ timeout: 10_000 });
            if (route === "#/") {
              await expect(
                page.getByRole("link", { name: "Fix rounding bug in applyCoupon" }),
              ).toBeVisible();
            }
          }

          const results = await new AxeBuilder({ page }).setLegacyMode(true).analyze();
          expect(
            results.violations,
            `Axe violations on ${route} at ${vp.width}x${vp.height}:\n${JSON.stringify(
              results.violations.map((v) => ({
                id: v.id,
                impact: v.impact,
                help: v.help,
                nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
              })),
              null,
              2,
            )}`,
          ).toEqual([]);
        }

        // Open ShutdownDialog and audit it as well
        await navigateHash(page, "#/");
        await expect(page.locator("main h1")).toBeVisible();
        await page.getByRole("button", { name: "End workday" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("button", { name: "Next: Day log" })).toBeVisible({
          timeout: 10_000,
        });

        const dialogResults = await new AxeBuilder({ page }).setLegacyMode(true).analyze();
        expect(
          dialogResults.violations,
          `Axe violations on ShutdownDialog at ${vp.width}x${vp.height}:\n${JSON.stringify(
            dialogResults.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
            })),
            null,
            2,
          )}`,
        ).toEqual([]);

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
    } finally {
      await cleanup();
    }
  });
});
