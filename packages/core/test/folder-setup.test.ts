import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCoreService, inspectDataFolder, repairDataFolder } from "../src/service/index.ts";
import { checkTree, summarize } from "../src/validate.ts";
import { validateChannelArgs } from "../src/ipc-contract.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

function withDir(fn: (dir: string) => Promise<void> | void, copyExample = false) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ub-setup-"));
    if (copyExample) cpSync(EXAMPLE, dir, { recursive: true });
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

describe("inspectDataFolder", () => {
  test(
    "empty folder: state empty, every standard file missing, nothing written",
    withDir((dir) => {
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("empty");
      expect(r.files.map((f) => [f.path, f.status])).toEqual([
        ["config.json", "missing"],
        ["schedule.json", "missing"],
        [".gitattributes", "missing"],
        [".gitignore", "missing"],
      ]);
      expect(r.counts.tasks).toBe(0);
      expect(existsSync(join(dir, "config.json"))).toBe(false);
    }),
  );

  test(
    "complete example folder: state ready, counts and parse results reported",
    withDir((dir) => {
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("ready");
      expect(r.files.find((f) => f.path === "config.json")?.status).toBe("ok");
      expect(r.files.find((f) => f.path === "schedule.json")?.status).toBe("ok");
      expect(r.counts.tasks).toBeGreaterThan(0);
      expect(r.errors).toBe(0);
      expect(r.filesChecked).toBeGreaterThan(5);
    }, true),
  );

  test(
    "folder with other files but no config: state incomplete",
    withDir((dir) => {
      writeFileSync(join(dir, "notes.txt"), "hello");
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("incomplete");
      expect(r.files.find((f) => f.path === "config.json")?.status).toBe("missing");
    }),
  );

  test(
    "config.json that is not valid JSON: state invalid with a message",
    withDir((dir) => {
      writeFileSync(join(dir, "config.json"), "{ nope");
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("invalid");
      const cfg = r.files.find((f) => f.path === "config.json");
      expect(cfg?.status).toBe("invalid");
      expect(cfg?.message?.length).toBeGreaterThan(0);
    }),
  );

  test(
    "config.json that parses but fails the contract: state invalid",
    withDir((dir) => {
      writeFileSync(join(dir, "config.json"), '{"schemaVersion":1,"timezone":"Not/AZone"}\n');
      expect(inspectDataFolder(dir).state).toBe("invalid");
    }),
  );

  test(
    "schedule.json missing only: incomplete, config still ok",
    withDir((dir) => {
      unlinkSync(join(dir, "schedule.json"));
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("incomplete");
      expect(r.files.find((f) => f.path === "config.json")?.status).toBe("ok");
      expect(r.files.find((f) => f.path === "schedule.json")?.status).toBe("missing");
    }, true),
  );

  test(
    "a corrupt task file is counted as an error but does not block ready",
    withDir((dir) => {
      writeFileSync(join(dir, "tasks", "t-bad000.json"), "{ nope");
      const r = inspectDataFolder(dir);
      expect(r.state).toBe("ready");
      expect(r.errors).toBeGreaterThan(0);
    }, true),
  );

  test("missing directory is reported as invalid, not thrown", () => {
    const r = inspectDataFolder(join(tmpdir(), "ub-does-not-exist-xyz"));
    expect(r.state).toBe("invalid");
  });
});

describe("repairDataFolder", () => {
  test(
    "empty folder: creates all four standard files and the result validates clean",
    withDir(async (dir) => {
      const res = await repairDataFolder(dir, "Europe/Warsaw");
      expect(res.created.sort()).toEqual([".gitattributes", ".gitignore", "config.json", "schedule.json"]);
      expect(summarize(checkTree(dir))).toEqual({ errors: 0, warnings: 0 });
      expect(inspectDataFolder(dir).state).toBe("ready");
    }),
  );

  test(
    "creates only what is missing and never overwrites existing files",
    withDir(async (dir) => {
      const before = readFileSync(join(dir, "config.json"), "utf8");
      unlinkSync(join(dir, "schedule.json"));
      const res = await repairDataFolder(dir);
      expect(res.created).toEqual(["schedule.json"]);
      expect(readFileSync(join(dir, "config.json"), "utf8")).toBe(before);
    }, true),
  );

  test(
    "leaves unrelated files in a non-empty folder untouched",
    withDir(async (dir) => {
      writeFileSync(join(dir, "notes.txt"), "keep me");
      await repairDataFolder(dir);
      expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("keep me");
    }),
  );

  test(
    "refuses to touch a folder whose config.json is invalid",
    withDir(async (dir) => {
      writeFileSync(join(dir, "config.json"), "{ nope");
      await expect(repairDataFolder(dir)).rejects.toThrow(/config\.json/);
      expect(readFileSync(join(dir, "config.json"), "utf8")).toBe("{ nope");
      expect(existsSync(join(dir, "schedule.json"))).toBe(false);
    }),
  );

  test(
    "a folder that is already complete creates nothing",
    withDir(async (dir) => {
      expect((await repairDataFolder(dir)).created).toEqual([]);
    }, true),
  );
});

describe("meta:repairDataFolder channel", () => {
  test("takes no arguments and is routed to the host", async () => {
    validateChannelArgs("meta:repairDataFolder", []);
    expect(() => validateChannelArgs("meta:repairDataFolder", ["C:/x"])).toThrow();
    const svc = createCoreService({
      getStore: () => undefined,
      host: { repairDataFolder: async () => ({ changed: true, path: "X", created: ["config.json"] }) },
    });
    expect(await svc["meta:repairDataFolder"]()).toEqual({ changed: true, path: "X", created: ["config.json"] });
  });

  test("without a host callback nothing changes", async () => {
    const svc = createCoreService({ getStore: () => undefined });
    expect(await svc["meta:repairDataFolder"]()).toEqual({ changed: false, created: [] });
  });
});
