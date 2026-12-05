import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isCanonical } from "../src/common.ts";

const SKILL = readFileSync(join(import.meta.dir, "..", "..", "..", "skills", "intheloop-data", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");
const blocks = [...SKILL.matchAll(/^`([^`\n]+)`\n\n```(json|markdown)\n([\s\S]*?)\n```/gm)].map((m) => ({ path: m[1], lang: m[2], body: m[3] + "\n" }));

test("SKILL.md has an example of every file kind", () => {
  expect(blocks.length).toBeGreaterThanOrEqual(11);
});
for (const b of blocks) {
  test("SKILL.md example " + b.path + " matches data.example", () => {
    expect(b.body).toBe(readFileSync(join(EXAMPLE, b.path), "utf8"));
    if (b.lang === "json") expect(isCanonical(b.body)).toBe(true);
  });
}
