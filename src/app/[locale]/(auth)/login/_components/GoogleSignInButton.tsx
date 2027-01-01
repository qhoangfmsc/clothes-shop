"use client";

import { useEffect, useState } from "react";
import { Link, useRouter } from "@/src/i18n/navigation";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { useErrorMessage } from "@/src/i18n/use-error-message";
import { useGoogleLogin } from "@react-oauth/google";
import { readLastGoogleEmail, readLastPage, useAuth, type AuthUser } from "@/src/contexts/auth-context";
import Checkbox from "@/src/app/[locale]/_components/Checkbox";
import { isRateLimitedWithoutCode, newPending, readPending, savePending, type PendingChallenge } from "@/src/lib/two-factor";
import TwoFactorStep from "./TwoFactorStep";

const CONSENT_LINK_CLASS =
  "text-[var(--text-heading)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--accent-primary)] motion-reduce:transition-none";

const GoogleLogo = () => {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A10.96 10.96 0 0 0 1 12c0 1.77.42 3.44 1.18 4.93l3.66-2.84z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
};

interface GoogleSignInButtonProps {
  /** Leave the page after signing in: back to the last page used (home when unknown). Only for the `/login` page —
   *  the popup and the private-page modal sit on the page the user is already on, so they stay put. */
  redirectAfterLogin?: boolean;
  /** Ask for the terms and privacy tick before Google opens (default). Off only where the visitor is staff signing in to the admin app. */
  requireConsent?: boolean;
  /** Always show Google's account chooser (no remembered account is pre-selected), so the visitor sees and picks the account. */
  selectAccount?: boolean;
  /** Called once, after a successful sign-in has stored the session (for an admin: after the email code), with the account the API signed in. */
  onSignedIn?: (user: AuthUser) => void;
}

export default function GoogleSignInButton({ redirectAfterLogin = false, requireConsent = true, selectAccount = false, onSignedIn }: GoogleSignInButtonProps) {
  const t = useTranslations("auth.login.google");
  const toErrorMessage = useErrorMessage();
  const tConsent = useTranslations("auth.login.consent");
  const router = useRouter();
  const { login } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Not remembered: every sign-in starts unticked, so consent is given each time */
  const [accepted, setAccepted] = useState(false);
  const canSignIn = (accepted || !requireConsent) && !isLoading;
  /* Read once, on the first render: useGoogleLogin hands its options to Google only when the client
     is created, so a value that arrives later would be ignored. */
  const [lastEmail] = useState(readLastGoogleEmail);
  /* An admin's email code still to be entered; kept in the tab so a reload does not lose it */
  const [challenge, setChallenge] = useState<PendingChallenge | null>(null);
  useEffect(() => setChallenge(readPending(Date.now())), []);

  const signedIn = (user: AuthUser) => {
    onSignedIn?.(user);
    if (redirectAfterLogin) router.push(readLastPage() ?? "/");
  };

  // authorization_code flow: Google popup → auth code → exchanged client-side for an access_token → user info goes to the BE.
  const googleLogin = useGoogleLogin({
    flow: "auth-code",
    onSuccess: async (codeResponse) => {
      setIsLoading(true);
      setError(null);
      try {
        // Send the authorization code to BE for exchange
        const result = await login(codeResponse.code);
        if (result.status === "mfa") {
          const pending = newPending(result.challenge, Date.now());
          savePending(pending);
          setChallenge(pending);
          return;
        }
        signedIn(result.user);
      } catch (err) {
        setError(isRateLimitedWithoutCode(err) ? t("rateLimited") : toErrorMessage(err, t("failed")));
      } finally {
        setIsLoading(false);
      }
    },
    onError: () => {
      setError(t("cancelled"));
    },
    /* Returning user: point Google at the account they used last (login_hint) so the popup skips the
       account chooser and they only confirm. No history → Google's default behaviour. */
    hint: selectAccount ? undefined : lastEmail,
    select_account: selectAccount || undefined,
  });

  if (challenge) {
    return (
      <TwoFactorStep
        challenge={challenge}
        onVerified={(user) => {
          setChallenge(null);
          signedIn(user);
        }}
        onRestart={(reason) => {
          setChallenge(null);
          setError(reason);
        }}
      />
    );
  }

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-2)" }}>
      <motion.button
        onClick={() => {
          setError(null);
          googleLogin();
        }}
        disabled={!canSignIn}
        whileHover={canSignIn ? { scale: 1.02, opacity: 0.9 } : {}}
        whileTap={canSignIn ? { scale: 0.98 } : {}}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "var(--space-3)",
          background: "var(--color-white)",
          color: "var(--text-heading)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-pill)",
          padding: "0.875rem 2rem",
          fontSize: "var(--text-md)",
          fontFamily: "var(--font-primary)",
          fontWeight: 500,
          letterSpacing: "-0.02em",
          cursor: isLoading ? "wait" : canSignIn ? "pointer" : "not-allowed",
          boxShadow: "var(--shadow-sm)",
          transition: `opacity var(--duration-fast) var(--ease-default), transform var(--duration-fast) var(--ease-default), box-shadow var(--duration-fast) var(--ease-default), border-color var(--duration-fast) var(--ease-default)`,
          width: "100%",
          maxWidth: "20rem",
          opacity: canSignIn ? 1 : isLoading ? 0.7 : 0.5,
        }}
      >
        {isLoading ? (
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
            style={{
              width: "1.25rem",
              height: "1.25rem",
              borderRadius: "50%",
              border: "2px solid var(--border-default)",
              borderTopColor: "var(--text-heading)",
            }}
          />
        ) : (
          <GoogleLogo />
        )}
        <span>{isLoading ? t("signingIn") : t("continue")}</span>
      </motion.button>

      {/* Terms & privacy consent — the Google button above stays disabled until it is ticked.
          Links open in a new tab so the sign-in state is not lost while reading. */}
      {requireConsent && (
        <label className="mt-2 flex w-full max-w-[20rem] cursor-pointer items-start gap-3 text-left font-primary text-sm leading-[140%] tracking-[-0.02em] text-[var(--text-secondary)]">
          <Checkbox
            className="mt-0.5"
            checked={accepted}
            onCheckedChange={setAccepted}
            disabled={isLoading}
          />
          <span>
            {tConsent.rich("label", {
              terms: (chunks) => (
                <Link href="/terms" target="_blank" rel="noopener noreferrer" className={CONSENT_LINK_CLASS}>
                  {chunks}
                </Link>
              ),
              privacy: (chunks) => (
                <Link href="/privacy" target="_blank" rel="noopener noreferrer" className={CONSENT_LINK_CLASS}>
                  {chunks}
                </Link>
              ),
            })}
          </span>
        </label>
      )}

      {requireConsent && !accepted && (
        <p
          style={{
            color: "var(--text-muted)",
            fontSize: "var(--text-xs)",
            fontFamily: "var(--font-primary)",
            textAlign: "center",
          }}
        >
          {tConsent("hint")}
        </p>
      )}

      {error && (
        <motion.p
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            color: "#c53030",
            fontSize: "var(--text-sm)",
            fontFamily: "var(--font-primary)",
            textAlign: "center",
          }}
        >
          {error}
        </motion.p>
      )}
    </div>
  );
}
