"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { AuthUser } from "@/src/contexts/auth-context";
import { BRAND_NAME } from "@/src/lib/brand";
import { ApiError } from "@/src/lib/api";
import { canAccessAdmin } from "@/src/lib/permissions";
import { getRefreshToken } from "@/src/lib/session";
import GoogleSignInButton from "../login/_components/GoogleSignInButton";
import { buildAppLoginCallback, parseAppLoginParams } from "./_common/callback";
import { claimAppLogin, STATE_REFUSED } from "./_common/claim";

/* The same palette as the storefront's /login: the app has one colour scheme, none of its own for admin */
function Shell({ title, children }: { title?: string; children: ReactNode }) {
  const t = useTranslations("auth.login.app");
  const Brand = title ? "div" : "h1";
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[linear-gradient(160deg,var(--color-rose-milk)_0%,var(--bg-primary)_35%,var(--color-lavender-cream)_65%,var(--color-vanilla)_100%)] px-4 py-8">
      <section className="flex w-full max-w-[25rem] flex-col items-center gap-6 rounded-[var(--radius-lg)] border border-[var(--border-light)] bg-[rgba(251,248,241,0.65)] p-6 text-center shadow-[var(--shadow-lg)] backdrop-blur-xl sm:gap-8 sm:p-10">
        <Brand className="m-0 flex flex-col items-center gap-2 font-normal">
          <span className="font-display text-[2.25rem] font-normal leading-none tracking-[-0.04em] text-[var(--text-heading)]">{BRAND_NAME}</span>
          <span className="font-primary text-[0.6875rem] font-medium uppercase tracking-[0.3em] text-[var(--text-muted)]">{t("badge")}</span>
        </Brand>
        {title && <h1 className="m-0 font-display text-[1.5625rem] font-normal leading-none tracking-[-0.04em] text-[var(--text-heading)] sm:text-[1.875rem]">{title}</h1>}
        {children}
      </section>
    </main>
  );
}

const textClass = "m-0 font-primary text-base leading-[1.4] tracking-[-0.02em] text-[var(--text-secondary)]";
const alertClass = "m-0 font-primary text-base leading-[1.4] text-[var(--color-deep-rose)]";

/* Always Google, always the account chooser: whatever web session the browser holds is neither read nor reused,
   and only a sign-in finished on this page, for a state the BE still accepts, can hand a token over. */
export default function AppLoginContent() {
  const t = useTranslations("auth.login.app");
  const searchParams = useSearchParams();
  const params = useMemo(() => parseAppLoginParams(searchParams), [searchParams]);
  const [handing, setHanding] = useState(false);
  const [problem, setProblem] = useState<"denied" | "failed" | "expired" | null>(null);

  const handleSignedIn = useCallback(
    (user: AuthUser | null) => {
      if (!params) return;
      if (!canAccessAdmin(user)) {
        setProblem("denied");
        return;
      }
      const refreshToken = getRefreshToken();
      if (!refreshToken) {
        setProblem("failed");
        return;
      }
      setProblem(null);
      setHanding(true);
      /* The token leaves only once the BE has accepted this state as issued by it, still fresh and unused */
      claimAppLogin(params.state).then(
        () => window.location.replace(buildAppLoginCallback(params, refreshToken)),
        (error: unknown) => {
          setHanding(false);
          setProblem(error instanceof ApiError && error.errorCode === STATE_REFUSED ? "expired" : "failed");
        }
      );
    },
    [params]
  );

  if (!params) {
    return (
      <Shell title={t("invalid.title")}>
        <p role="alert" className={textClass}>
          {t("invalid.message")}
        </p>
      </Shell>
    );
  }

  if (problem === "expired") {
    return (
      <Shell title={t("expired.title")}>
        <p role="alert" className={textClass}>
          {t("expired.message")}
        </p>
      </Shell>
    );
  }

  if (handing) {
    return (
      <Shell>
        <p role="status" className={textClass}>
          {t("handing")}
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      {problem && (
        <p role="alert" className={alertClass}>
          {t(problem)}
        </p>
      )}
      <GoogleSignInButton requireConsent={false} selectAccount onSignedIn={handleSignedIn} />
    </Shell>
  );
}
