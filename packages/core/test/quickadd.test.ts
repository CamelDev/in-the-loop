import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DataStore } from "../src/store.ts";
import {
  parseQuickAdd,
  suggestPersonSlug,
  type QuickAddContext,
} from "../src/quickadd.ts";
import type { Initiative, Person, Project } from "../src/types.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

async function loadExampleContext(today = "2026-11-25"): Promise<QuickAddContext> {
  const store = await DataStore.open(EXAMPLE);
  return {
    today,
    people: store.listPeople().map((p) => p.data),
    projects: store.listProjects().map((p) => p.data),
    initiatives: store.listInitiatives().map((i) => i.data),
  };
}

describe("parseQuickAdd", () => {
  test("parses plain text without tokens", async () => {
    const ctx = await loadExampleContext();
    const res = parseQuickAdd("Buy coffee beans", ctx);
    expect(res.valid).toBe(true);
    expect(res.title).toBe("Buy coffee beans");
    expect(res.priority).toBe("normal");
    expect(res.risk).toBe(false);
    expect(res.blocked).toBe(false);
    expect(res.people).toEqual([]);
    expect(res.due).toBeUndefined();
    expect(res.project).toBeUndefined();
    expect(res.initiative).toBeUndefined();
    expect(res.waitingOn).toBeUndefined();
    expect(res.choicesNeeded).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.tokens).toEqual([]);
  });

  test("parses #risk case-insensitively and all priority tokens", async () => {
    const ctx = await loadExampleContext();

    const r1 = parseQuickAdd("Deploy patch #RISK !high", ctx);
    expect(r1.valid).toBe(true);
    expect(r1.title).toBe("Deploy patch");
    expect(r1.risk).toBe(true);
    expect(r1.priority).toBe("high");
    expect(r1.tokens.map((t) => t.kind)).toEqual(["risk", "priority"]);

    expect(parseQuickAdd("Task A !later", ctx).priority).toBe("later");
    expect(parseQuickAdd("Task B !normal", ctx).priority).toBe("normal");
    expect(parseQuickAdd("Task C !NORM", ctx).priority).toBe("normal");
    expect(parseQuickAdd("Task D !High", ctx).priority).toBe("high");
    expect(parseQuickAdd("Task F #Risk", ctx).risk).toBe(true);
    const blockedRes = parseQuickAdd("Task G #Blocked #risk", ctx);
    expect(blockedRes.title).toBe("Task G");
    expect(blockedRes.blocked).toBe(true);
    expect(blockedRes.risk).toBe(true);
    expect(blockedRes.tokens.map((t) => t.kind)).toEqual(["blocked", "risk"]);

    // Non-priority exclamation tokens remain in title
    const r2 = parseQuickAdd("Ship now! !wow", ctx);
    expect(r2.title).toBe("Ship now! !wow");
    expect(r2.priority).toBe("normal");
  });

  test("matches #project and #initiative by slug or lowercase hyphenated name", async () => {
    const ctx = await loadExampleContext();

    const p1 = parseQuickAdd("Send quote #clients", ctx);
    expect(p1.title).toBe("Send quote");
    expect(p1.project).toBe("clients");
    expect(p1.initiative).toBeUndefined();

    const p2 = parseQuickAdd("Pay bills #PERSONAL", ctx);
    expect(p2.title).toBe("Pay bills");
    expect(p2.project).toBe("personal");

    const p3 = parseQuickAdd("Budget check #q1", ctx);
    expect(p3.project).toBe("q1");

    const i1 = parseQuickAdd("Cafe meeting #harbour-cafe", ctx);
    expect(i1.title).toBe("Cafe meeting");
    expect(i1.initiative).toBe("harbour-cafe");
    expect(i1.project).toBeUndefined();

    // Custom context where #Q1-planning uniquely matches initiative by hyphenated name
    const customCtx: QuickAddContext = {
      today: "2026-11-25",
      people: [],
      projects: [],
      initiatives: [
        { slug: "q1-plan", name: "Q1 planning", createdAt: "2026-10-01T00:00:00Z" } as Initiative,
      ],
    };
    const i2 = parseQuickAdd("Draft OKRs #Q1-planning", customCtx);
    expect(i2.title).toBe("Draft OKRs");
    expect(i2.initiative).toBe("q1-plan");

    // Custom context where #mobile-app uniquely matches project by hyphenated name
    const projCtx: QuickAddContext = {
      today: "2026-11-25",
      people: [],
      projects: [
        { slug: "mob", name: "Mobile App", createdAt: "2026-10-01T00:00:00Z" } as Project,
      ],
      initiatives: [],
    };
    const p4 = parseQuickAdd("Test login #mobile-app", projCtx);
    expect(p4.title).toBe("Test login");
    expect(p4.project).toBe("mob");
  });

  test("asks user when #tag matches both project and initiative and never guesses", async () => {
    const ctx = await loadExampleContext();

    // #website-relaunch matches project "website" (name: "Website relaunch") and initiative "website-relaunch"
    const res1 = parseQuickAdd("#website-relaunch Review copy", ctx);
    expect(res1.valid).toBe(true);
    expect(res1.project).toBeUndefined();
    expect(res1.initiative).toBeUndefined();
    expect(res1.title).toBe("#website-relaunch Review copy");
    expect(res1.choicesNeeded.length).toBe(1);
    expect(res1.choicesNeeded[0].required).toBe(true);
    expect(res1.choicesNeeded[0].reason).toBe("ambiguous_tag");
    expect(res1.choicesNeeded[0].options.map((o) => `${o.kind}:${o.slug}`)).toEqual([
      "project:website",
      "initiative:website-relaunch",
    ]);

    // #Q1-planning also matches project "q1" ("Q1 planning") and initiative "q1-planning"
    const res2 = parseQuickAdd("Prep deck #Q1-planning", ctx);
    expect(res2.project).toBeUndefined();
    expect(res2.initiative).toBeUndefined();
    expect(res2.choicesNeeded.some((c) => c.required && c.key === "#q1-planning")).toBe(true);
  });

  test("keeps unknown #tag in title with warning", async () => {
    const ctx = await loadExampleContext();
    const res = parseQuickAdd("Investigate #checkout failure", ctx);
    expect(res.valid).toBe(true);
    expect(res.title).toBe("Investigate #checkout failure");
    expect(res.project).toBeUndefined();
    expect(res.initiative).toBeUndefined();
    expect(res.warnings.some((w) => w.code === "unknown_tag" && w.token === "#checkout")).toBe(
      true,
    );
    expect(res.choicesNeeded).toEqual([]);
  });

  test("matches @person by slug, full hyphenated name, and first name, interpolating real names into title", async () => {
    const ctx = await loadExampleContext();

    const bySlug = parseQuickAdd("Send invoice @anna-m", ctx);
    expect(bySlug.people).toEqual(["anna-m"]);
    expect(bySlug.title).toBe("Send invoice Anna Meyer");

    const byOtherSlug = parseQuickAdd("Review budget @anna-k", ctx);
    expect(byOtherSlug.people).toEqual(["anna-k"]);
    expect(byOtherSlug.title).toBe("Review budget Anna Kowalska");

    const byFullHyphen = parseQuickAdd("Call @Anna-Meyer", ctx);
    expect(byFullHyphen.people).toEqual(["anna-m"]);
    expect(byFullHyphen.title).toBe("Call Anna Meyer");

    const byFirstName = parseQuickAdd("Pair with @sam and @Maya", ctx);
    expect(byFirstName.people).toEqual(["sam", "maya"]);
    expect(byFirstName.title).toBe("Pair with Sam Ortiz and Maya Chen");

    // Deduplicates repeated person references
    const dedup = parseQuickAdd("Ask @sam and @sam-ortiz", ctx);
    expect(dedup.people).toEqual(["sam"]);
    expect(dedup.title).toBe("Ask Sam Ortiz and Sam Ortiz");
  });

  test("asks user on ambiguous @anna and never guesses", async () => {
    const ctx = await loadExampleContext();
    const res = parseQuickAdd("Book 1:1 with @anna", ctx);
    expect(res.valid).toBe(true);
    expect(res.people).toEqual([]);
    expect(res.title).toBe("Book 1:1 with @anna");
    expect(res.choicesNeeded.length).toBe(1);
    expect(res.choicesNeeded[0].required).toBe(true);
    expect(res.choicesNeeded[0].reason).toBe("ambiguous_person");
    expect(res.choicesNeeded[0].key).toBe("@anna");
    expect(res.choicesNeeded[0].options.map((o) => o.slug).sort()).toEqual(["anna-k", "anna-m"]);
  });

  test("warns on unknown @bob, offers create, and keeps @bob in title", async () => {
    const ctx = await loadExampleContext();
    const res = parseQuickAdd("Ask @bob about the budget", ctx);
    expect(res.valid).toBe(true);
    expect(res.people).toEqual([]);
    expect(res.title).toBe("Ask @bob about the budget");
    expect(res.warnings.some((w) => w.code === "unknown_person" && w.message.includes("@bob is not in People"))).toBe(true);
    expect(res.choicesNeeded.length).toBe(1);
    expect(res.choicesNeeded[0].required).toBe(false);
    expect(res.choicesNeeded[0].reason).toBe("unknown_person");
    expect(res.choicesNeeded[0].canCreatePerson).toBe(true);
    expect(res.choicesNeeded[0].suggestedName).toBe("Bob");
  });

  test("parses waiting:@name for unique, ambiguous, and unknown people", async () => {
    const ctx = await loadExampleContext();

    const w1 = parseQuickAdd("Chase contract waiting:@leo in 3 days", ctx);
    expect(w1.valid).toBe(true);
    expect(w1.waitingOn).toBe("leo");
    expect(w1.due).toBe("2026-11-28");
    expect(w1.title).toBe("Chase contract");
    expect(w1.tokens.some((t) => t.kind === "waitingOn" && t.value === "leo")).toBe(true);

    const w2 = parseQuickAdd("Budget signoff waiting:@anna", ctx);
    expect(w2.waitingOn).toBeUndefined();
    expect(w2.title).toBe("Budget signoff waiting:@anna");
    expect(w2.choicesNeeded.length).toBe(1);
    expect(w2.choicesNeeded[0].required).toBe(true);
    expect(w2.choicesNeeded[0].target).toBe("waitingOn");
    expect(w2.choicesNeeded[0].key).toBe("waiting:@anna");

    const w3 = parseQuickAdd("Staging keys waiting:@bob", ctx);
    expect(w3.waitingOn).toBeUndefined();
    expect(w3.title).toBe("Staging keys waiting:@bob");
    expect(w3.warnings.some((w) => w.code === "unknown_person" && w.message.includes("@bob is not in People"))).toBe(true);
    expect(w3.choicesNeeded[0].required).toBe(false);
    expect(w3.choicesNeeded[0].target).toBe("waitingOn");
  });

  test("parses all date expressions strictly after today where applicable", async () => {
    // 2026-11-25 is Wednesday
    const wedCtx = await loadExampleContext("2026-11-25");

    expect(parseQuickAdd("Pay invoice today", wedCtx).due).toBe("2026-11-25");
    const fixBug = parseQuickAdd("Fix rounding bug tomorrow #risk !high @sam", wedCtx);
    expect(fixBug.valid).toBe(true);
    expect(fixBug.title).toBe("Fix rounding bug Sam Ortiz");
    expect(fixBug.due).toBe("2026-11-26");
    expect(fixBug.risk).toBe(true);
    expect(fixBug.priority).toBe("high");
    expect(fixBug.people).toEqual(["sam"]);

    const sendQuote = parseQuickAdd("Send quote fri #clients @maya", wedCtx);
    expect(sendQuote.valid).toBe(true);
    expect(sendQuote.title).toBe("Send quote Maya Chen");
    expect(sendQuote.due).toBe("2026-11-27");
    expect(sendQuote.project).toBe("clients");
    expect(sendQuote.people).toEqual(["maya"]);
    expect(parseQuickAdd("Sync wed", wedCtx).due).toBe("2026-12-02");
    expect(parseQuickAdd("Sync wednesday", wedCtx).due).toBe("2026-12-02");
    expect(parseQuickAdd("Call mon", wedCtx).due).toBe("2026-11-30");
    expect(parseQuickAdd("Deploy in 3 days", wedCtx).due).toBe("2026-11-28");
    expect(parseQuickAdd("Review in 1 day", wedCtx).due).toBe("2026-11-26");
    expect(parseQuickAdd("Retro in 2 weeks", wedCtx).due).toBe("2026-12-09");
    expect(parseQuickAdd("Prep next week", wedCtx).due).toBe("2026-11-30");
    expect(parseQuickAdd("Board meeting 2026-12-15", wedCtx).due).toBe("2026-12-15");

    // Invalid calendar date stays in title
    const invalidDate = parseQuickAdd("Check 2026-02-30 logs", wedCtx);
    expect(invalidDate.due).toBeUndefined();
    expect(invalidDate.title).toBe("Check 2026-02-30 logs");

    // On Friday 2026-11-27, "fri" -> +7 days (2026-12-04)
    const friCtx = await loadExampleContext("2026-11-27");
    expect(parseQuickAdd("Release fri", friCtx).due).toBe("2026-12-04");
    expect(parseQuickAdd("Check sun", friCtx).due).toBe("2026-11-29");
    expect(parseQuickAdd("Plan next week", friCtx).due).toBe("2026-11-30");

    // On Monday 2026-11-23, "next week" -> coming Monday strictly after today (2026-11-30)
    const monCtx = await loadExampleContext("2026-11-23");
    expect(parseQuickAdd("Plan next week", monCtx).due).toBe("2026-11-30");

    // On Sunday 2026-11-29, "next week" -> tomorrow Monday (2026-11-30)
    const sunCtx = await loadExampleContext("2026-11-29");
    expect(parseQuickAdd("Plan next week", sunCtx).due).toBe("2026-11-30");
  });

  test("detects repeat phrases without parsing due date and emits Recurring warning", async () => {
    const ctx = await loadExampleContext();

    const r1 = parseQuickAdd("Plan offsite every monday", ctx);
    expect(r1.valid).toBe(true);
    expect(r1.due).toBeUndefined();
    expect(r1.title).toBe("Plan offsite every monday");
    expect(r1.warnings.some((w) => w.code === "repeat_phrase" && w.message.includes("Recurring"))).toBe(
      true,
    );

    const r2 = parseQuickAdd("Check inbox every day", ctx);
    expect(r2.due).toBeUndefined();
    expect(r2.title).toBe("Check inbox every day");
    expect(r2.warnings.some((w) => w.code === "repeat_phrase" && w.message.includes("Recurring"))).toBe(
      true,
    );

    const r3 = parseQuickAdd("Sync every 2 weeks", ctx);
    expect(r3.due).toBeUndefined();
    expect(r3.title).toBe("Sync every 2 weeks");
    expect(r3.warnings.some((w) => w.code === "repeat_phrase" && w.message.includes("Recurring"))).toBe(
      true,
    );
  });

  test("applies choices to resolve ambiguity, create person, or keep token", async () => {
    const ctx = await loadExampleContext();

    // Resolve ambiguous @anna
    const resolvedAnna = parseQuickAdd("Book 1:1 with @anna", ctx, {
      "@anna": { action: "person", slug: "anna-k" },
    });
    expect(resolvedAnna.title).toBe("Book 1:1 with Anna Kowalska");
    expect(resolvedAnna.people).toEqual(["anna-k"]);
    expect(resolvedAnna.choicesNeeded).toEqual([]);

    // Resolve ambiguous waiting:@anna
    const resolvedWaiting = parseQuickAdd("Sign NDA waiting:@anna", ctx, {
      "waiting:@anna": { action: "person", slug: "anna-m" },
    });
    expect(resolvedWaiting.title).toBe("Sign NDA");
    expect(resolvedWaiting.waitingOn).toBe("anna-m");
    expect(resolvedWaiting.choicesNeeded).toEqual([]);

    // Resolve ambiguous #website-relaunch as project vs initiative
    const asProj = parseQuickAdd("#website-relaunch Review copy", ctx, {
      "#website-relaunch": { action: "project", slug: "website" },
    });
    expect(asProj.title).toBe("Review copy");
    expect(asProj.project).toBe("website");
    expect(asProj.initiative).toBeUndefined();
    expect(asProj.choicesNeeded).toEqual([]);

    const asInit = parseQuickAdd("#website-relaunch Review copy", ctx, {
      "#website-relaunch": { action: "initiative", slug: "website-relaunch" },
    });
    expect(asInit.title).toBe("Review copy");
    expect(asInit.initiative).toBe("website-relaunch");
    expect(asInit.project).toBeUndefined();
    expect(asInit.choicesNeeded).toEqual([]);

    // Create person choice previews slug and interpolates real name into title
    const createBob = parseQuickAdd("Ask @bob about the budget", ctx, {
      "@bob": { action: "create_person", name: "Bob", role: "Accountant" },
    });
    expect(createBob.title).toBe("Ask Bob about the budget");
    expect(createBob.people).toEqual(["bob"]);
    expect(createBob.warnings).toEqual([]);
    expect(createBob.choicesNeeded).toEqual([]);

    // If "bob" already exists, slug becomes "bob-2"
    const ctxWithBob: QuickAddContext = {
      ...ctx,
      people: [
        ...ctx.people,
        { slug: "bob", name: "Bob Existing", createdAt: "2026-10-01T00:00:00Z" } as Person,
      ],
    };
    const createBob2 = parseQuickAdd("Ask @bob-new about taxes", ctxWithBob, {
      "@bob-new": { action: "create_person", name: "Bob" },
    });
    expect(createBob2.people).toEqual(["bob-2"]);
    expect(createBob2.title).toBe("Ask Bob about taxes");

    // Keep choice preserves token in title and clears choicesNeeded
    const kept = parseQuickAdd("Email @anna about #website-relaunch", ctx, {
      "@anna": { action: "keep" },
      "#website-relaunch": { action: "keep" },
    });
    expect(kept.title).toBe("Email @anna about #website-relaunch");
    expect(kept.people).toEqual([]);
    expect(kept.project).toBeUndefined();
    expect(kept.initiative).toBeUndefined();
    expect(kept.choicesNeeded).toEqual([]);
  });

  test("marks empty title after token removal as invalid", async () => {
    const ctx = await loadExampleContext();

    for (const phrase of ["", "   ", "#risk tomorrow", "!high #clients"]) {
      const res = parseQuickAdd(phrase, ctx);
      expect(res.valid).toBe(false);
      expect(res.title).toBe("");
      expect(res.warnings.some((w) => w.code === "empty_title")).toBe(true);
    }
  });

  test("suggestPersonSlug generates valid unique non-reserved slugs", () => {
    expect(suggestPersonSlug("Bob", new Set())).toBe("bob");
    expect(suggestPersonSlug("Bob", new Set(["bob"]))).toBe("bob-2");
    expect(suggestPersonSlug("Bob", new Set(["bob", "bob-2"]))).toBe("bob-3");
    expect(suggestPersonSlug("Risk", new Set())).toBe("risk-1");
    expect(suggestPersonSlug("José García", new Set())).toBe("jose-garcia");
  });
});
