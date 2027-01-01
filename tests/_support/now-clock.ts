import { vi } from "vitest";

/* A clock a test can move by hand, standing in for `useNow` (src/hooks/use-now.ts) so no test waits for a real second.
   The test fakes `Date` only (`vi.useFakeTimers({ toFake: ["Date"] })`); `advance` moves it and lets the screen see the new time. */

let value = Date.now();
const listeners = new Set<() => void>();

export const testClock = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: () => value,
  /** Show the screen the time `Date.now()` says right now. */
  sync() {
    value = Date.now();
    listeners.forEach((listener) => listener());
  },
  /** Move `Date` forward and show the screen. */
  advance(ms: number) {
    vi.setSystemTime(Date.now() + ms);
    testClock.sync();
  },
};
