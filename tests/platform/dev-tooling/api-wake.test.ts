import { describe, expect, it } from "vitest";
import { wakeApi } from "@/tests/_support/api-wake";

/* A sleeping API (specs/platform/dev-tooling.md, flows GATE-12 and GATE-12E); a fake clock keeps the tests instant. */

function clock() {
  let t = 0;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

describe("GATE-12 wakeApi stops waiting as soon as the API answers", () => {
  it("answers on the third try: reports awake and the number of tries", async () => {
    const c = clock();
    let calls = 0;
    const get = (async () => {
      if (++calls < 3) throw new TypeError("fetch failed");
      return new Response("ok");
    }) as typeof fetch;

    const result = await wakeApi("https://api.test", { get, ...c, intervalMs: 5_000 });

    expect(result).toEqual({ awake: true, attempts: 3 });
    expect(c.sleeps).toEqual([5_000, 5_000]);
  });

  it("asks the API root, with a time limit on every try", async () => {
    const c = clock();
    const seen: { url: string; hasSignal: boolean }[] = [];
    const get = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), hasSignal: !!init?.signal });
      return new Response("ok");
    }) as typeof fetch;

    await wakeApi("https://api.test", { get, ...c });

    expect(seen).toEqual([{ url: "https://api.test/", hasSignal: true }]);
  });
});

describe("GATE-12E wakeApi gives up at the time limit without throwing", () => {
  it("never answers: stops once the total time is used, reports not awake", async () => {
    const c = clock();
    const get = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;

    const result = await wakeApi("https://api.test", { get, ...c, totalMs: 20_000, intervalMs: 5_000 });

    expect(result).toEqual({ awake: false, attempts: 5 });
    expect(c.now()).toBe(20_000);
  });

  it("an HTTP 404 still counts as awake (the server is up, the path is just not served)", async () => {
    const c = clock();
    const get = (async () => new Response("no", { status: 404 })) as typeof fetch;

    expect(await wakeApi("https://api.test", { get, ...c })).toEqual({ awake: true, attempts: 1 });
  });
});
