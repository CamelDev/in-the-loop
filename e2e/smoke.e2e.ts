import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron, expect, test } from "@playwright/test";

const DATA_EXAMPLE = path.resolve("data.example");
const exePath = process.env["INTHELOOP_PACKAGED_EXE"];

test.describe("Packaged InTheLoop smoke test", () => {
  test.skip(!exePath, "Set INTHELOOP_PACKAGED_EXE to run packaged smoke tests");

  test("launches packaged binary, live-reloads added task, and tests notifications", async () => {
    if (!exePath) return;

    const tempDataDir = mkdtempSync(path.join(tmpdir(), "intheloop-smoke-data-"));
    const tempUserDataDir = mkdtempSync(path.join(tmpdir(), "intheloop-smoke-userdata-"));
    cpSync(DATA_EXAMPLE, tempDataDir, { recursive: true });

    const electronApp = await electron.launch({
      executablePath: exePath,
      args: ["--data", tempDataDir, `--user-data-dir=${tempUserDataDir}`],
    });

    try {
      const page = await electronApp.firstWindow();
      await page.waitForLoadState("domcontentloaded");

      await expect(
        page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole("link", { name: "Fix rounding bug in applyCoupon" })).toBeVisible({
        timeout: 20_000,
      });

      const liveTask = {
        createdAt: "2026-11-25T10:26:00Z",
        id: "t-smk001",
        people: [],
        priority: "high",
        project: "website",
        rank: "z",
        risk: false,
        status: "in_progress",
        subtasks: [],
        title: "Packaged smoke live task",
      };
      writeFileSync(
        path.join(tempDataDir, "tasks", "t-smk001.json"),
        `${JSON.stringify(liveTask, null, 2)}\n`,
        "utf8",
      );

      await expect(page.getByRole("link", { name: "Packaged smoke live task" })).toBeVisible({
        timeout: 15_000,
      });

      if (process.platform === "win32") {
        const res = await page.evaluate(async () => {
          const api = (
            window as unknown as {
              intheloop: {
                settings: { testNotification: () => Promise<{ sent: boolean; fallback?: string }> };
              };
            }
          ).intheloop;
          return api.settings.testNotification();
        });
        expect(typeof res.sent).toBe("boolean");
      }
    } finally {
      await electronApp.close().catch(() => {});
      rmSync(tempUserDataDir, { recursive: true, force: true });
      rmSync(tempDataDir, { recursive: true, force: true });
    }
  });
});
