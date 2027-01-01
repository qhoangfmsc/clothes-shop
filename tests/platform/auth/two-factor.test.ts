import { describe, expect, it } from "vitest";
import { ApiError } from "@/src/lib/api";
import {
  PENDING_KEY,
  RESEND_COOLDOWN_MS,
  RESEND_WINDOW_MS,
  clearPending,
  formatClock,
  isCompleteCode,
  isMfaResponse,
  newPending,
  readPending,
  sanitizeCode,
  savePending,
  secondsLeft,
  twoFactorStep,
  type MfaChallenge,
} from "@/src/lib/two-factor";

/* The pure half of the admin two-step sign-in (specs/platform/auth.md, flows TF-10 and TF-10E). */

const NOW = Date.parse("2027-01-01T10:00:00.000Z");
const CHALLENGE: MfaChallenge = { challengeId: "c-1", email: "b***@example.com", expiresAt: new Date(NOW + 5 * 60_000).toISOString(), resendsLeft: 3 };

describe("TF-10 the wire format and the clock", () => {
  it("recognises the admin answer of POST /api/auth/google and nothing else", () => {
    expect(isMfaResponse({ mfaRequired: true, ...CHALLENGE })).toBe(true);
    expect(isMfaResponse({ accessToken: "a", refreshToken: "r", user: {} })).toBe(false);
    expect(isMfaResponse({ mfaRequired: true, challengeId: "c-1" })).toBe(false);
    expect(isMfaResponse({ mfaRequired: false, ...CHALLENGE })).toBe(false);
    expect(isMfaResponse(null)).toBe(false);
  });

  it("counts whole seconds up, never below zero", () => {
    expect(secondsLeft(NOW + 300_000, NOW)).toBe(300);
    expect(secondsLeft(NOW + 1_001, NOW)).toBe(2);
    expect(secondsLeft(NOW, NOW)).toBe(0);
    expect(secondsLeft(NOW - 5_000, NOW)).toBe(0);
  });

  it("shows minutes and seconds with two digits each", () => {
    expect(formatClock(300)).toBe("05:00");
    expect(formatClock(65)).toBe("01:05");
    expect(formatClock(9)).toBe("00:09");
    expect(formatClock(0)).toBe("00:00");
  });

  it("keeps digits only, at most six, and keeps a leading zero", () => {
    expect(sanitizeCode("012 345")).toBe("012345");
    expect(sanitizeCode("12-34ab56789")).toBe("123456");
    expect(sanitizeCode("abc")).toBe("");
    expect(sanitizeCode("000123")).toBe("000123");
  });

  it("calls a code complete only with exactly six digits", () => {
    expect(isCompleteCode("012345")).toBe(true);
    expect(isCompleteCode("12345")).toBe(false);
    expect(isCompleteCode("1234567")).toBe(false);
    expect(isCompleteCode("12345a")).toBe(false);
  });
});

describe("TF-10 the challenge kept across a reload", () => {
  it("starts the resend lock at the moment of sign-in", () => {
    const pending = newPending(CHALLENGE, NOW);

    expect(pending).toMatchObject({ ...CHALLENGE, createdAt: NOW, resendAvailableAt: NOW + RESEND_COOLDOWN_MS });
    expect(RESEND_COOLDOWN_MS).toBe(60_000);
  });

  it("saves, reads back and clears it", () => {
    const pending = newPending(CHALLENGE, NOW);

    savePending(pending);
    expect(readPending(NOW + 1_000)).toEqual(pending);

    clearPending();
    expect(readPending(NOW + 1_000)).toBeNull();
  });

  it("keeps it in the tab's own storage, not the shared one", () => {
    savePending(newPending(CHALLENGE, NOW));

    expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull();
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("is still good fifteen minutes after sign-in, and gone one moment later", () => {
    savePending(newPending(CHALLENGE, NOW));

    expect(readPending(NOW + RESEND_WINDOW_MS)).not.toBeNull();
    expect(readPending(NOW + RESEND_WINDOW_MS + 1)).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });
});

describe("TF-10E a challenge that cannot be trusted is dropped", () => {
  it.each([
    ["not JSON", "{oops"],
    ["not an object", "42"],
    ["a field missing", JSON.stringify({ challengeId: "c-1", email: "b***@x", expiresAt: CHALLENGE.expiresAt, createdAt: NOW })],
    ["a wrong type", JSON.stringify({ ...newPending(CHALLENGE, NOW), resendsLeft: "3" })],
    ["an empty id", JSON.stringify({ ...newPending(CHALLENGE, NOW), challengeId: "" })],
  ])("%s", (_name, raw) => {
    sessionStorage.setItem(PENDING_KEY, raw);

    expect(readPending(NOW)).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("reads nothing when the storage is blocked", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("blocked");
    };
    try {
      expect(readPending(NOW)).toBeNull();
    } finally {
      Storage.prototype.getItem = original;
    }
  });
});

describe("TF-10 what to do with each answer of the API", () => {
  const api = (status: number, code?: number) => new ApiError("", status, code);
  const verify = (error: unknown, expired = false) => twoFactorStep(error, { phase: "verify", expired });
  const resend = (error: unknown) => twoFactorStep(error, { phase: "resend", expired: false });

  it("a wrong code (2220) lets the visitor type again", () => {
    expect(verify(api(401, 2220))).toBe("retry");
  });

  it("an expired code (2221) invites a resend only when the time is really up, else starts over", () => {
    expect(verify(api(401, 2221), true)).toBe("resend");
    expect(verify(api(401, 2221), false)).toBe("restart");
    expect(resend(api(401, 2221))).toBe("restart");
  });

  it.each([
    [401, 2222],
    [429, 2223],
    [403, 2203],
  ])("HTTP %i / %i sends the visitor back to sign in", (status, code) => {
    expect(verify(api(status, code))).toBe("restart");
    expect(resend(api(status, code))).toBe("restart");
  });

  it("a resend asked too soon (2224) starts the countdown", () => {
    expect(resend(api(429, 2224))).toBe("cooldown");
  });

  it.each([
    [429, 2225],
    [503, 2301],
    [429, undefined],
  ])("HTTP %i / %s asks to try again later and stays", (status, code) => {
    expect(verify(api(status, code))).toBe("later");
    expect(resend(api(status, code))).toBe("later");
  });
});

describe("TF-10E an answer nobody planned for", () => {
  it.each([
    ["a server error", new ApiError("", 500)],
    ["an unknown code", new ApiError("", 401, 9999)],
    ["a plain 401", new ApiError("", 401)],
    ["a network failure", new TypeError("fetch failed")],
    ["nothing at all", undefined],
  ])("%s stays on the screen with the default sentence", (_name, error) => {
    expect(twoFactorStep(error, { phase: "verify", expired: false })).toBe("unknown");
  });
});
