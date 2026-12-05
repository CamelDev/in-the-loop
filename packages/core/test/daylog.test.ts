import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dayLogTemplate,
  hasContentBeyondTemplate,
  insertSectionItem,
  listDayLogDates,
} from "../src/daylog.ts";
import { createCoreService } from "../src/service/index.ts";
import { DataStore } from "../src/store.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function withTempCopy(fn: (root: string) => Promise<void> | void): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "um2-bd-"));
  cpSync(EXAMPLE, root, { recursive: true });
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("daylog pure helpers", () => {
  test("dayLogTemplate matches exact SKILL.md template", () => {
    expect(dayLogTemplate("2026-11-25")).toBe(
      "# Day log – 2026-11-25\n\n" +
        "# Daily sync\n\n\n\n" +
        "## Breadcrumbs for next day\n" +
        "- \n\n" +
        "## Loose thoughts\n" +
        "- \n",
    );
  });

  test("insertSectionItem inserts under existing heading or creates missing heading, preserving LF/CRLF", () => {
    const base = dayLogTemplate("2026-11-25");
    const withCrumb = insertSectionItem(base, "## Breadcrumbs for next day", "- ");
    expect(withCrumb).toBe(
      "# Day log – 2026-11-25\n\n" +
        "# Daily sync\n\n\n\n" +
        "## Breadcrumbs for next day\n" +
        "- \n" +
        "- \n\n" +
        "## Loose thoughts\n" +
        "- \n",
    );

    const withThought = insertSectionItem(base, "## Loose thoughts", "- ");
    expect(withThought.endsWith("## Loose thoughts\n- \n- \n")).toBe(true);

    // Missing heading in CRLF file creates heading at end preserving CRLF
    const minimalCrlf = "# Day log – 2026-11-25\r\n\r\nSome note\r\n";
    const createdHeading = insertSectionItem(minimalCrlf, "## Loose thoughts", "- ");
    expect(createdHeading).toBe(
      "# Day log – 2026-11-25\r\n\r\nSome note\r\n\r\n## Loose thoughts\r\n- \r\n",
    );
  });

  test("insertSectionItem adds under a legacy 'Breadcrumbs for tomorrow' heading instead of duplicating it", () => {
    const legacy = "# Day log – 2026-11-25\n\n## Breadcrumbs for tomorrow\n- First\n\n## Loose thoughts\n- \n";
    const out = insertSectionItem(legacy, "## Breadcrumbs for next day", "- ");
    expect(out).toBe("# Day log – 2026-11-25\n\n## Breadcrumbs for tomorrow\n- First\n- \n\n## Loose thoughts\n- \n");
    expect(dayLogTemplate("2026-11-25")).toContain("## Breadcrumbs for next day\n");
  });

  test("hasContentBeyondTemplate is false for exact template or whitespace, true with user content", () => {
    const date = "2026-11-25";
    const tpl = dayLogTemplate(date);
    expect(hasContentBeyondTemplate(tpl, date)).toBe(false);
    expect(hasContentBeyondTemplate(tpl.replace(/\n/g, "\r\n"), date)).toBe(false);
    expect(hasContentBeyondTemplate("", date)).toBe(false);
    expect(hasContentBeyondTemplate("   \n\n\t  \n", date)).toBe(false);
    expect(hasContentBeyondTemplate(tpl.replace("- \n", "-\n"), date)).toBe(false);

    expect(hasContentBeyondTemplate(tpl.replace("- \n", "- Thought\n"), date)).toBe(true);
    expect(hasContentBeyondTemplate("Random note", date)).toBe(true);
  });
});

describe("dayLog service handlers", () => {
  const fixedNow = new Date("2026-11-25T10:30:00Z");

  test("dayLog:get returns the template for a missing date and the file for an existing one", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      const svc = createCoreService({ getStore: () => store, clock: () => fixedNow });

      const missing = await svc["dayLog:get"]("2026-11-25");
      expect(missing.exists).toBe(false);
      expect(missing.date).toBe("2026-11-25");
      expect(missing.etag).toBeUndefined();
      expect(missing.text).toBe(dayLogTemplate("2026-11-25"));
      expect("parse" in missing).toBe(false);

      const existing = await svc["dayLog:get"]("2026-11-24");
      expect(existing.exists).toBe(true);
      expect(existing.date).toBe("2026-11-24");
      expect(typeof existing.etag).toBe("string");
      expect(existing.text).toContain("## Breadcrumbs");
      expect("parse" in existing).toBe(false);
    });
  });
});

describe("listDayLogDates", () => {
  test("lists dates with a day log newest first and filters to [from, to]", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      await store.saveDayLog("2026-11-26", "# Day log\n\n## Breadcrumbs\n- Check staging logs\n");

      expect(listDayLogDates(store)).toEqual(["2026-11-26", "2026-11-24", "2026-11-23"]);
      expect(listDayLogDates(store, "2026-11-24", "2026-11-26")).toEqual([
        "2026-11-26",
        "2026-11-24",
      ]);
      expect(listDayLogDates(store, undefined, "2026-11-23")).toEqual(["2026-11-23"]);
    });
  });

  test("rejects invalid from and to dates", async () => {
    await withTempCopy(async (root) => {
      const store = await DataStore.open(root);
      expect(() => listDayLogDates(store, "2026-13-45")).toThrow();
      expect(() => listDayLogDates(store, undefined, "nope")).toThrow();
    });
  });
});
