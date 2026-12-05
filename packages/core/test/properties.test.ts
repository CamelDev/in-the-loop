import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  ID_FOLDER,
  ID_PATTERNS,
  newId,
  randomId,
  rankAfter,
  rankBetween,
  RANK_RE,
  type IdKind,
} from "../src/common.ts";

const LOWER_CHARS = "abcdefghijklmnopqrstuvwxyz".split("");
const NON_A_LOWER_CHARS = "bcdefghijklmnopqrstuvwxyz".split("");

const validRankArb = fc
  .tuple(
    fc.array(fc.constantFrom(...LOWER_CHARS), { minLength: 0, maxLength: 8 }),
    fc.constantFrom(...NON_A_LOWER_CHARS),
  )
  .map(([prefix, last]) => prefix.join("") + last);

const jsonPrimitiveArb = fc.oneof(
  fc.string(),
  fc.integer(),
  fc
    .double({ noNaN: true, noDefaultInfinity: true })
    .map((n) => (Object.is(n, -0) ? 0 : n)),
  fc.boolean(),
  fc.constant(null),
);

const safeKeyArb = fc.string().filter((k) => k !== "__proto__");

const jsonValueArb: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: "small" },
    jsonPrimitiveArb,
    fc.array(tie("value"), { maxLength: 5 }),
    fc.dictionary(safeKeyArb, tie("value"), { maxKeys: 5 }),
  ),
})).value;

const jsonObjectArb = fc.dictionary(safeKeyArb, jsonValueArb, { maxKeys: 8 });

describe("properties", () => {
  test("rankBetween(a, b) returns a valid rank strictly between a and b", () => {
    fc.assert(
      fc.property(validRankArb, validRankArb, (x, y) => {
        fc.pre(x !== y);
        const [a, b] = x < y ? [x, y] : [y, x];
        const r = rankBetween(a, b);
        expect(RANK_RE.test(r)).toBe(true);
        expect(a < r).toBe(true);
        expect(r < b).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  test("rankBetween handles open ends", () => {
    expect(RANK_RE.test(rankBetween())).toBe(true);

    fc.assert(
      fc.property(validRankArb, (b) => {
        const r = rankBetween(undefined, b);
        expect(RANK_RE.test(r)).toBe(true);
        expect(r < b).toBe(true);
      }),
      { numRuns: 200 },
    );

    fc.assert(
      fc.property(validRankArb, (a) => {
        const r = rankBetween(a, undefined);
        expect(RANK_RE.test(r)).toBe(true);
        expect(a < r).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  test("rankAfter(a) returns a short valid rank greater than a", () => {
    fc.assert(
      fc.property(fc.option(validRankArb, { nil: undefined }), (a) => {
        const r = rankAfter(a);
        expect(RANK_RE.test(r)).toBe(true);
        if (a !== undefined) {
          expect(a < r).toBe(true);
        }
        expect(r.length).toBeLessThanOrEqual((a?.length ?? 0) + 1);
      }),
      { numRuns: 300 },
    );
  });

  test("canonicalJson round-trips arbitrary JSON-safe objects with LF endings", () => {
    fc.assert(
      fc.property(jsonObjectArb, (obj) => {
        const text = canonicalJson(obj);
        expect(text.endsWith("\n")).toBe(true);
        expect(text.includes("\r\n")).toBe(false);
        const parsed = JSON.parse(text);
        expect(parsed).toEqual(obj);
        expect(canonicalJson(parsed)).toBe(text);
      }),
      { numRuns: 300 },
    );
  });

  test("newId(kind, root) never collides with existing files in the folder", () => {
    const kindArb = fc.constantFrom<IdKind>("task", "rule");
    fc.assert(
      fc.property(kindArb, fc.integer({ min: 0, max: 25 }), (kind, count) => {
        const root = mkdtempSync(join(tmpdir(), "um2-idprop-"));
        try {
          const folder = join(root, ID_FOLDER[kind]);
          mkdirSync(folder, { recursive: true });
          const existing = new Set<string>();
          for (let i = 0; i < count; i++) {
            const id = randomId(kind);
            existing.add(id);
            writeFileSync(join(folder, `${id}.json`), "{}\n", "utf8");
          }
          for (let j = 0; j < 5; j++) {
            const generated = newId(kind, root);
            expect(ID_PATTERNS[kind].test(generated)).toBe(true);
            expect(existing.has(generated)).toBe(false);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }),
      { numRuns: 60 },
    );
  });
});
