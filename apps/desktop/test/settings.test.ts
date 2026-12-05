import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { InTheLoopError } from "@intheloop/core";
import {
  normalizeWorkspacePath,
  normalizeWorkspaceSettings,
  readSettings,
  removeWorkspace,
  renameWorkspace,
  resolveInitialDataFolder,
  upsertWorkspace,
  writeSettings,
  type AppSettings,
} from "../src/main/settings.ts";

describe("settings", () => {
  test("readSettings and writeSettings round-trip with LF line endings and handle missing/corrupt files", () => {
    const dir = mkdtempSync(join(tmpdir(), "um2-settings-"));
    try {
      expect(readSettings(dir)).toEqual({});

      const workPath = resolve(join(dir, "work-brain"));
      const saved: AppSettings = {
        dataFolder: workPath,
        activeWorkspaceId: "ws-11112222",
        workspaces: [
          { id: "ws-11112222", name: "Work", path: workPath },
          { id: "ws-33334444", name: "Personal", path: resolve(join(dir, "personal-brain")) },
        ],
        windowBounds: { x: 100, y: 120, width: 1280, height: 800 },
        usePolling: true,
        theme: "night",
      };
      writeSettings(dir, saved);

      const raw = readFileSync(join(dir, "settings.json"), "utf8");
      expect(raw.includes("\r\n")).toBe(false);
      expect(readSettings(dir)).toEqual(saved);

      for (const theme of ["day", "night", "auto"] as const) {
        writeSettings(dir, { theme });
        expect(readSettings(dir)).toEqual({ theme });
      }

      writeFileSync(
        join(dir, "settings.json"),
        JSON.stringify({
          theme: "sepia",
          usePolling: false,
          activeWorkspaceId: "ws-missing",
          workspaces: [
            { id: "ws-a", name: "First", path: workPath },
            { id: "ws-b", name: "Duplicate path", path: workPath },
            { id: "ws-a", name: "Duplicate id", path: resolve(join(dir, "other")) },
          ],
        }),
        "utf8",
      );
      expect(readSettings(dir)).toEqual({
        usePolling: false,
        workspaces: [{ id: "ws-a", name: "First", path: workPath }],
      });

      writeFileSync(join(dir, "settings.json"), "{invalid json", "utf8");
      expect(readSettings(dir)).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("resolveInitialDataFolder checks --data, INTHELOOP_DATA, activeWorkspaceId, then settings.dataFolder without mutating settings", () => {
    const activePath = resolve("/saved/active-ws");
    const settings: AppSettings = {
      dataFolder: "/saved/folder",
      activeWorkspaceId: "ws-1",
      workspaces: [{ id: "ws-1", name: "Active", path: activePath }],
    };

    expect(
      resolveInitialDataFolder(
        ["electron", ".", "--data", "/cli/space", "--other"],
        { INTHELOOP_DATA: "/env/folder" },
        settings,
      ),
    ).toBe(resolve("/cli/space"));

    expect(
      resolveInitialDataFolder(
        ["electron", ".", "--data=/cli/eq"],
        { INTHELOOP_DATA: "/env/folder" },
        settings,
      ),
    ).toBe(resolve("/cli/eq"));

    expect(
      resolveInitialDataFolder(["electron", "."], { INTHELOOP_DATA: "/env/folder" }, settings),
    ).toBe(resolve("/env/folder"));

    expect(resolveInitialDataFolder(["electron", "."], {}, settings)).toBe(activePath);

    expect(
      resolveInitialDataFolder(["electron", "."], {}, { dataFolder: "/saved/folder" }),
    ).toBe(resolve("/saved/folder"));

    expect(
      resolveInitialDataFolder(["electron", "."], { INTHELOOP_DATA: "  " }, {}),
    ).toBeUndefined();
    expect(settings.dataFolder).toBe("/saved/folder");
  });

  test("normalizeWorkspaceSettings migrates legacy dataFolder and keeps dataFolder synced with activeWorkspaceId", () => {
    const legacyPath = resolve("/tmp/my-legacy-brain");
    const migrated = normalizeWorkspaceSettings({ dataFolder: legacyPath, theme: "day" });
    expect(migrated.changed).toBe(true);
    expect(migrated.settings.workspaces?.length).toBe(1);
    expect(migrated.settings.workspaces?.[0].name).toBe("my-legacy-brain");
    expect(migrated.settings.workspaces?.[0].path).toBe(legacyPath);
    expect(migrated.settings.activeWorkspaceId).toBe(migrated.settings.workspaces?.[0].id);
    expect(migrated.settings.dataFolder).toBe(legacyPath);

    // Already normalized is a no-op
    const second = normalizeWorkspaceSettings(migrated.settings);
    expect(second.changed).toBe(false);

    // Out-of-sync dataFolder updates to match activeWorkspaceId
    const synced = normalizeWorkspaceSettings({
      dataFolder: resolve("/tmp/stale"),
      activeWorkspaceId: "ws-1",
      workspaces: [{ id: "ws-1", name: "Work", path: resolve("/tmp/work") }],
    });
    expect(synced.changed).toBe(true);
    expect(synced.settings.dataFolder).toBe(resolve("/tmp/work"));
  });

  test("upsertWorkspace, renameWorkspace, and removeWorkspace handle dedupe, validation, and active transitions", () => {
    const p1 = resolve("/tmp/ws-alpha");
    const p2 = resolve("/tmp/ws-beta");

    const add1 = upsertWorkspace({}, p1, { name: "Alpha" });
    expect(add1.created).toBe(true);
    expect(add1.settings.activeWorkspaceId).toBe(add1.workspace.id);
    expect(add1.settings.dataFolder).toBe(p1);

    // Windows case-insensitive dedupe
    expect(normalizeWorkspacePath("C:\\Data\\Brain", "win32")).toBe(
      normalizeWorkspacePath("c:\\data\\brain", "win32"),
    );

    const add2 = upsertWorkspace(add1.settings, p2, { name: "Beta" });
    expect(add2.created).toBe(true);
    expect(add2.settings.workspaces?.length).toBe(2);
    expect(add2.settings.activeWorkspaceId).toBe(add2.workspace.id);

    // Upserting p1 again does not create duplicate, reactivates p1
    const reactivate = upsertWorkspace(add2.settings, p1);
    expect(reactivate.created).toBe(false);
    expect(reactivate.settings.workspaces?.length).toBe(2);
    expect(reactivate.settings.activeWorkspaceId).toBe(add1.workspace.id);
    expect(reactivate.settings.dataFolder).toBe(p1);

    // Rename validation
    const renamed = renameWorkspace(reactivate.settings, add1.workspace.id, "  Alpha Renamed  ");
    expect(renamed.workspace.name).toBe("Alpha Renamed");
    expect(() => renameWorkspace(renamed.settings, add1.workspace.id, "   ")).toThrow(InTheLoopError);
    expect(() => renameWorkspace(renamed.settings, add1.workspace.id, "Line1\nLine2")).toThrow(
      InTheLoopError,
    );
    expect(() => renameWorkspace(renamed.settings, add1.workspace.id, "a".repeat(81))).toThrow(
      InTheLoopError,
    );
    expect(() => renameWorkspace(renamed.settings, "ws-nope", "Ok")).toThrow(InTheLoopError);

    // Removing inactive leaves active intact
    const rmInactive = removeWorkspace(renamed.settings, add2.workspace.id);
    expect(rmInactive.wasActive).toBe(false);
    expect(rmInactive.settings.activeWorkspaceId).toBe(add1.workspace.id);
    expect(rmInactive.settings.dataFolder).toBe(p1);

    // Removing active clears activeWorkspaceId and dataFolder
    const rmActive = removeWorkspace(rmInactive.settings, add1.workspace.id);
    expect(rmActive.wasActive).toBe(true);
    expect(rmActive.settings.workspaces).toEqual([]);
    expect(rmActive.settings.activeWorkspaceId).toBeUndefined();
    expect(rmActive.settings.dataFolder).toBeUndefined();
  });
});
