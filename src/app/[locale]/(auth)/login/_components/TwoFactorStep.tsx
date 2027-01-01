"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { useAuth, type AuthUser } from "@/src/contexts/auth-context";
import { useNow } from "@/src/hooks/use-now";
import { useErrorMessage } from "@/src/i18n/use-error-message";
import {
  RESEND_COOLDOWN_MS,
  clearPending,
  formatClock,
  isCompleteCode,
  isRateLimitedWithoutCode,
  resendTwoFactorCode,
  sanitizeCode,
  savePending,
  secondsLeft,
  twoFactorStep,
  type PendingChallenge,
} from "@/src/lib/two-factor";

interface TwoFactorStepProps {
  challenge: PendingChallenge;
  /** The code was right and the session is stored. */
  onVerified: (user: AuthUser) => void;
  /** Back to Google, with the reason when there is one. */
  onRestart: (reason: string | null) => void;
}

const LINK_BUTTON =
  "min-h-11 px-3 font-primary text-sm tracking-[-0.02em] text-[var(--text-secondary)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--text-heading)] disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50 motion-reduce:transition-none";

/* The admin's email code. Times are absolute moments read from the clock every second, so a sleeping tab or a reload stays right. */
export default function TwoFactorStep({ challenge, onVerified, onRestart }: TwoFactorStepProps) {
  const t = useTranslations("auth.login.twoFactor");
  const toErrorMessage = useErrorMessage();
  const { verifyTwoFactor } = useAuth();
  const [pending, setPending] = useState(challenge);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"verify" | "resend" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, syncNow] = useNow();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (busy === null) inputRef.current?.focus();
  }, [busy]);

  const expiresAt = Date.parse(pending.expiresAt);
  const left = secondsLeft(expiresAt, now);
  const expired = left === 0;
  const cooldown = secondsLeft(pending.resendAvailableAt, now);
  const canConfirm = isCompleteCode(code) && !expired && busy === null;
  const canResend = cooldown === 0 && busy === null;

  const keep = (next: PendingChallenge) => {
    setPending(next);
    savePending(next);
  };

  function fail(err: unknown, phase: "verify" | "resend") {
    const at = Date.now();
    syncNow();
    const message = isRateLimitedWithoutCode(err) ? t("rateLimited") : toErrorMessage(err, t("failed"));
    switch (twoFactorStep(err, { phase, expired: at >= expiresAt })) {
      case "restart":
        clearPending();
        onRestart(message);
        return;
      case "retry":
        setCode("");
        setError(message);
        return;
      case "resend":
        return; // the "expired" line and the resend button already say what to do
      case "cooldown":
        keep({ ...pending, resendAvailableAt: at + RESEND_COOLDOWN_MS });
        setError(message);
        return;
      default:
        setError(message);
    }
  }

  async function submitCode(event?: FormEvent) {
    event?.preventDefault();
    if (!canConfirm) return;
    setBusy("verify");
    setError(null);
    setNotice(null);
    try {
      const user = await verifyTwoFactor(pending.challengeId, code);
      clearPending();
      onVerified(user);
    } catch (err) {
      fail(err, "verify");
    } finally {
      setBusy(null);
    }
  }

  async function resend() {
    if (!canResend) return;
    setBusy("resend");
    setError(null);
    setNotice(null);
    try {
      const answer = await resendTwoFactorCode(pending.challengeId);
      const at = Date.now();
      syncNow();
      keep({ ...pending, expiresAt: answer.expiresAt, resendsLeft: answer.resendsLeft, resendAvailableAt: at + RESEND_COOLDOWN_MS });
      setCode("");
      setNotice(t("resent"));
    } catch (err) {
      fail(err, "resend");
    } finally {
      setBusy(null);
    }
  }

  const resendLabel = busy === "resend" ? t("resending") : cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("resend");

  return (
    <form onSubmit={submitCode} noValidate className="flex w-full max-w-[20rem] flex-col items-center gap-3 text-center">
      <h2 className="m-0 font-display text-[1.5rem] font-normal leading-none tracking-[-0.04em] text-[var(--text-heading)]">{t("title")}</h2>
      <p className="m-0 font-primary text-base leading-[1.4] tracking-[-0.02em] text-[var(--text-secondary)]">{t("instruction", { email: pending.email })}</p>

      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={t("codeLabel")}
        value={code}
        disabled={busy === "verify"}
        onChange={(event) => setCode(sanitizeCode(event.target.value))}
        className="h-14 w-full rounded-[var(--radius-pill)] border border-[var(--border-default)] bg-[var(--color-white)] px-6 text-center font-primary text-[1.5rem] tracking-[0.4em] text-[var(--text-heading)] shadow-[var(--shadow-sm)] outline-none focus-visible:border-[var(--text-heading)] disabled:opacity-60"
      />

      <p className="m-0 font-primary text-sm tracking-[-0.02em] text-[var(--text-muted)]">{expired ? t("expired") : t("expiresIn", { time: formatClock(left) })}</p>
      {error && (
        <p role="alert" className="m-0 font-primary text-sm leading-[1.4] text-[var(--color-deep-rose)]">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 font-primary text-sm leading-[1.4] text-[var(--text-secondary)]">
          {notice}
        </p>
      )}

      <button
        type="submit"
        disabled={!canConfirm}
        className="min-h-12 w-full rounded-[var(--radius-pill)] bg-[var(--text-heading)] px-8 font-primary text-base font-medium tracking-[-0.02em] text-[var(--color-white)] transition-opacity duration-150 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
      >
        {busy === "verify" ? t("verifying") : t("submit")}
      </button>

      <div className="flex flex-wrap items-center justify-center gap-x-2">
        {pending.resendsLeft > 0 && (
          <>
            <button type="button" onClick={resend} disabled={!canResend} className={LINK_BUTTON}>
              {resendLabel}
            </button>
            <span className="font-primary text-xs text-[var(--text-muted)]">{t("resendsLeft", { count: pending.resendsLeft })}</span>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          clearPending();
          onRestart(null);
        }}
        className={LINK_BUTTON}
      >
        {t("back")}
      </button>
    </form>
  );
}
