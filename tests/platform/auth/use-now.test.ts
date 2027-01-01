import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNow } from "@/src/hooks/use-now";

/* The clock behind the code countdown (specs/platform/auth.md, flow TF-11). */

const START = Date.parse("2027-01-01T10:00:00.500Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

describe("TF-11 useNow", () => {
  it("starts at the current time and ticks on each whole second, not a second after mounting", () => {
    const { result } = renderHook(() => useNow());
    expect(result.current[0]).toBe(START);

    act(() => void vi.advanceTimersByTime(499));
    expect(result.current[0]).toBe(START);

    act(() => void vi.advanceTimersByTime(1));
    expect(result.current[0]).toBe(START + 500);

    act(() => void vi.advanceTimersByTime(3000));
    expect(result.current[0]).toBe(START + 3500);
  });

  it("sync brings the time up to date at once", () => {
    const { result } = renderHook(() => useNow());

    vi.setSystemTime(START + 300);
    act(() => result.current[1]());

    expect(result.current[0]).toBe(START + 300);
  });

  it("stops ticking when the screen goes away", () => {
    const { result, unmount } = renderHook(() => useNow());
    unmount();

    expect(vi.getTimerCount()).toBe(0);
    act(() => void vi.advanceTimersByTime(5000));
    expect(result.current[0]).toBe(START);
  });
});
