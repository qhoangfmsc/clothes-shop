/* The admin's second sign-in step: the six-digit code sent by email. Pure rules, the answers of the BE and the
   challenge kept across a reload. The screen is `TwoFactorStep`; the session is saved by `AuthProvider`. */

import { ApiError, api } from "./api";

/** What the BE answers to an admin's Google sign-in instead of tokens. */
export interface MfaChallenge {
  challengeId: string;
  /** Masked by the BE (`b***@domain`). */
  email: string;
  expiresAt: string;
  resendsLeft: number;
}

/** A challenge plus the two moments the screen needs after a reload. */
export interface PendingChallenge extends MfaChallenge {
  /** When the admin signed in with Google (ms): a resend is allowed for 15 minutes after this. */
  createdAt: number;
  /** When the resend button opens again (ms). */
  resendAvailableAt: number;
}

export const CODE_LENGTH = 6;
export const RESEND_COOLDOWN_MS = 60_000;
export const RESEND_WINDOW_MS = 15 * 60_000;
export const PENDING_KEY = "clothes_shop_mfa_challenge";

export function isMfaResponse(data: unknown): data is MfaChallenge & { mfaRequired: true } {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return d.mfaRequired === true && isChallenge(d);
}

function isChallenge(d: Record<string, unknown>): boolean {
  return typeof d.challengeId === "string" && d.challengeId !== "" && typeof d.email === "string" && typeof d.expiresAt === "string" && typeof d.resendsLeft === "number";
}

/* ── Clock ── */

/** Whole seconds until `target` (ms), rounded up, never below zero. */
export function secondsLeft(target: number, now: number): number {
  return Math.max(0, Math.ceil((target - now) / 1000));
}

export function formatClock(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

/* ── Code ── */

/** Digits only, at most six: what a typed or pasted value becomes. Kept as text so a leading zero survives. */
export function sanitizeCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

export function isCompleteCode(code: string): boolean {
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);
}

/* ── Challenge kept across a reload (this tab only) ── */

export function newPending(challenge: MfaChallenge, now: number): PendingChallenge {
  return { ...challenge, createdAt: now, resendAvailableAt: now + RESEND_COOLDOWN_MS };
}

export function savePending(pending: PendingChallenge): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    /* storage blocked: a reload simply asks for Google again */
  }
}

export function clearPending(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* storage blocked: nothing was kept */
  }
}

/** The kept challenge if it is still worth showing (within the 15-minute resend window and well formed); else it is removed and `null` returned. */
export function readPending(now: number): PendingChallenge | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data === "object" && data !== null) {
      const d = data as Record<string, unknown>;
      if (isChallenge(d) && typeof d.createdAt === "number" && typeof d.resendAvailableAt === "number" && now - d.createdAt <= RESEND_WINDOW_MS) return d as unknown as PendingChallenge;
    }
  } catch {
    /* unreadable: treated as missing */
  }
  clearPending();
  return null;
}

/* ── What to do with the API's answer ── */

/** `retry` type again · `resend` the code ran out, offer a new one · `restart` back to Google · `cooldown` wait 60 s · `later` try again later · `unknown` the default sentence. */
export type TwoFactorStepKind = "retry" | "resend" | "restart" | "cooldown" | "later" | "unknown";

export function twoFactorStep(error: unknown, context: { phase: "verify" | "resend"; expired: boolean }): TwoFactorStepKind {
  if (!(error instanceof ApiError)) return "unknown";
  switch (error.errorCode) {
    case 2220:
      return "retry";
    case 2221:
      return context.phase === "verify" && context.expired ? "resend" : "restart";
    case 2222:
    case 2223:
    case 2203:
      return "restart";
    case 2224:
      return "cooldown";
    case 2225:
    case 2301:
      return "later";
    case undefined:
      return error.status === 429 ? "later" : "unknown";
    default:
      return "unknown";
  }
}

/** A 429 the BE sends without a code (too many calls to `/api/auth/*`): its text is not for the visitor. */
export function isRateLimitedWithoutCode(error: unknown): boolean {
  return error instanceof ApiError && error.status === 429 && error.errorCode === undefined;
}

/* ── Calls ── */

export function resendTwoFactorCode(challengeId: string): Promise<{ expiresAt: string; resendsLeft: number }> {
  return api.post("/api/auth/2fa/resend", { challengeId });
}
