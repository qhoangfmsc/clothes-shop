"use client";

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { API_URL, toApiError } from "@/src/lib/api";
import {
  SESSION_EXPIRED_EVENT,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  revokeSessionOnServer,
  saveAccessToken,
  saveTokens,
} from "@/src/lib/session";
import { isMfaResponse, type MfaChallenge } from "@/src/lib/two-factor";
import { usePathname } from "@/src/i18n/navigation";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  provider: string | null;
  providerId: string | null;
  role: string;
  status: string;
  permissions?: string[];
  createdAt: string;
  updatedAt: string;
}

/** What Google's sign-in led to: a session, or (admins) an email code still to be entered. */
export type LoginResult = { status: "signedIn"; user: AuthUser } | { status: "mfa"; challenge: MfaChallenge };

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** Resolves with the outcome, so the caller need not wait for a re-render to know who signed in. An admin gets `mfa`: no token yet. */
  login: (idToken: string) => Promise<LoginResult>;
  /** The admin's second step: the six-digit code. Resolves with the account, the session is stored. */
  verifyTwoFactor: (challengeId: string, code: string) => Promise<AuthUser>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  login: async () => {
    throw new Error("AuthProvider is missing");
  },
  verifyTwoFactor: async () => {
    throw new Error("AuthProvider is missing");
  },
  logout: () => {},
  refresh: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

/** Email of the last Google account that signed in. Survives logout on purpose: it is only a hint for the next Google popup. */
const LAST_GOOGLE_EMAIL_KEY = "clothes_shop_last_google_email";

/** Last page the user was on (path + query, no locale prefix). Kept across logout / session expiry so signing in again returns there. */
const LAST_PAGE_KEY = "clothes_shop_last_page";
/** Pages that are never a return target (they would bounce straight back to sign-in). */
const NO_RETURN_PATHS = ["/login", "/unauthorized", "/app-login"];

function isReturnPath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  const base = path.split(/[?#]/)[0];
  return !NO_RETURN_PATHS.some((p) => base === p || base.startsWith(`${p}/`));
}

/** Where to send the user after signing in on `/login`: the last page they used, or `undefined`. */
export function readLastPage(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const path = localStorage.getItem(LAST_PAGE_KEY);
    return path && isReturnPath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

/** Renders nothing; records the current page on every navigation. Its own re-render never touches `useAuth()` consumers. */
function LastPageTracker() {
  const pathname = usePathname();
  useEffect(() => {
    const path = `${pathname}${window.location.search}`;
    if (!isReturnPath(path)) return;
    try {
      localStorage.setItem(LAST_PAGE_KEY, path);
    } catch {
      /* storage blocked — sign-in falls back to the home page */
    }
  }, [pathname]);
  return null;
}

/** The last Google account used on this device, or `undefined` (server, no history, storage blocked). */
export function readLastGoogleEmail(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return localStorage.getItem(LAST_GOOGLE_EMAIL_KEY) || undefined;
  } catch {
    return undefined;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  /** Fetch /auth/me with stored token */
  const fetchMe = useCallback(async (accessToken: string): Promise<AuthUser | null> => {
    try {
      const res = await fetch(`${API_URL}/api/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.user ?? null;
    } catch {
      return null;
    }
  }, []);

  /** Try refresh token to get new access token */
  const tryRefresh = useCallback(async (): Promise<string | null> => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return null;

    try {
      const res = await fetch(`${API_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      saveAccessToken(data.accessToken);
      setUser(data.user);
      return data.accessToken;
    } catch {
      return null;
    }
  }, []);

  /** Store a session the BE just issued: tokens, the account hint and the user */
  const startSession = useCallback((data: { accessToken: string; refreshToken: string; user: AuthUser }) => {
    saveTokens(data.accessToken, data.refreshToken);
    try {
      if (data.user?.email) localStorage.setItem(LAST_GOOGLE_EMAIL_KEY, data.user.email);
    } catch {
      /* storage blocked — next sign-in just shows the account chooser */
    }
    setUser(data.user);
    return data.user;
  }, []);

  /** Google login — send idToken to BE. A guest gets a session; an admin gets a challenge and no token. */
  const login = useCallback(
    async (idToken: string): Promise<LoginResult> => {
      const res = await fetch(`${API_URL}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      if (!res.ok) throw await toApiError(res);

      const data = await res.json();
      if (isMfaResponse(data)) {
        const { challengeId, email, expiresAt, resendsLeft } = data;
        return { status: "mfa", challenge: { challengeId, email, expiresAt, resendsLeft } };
      }
      return { status: "signedIn", user: startSession(data) };
    },
    [startSession]
  );

  /** The admin's six-digit code (as text: a leading zero counts) */
  const verifyTwoFactor = useCallback(
    async (challengeId: string, code: string) => {
      const res = await fetch(`${API_URL}/api/auth/2fa/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId, code }),
      });
      if (!res.ok) throw await toApiError(res);
      return startSession(await res.json());
    },
    [startSession]
  );

  /** Logout — clear tokens and user at once, then tell the BE to revoke them */
  const logout = useCallback(() => {
    const access = getAccessToken();
    const refresh = getRefreshToken();
    clearTokens();
    setUser(null);
    void revokeSessionOnServer(access, refresh);
  }, []);

  /** Manual refresh */
  const refresh = useCallback(async () => {
    const newToken = await tryRefresh();
    if (!newToken) {
      logout();
    }
  }, [tryRefresh, logout]);

  /** A refresh failed elsewhere (authApi / useApiAuth) and dropped the tokens — sign out here too */
  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  /** On mount: check existing session */
  useEffect(() => {
    const init = async () => {
      const token = getAccessToken();
      if (token) {
        const me = await fetchMe(token);
        if (me) {
          setUser(me);
        } else {
          // Token expired — try refresh
          const newToken = await tryRefresh();
          if (!newToken) {
            clearTokens();
          }
        }
      }
      setIsLoading(false);
    };
    init();
  }, [fetchMe, tryRefresh]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        login,
        verifyTwoFactor,
        logout,
        refresh,
      }}
    >
      <LastPageTracker />
      {children}
    </AuthContext.Provider>
  );
}
