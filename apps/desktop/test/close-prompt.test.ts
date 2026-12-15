import { describe, expect, test } from "bun:test";
import { createClosePrompt } from "../src/main/close-prompt.ts";

describe("createClosePrompt", () => {
  test("asks the page and resolves with its answer", async () => {
    let requests = 0;
    let fallbacks = 0;
    const prompt = createClosePrompt({
      canAsk: () => true,
      request: () => {
        requests++;
      },
      fallback: async () => {
        fallbacks++;
        return true;
      },
    });

    const answer = prompt.ask();
    expect(requests).toBe(1);
    prompt.answer(true);

    await expect(answer).resolves.toBe(true);
    expect(fallbacks).toBe(0);
  });

  test("resolves false when the user cancels", async () => {
    const prompt = createClosePrompt({
      canAsk: () => true,
      request: () => {},
      fallback: async () => true,
    });
    const answer = prompt.ask();
    prompt.answer(false);
    await expect(answer).resolves.toBe(false);
  });

  test("uses the fallback when the page cannot ask", async () => {
    let requests = 0;
    const prompt = createClosePrompt({
      canAsk: () => false,
      request: () => {
        requests++;
      },
      fallback: async () => false,
    });
    await expect(prompt.ask()).resolves.toBe(false);
    expect(requests).toBe(0);
  });

  test("ignores answers nobody asked for", async () => {
    const prompt = createClosePrompt({
      canAsk: () => true,
      request: () => {},
      fallback: async () => true,
    });
    prompt.answer(true);
    const answer = prompt.ask();
    prompt.answer(false);
    prompt.answer(true);
    await expect(answer).resolves.toBe(false);
  });

  test("uses the fallback if sending the request fails", async () => {
    const prompt = createClosePrompt({
      canAsk: () => true,
      request: () => {
        throw new Error("page gone");
      },
      fallback: async () => true,
    });
    await expect(prompt.ask()).resolves.toBe(true);
  });
});
