import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DataStore,
  type ClockSnapshot,
  type CoreBlockChangedEvent,
} from "@intheloop/core";
import { DayClock, type DayChangedInfo } from "../src/main/day-clock.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "..", "data.example");

describe("DayClock", () => {
  test("computes clock snapshots and detects dayChanged and blockChanged transitions", async () => {
    const root = mkdtempSync(join(tmpdir(), "um2-clock-"));
    cpSync(EXAMPLE, root, { recursive: true });

    try {
      const store = await DataStore.open(root);
      // data.example config timezone is Europe/London (UTC+0 in Nov)
      // Tuesday 2026-11-24 10:15 Europe/London = 10:15Z -> Deep work (09:00-11:30)
      let currentNow = new Date("2026-11-24T10:15:00Z");

      const clocks: ClockSnapshot[] = [];
      const dayChanges: DayChangedInfo[] = [];
      const blockChanges: CoreBlockChangedEvent[] = [];

      const clock = new DayClock({
        getStore: () => store,
        now: () => currentNow,
        intervalMs: 60_000,
        onClock: (snap) => clocks.push(snap),
        onDayChanged: (ev) => dayChanges.push(ev),
        onBlockChanged: (ev) => blockChanges.push(ev),
      });

      const first = clock.tick();
      expect(first.today).toBe("2026-11-24");
      expect(first.time).toBe("10:15");
      expect(first.currentBlock?.name).toBe("Deep work");
      expect(dayChanges).toEqual([]);
      expect(blockChanges).toEqual([]);

      // Move to 11:30 Europe/London -> Inbox and messages
      currentNow = new Date("2026-11-24T11:30:00Z");
      clock.tick();
      expect(dayChanges).toEqual([]);
      expect(blockChanges.length).toBe(1);
      expect(blockChanges[0].block?.name).toBe("Inbox and messages");
      expect(blockChanges[0].previousBlock?.name).toBe("Deep work");

      // Move to next day 2026-11-25 10:15 Europe/London -> dayChanged + blockChanged
      currentNow = new Date("2026-11-25T10:15:00Z");
      clock.tick();
      expect(dayChanges).toEqual([{ today: "2026-11-25", previousToday: "2026-11-24" }]);
      expect(blockChanges.length).toBe(2);
      expect(blockChanges[1].block?.name).toBe("Deep work");

      clock.start();
      expect(clocks.length).toBe(4);
      clock.stop();

      // reset() clears lastToday and lastBlock so switching workspaces emits no false transitions
      clock.reset();
      currentNow = new Date("2026-11-26T12:15:00Z"); // Lunch (break) on a different day
      clock.tick();
      expect(dayChanges.length).toBe(1);
      expect(blockChanges.length).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
