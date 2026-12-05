import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FILES = ["common.ts", "validate.ts", "schedule.ts", "canon.ts"] as const;
const CORE_SRC = join(import.meta.dir, "..", "src");
const SKILL_SCRIPTS = join(import.meta.dir, "..", "..", "..", "skills", "intheloop-data", "scripts");

describe("skill scripts sync", () => {
  for (const file of FILES) {
    test(`${file} in packages/core/src matches skills/intheloop-data/scripts byte-for-byte`, () => {
      const coreBytes = readFileSync(join(CORE_SRC, file));
      const skillBytes = readFileSync(join(SKILL_SCRIPTS, file));
      expect(coreBytes.equals(skillBytes)).toBe(true);
    });
  }
});
