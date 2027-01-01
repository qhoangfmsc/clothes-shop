import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppLoginContent from "@/src/app/[locale]/(auth)/app-login/AppLoginContent";
import { PERMISSIONS } from "@/src/lib/permissions";
import { API, REFRESH_KEY } from "@/tests/_support/api";
import { google } from "@/tests/_support/google";
import { IDENTITIES, type IdentityName } from "@/tests/_support/identities";
import { msg } from "@/tests/_support/messages";
import { navigation } from "@/tests/_support/navigation";
import { server } from "@/tests/_support/msw-server";
import { renderApp } from "@/tests/_support/render";

/* /app-login: the page the admin desktop app opens in the browser (specs/platform/auth.md, flows APP-3 … APP-14).
   It always goes through Google's account chooser, then hands the new refresh token to http://127.0.0.1:<port>/callback;
   here that move is recorded, not performed. */

const STATE = "k3J9x_Q-2mN8vB4tYw7ZpA";
const CALLBACK = (token: string) => `http://127.0.0.1:53682/callback#refreshToken=${token}&state=${STATE}`;

const open = (search = `port=53682&state=${STATE}`) => {
  navigation.searchParams = new URLSearchParams(search);
};

/** `window.location` whose `replace`/`assign` only record where they were told to go (jsdom cannot leave the page) */
function recordLocation() {
  const original = window.location;
  const calls = { replace: [] as string[], assign: [] as string[] };
  const copy: Record<string, unknown> = {
    replace: (url: string) => void calls.replace.push(url),
    assign: (url: string) => void calls.assign.push(url),
    reload: () => {},
    toString: () => original.href,
  };
  for (const key of ["origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash"] as const) copy[key] = original[key];
  Object.defineProperty(copy, "href", { get: () => original.href, set: (url: string) => void calls.assign.push(url), enumerable: true });
  Object.defineProperty(window, "location", { configurable: true, value: copy });
  return { calls, restore: () => Object.defineProperty(window, "location", { configurable: true, value: original }) };
}

/* What the page asked the BE to claim; by default the BE accepts */
let claims: { token: string | null; body: unknown }[] = [];
const claimReplies = (reply: () => Response) =>
  server.use(
    http.post(`${API}/api/auth/app-login/claim`, async ({ request }) => {
      claims.push({ token: request.headers.get("authorization"), body: await request.json() });
      return reply();
    })
  );
const claimAccepted = () => new HttpResponse(null, { status: 204 });
const claimRefused = (status: number, errorCode?: number) => () => HttpResponse.json({ message: "no", errorCode }, { status });

let where: ReturnType<typeof recordLocation>;
beforeEach(() => {
  where = recordLocation();
  claims = [];
  claimReplies(claimAccepted);
});
afterEach(() => where.restore());

const googleButton = () => screen.queryByRole("button", { name: msg("auth.login.google.continue") });
const signedInAs = (who: IdentityName, refreshToken = "r1") => () => HttpResponse.json({ accessToken: "a1", refreshToken, user: IDENTITIES[who] });
/** Presses the Google button and plays the popup: Google returns a code and the API answers with `reply` */
const signInWithGoogle = async (reply: () => Response) => {
  server.use(http.post(`${API}/api/auth/google`, reply));
  await userEvent.click(googleButton()!);
  await google.succeed("code-1");
};

describe("APP-3 a guest (khách) opens the page", () => {
  it("shows the mark, the admin badge, the title and a Google button that is ready, and nothing else", async () => {
    open();
    await renderApp(<AppLoginContent />);

    expect(screen.getByRole("heading", { level: 1, name: /ADMIN/ })).toBeInTheDocument();
    expect(screen.getByText(msg("auth.login.app.badge"))).toBeInTheDocument();
    expect(screen.queryByText("Đăng nhập", { exact: true })).toBeNull(); // no separate "Sign in" title
    expect(googleButton()).toBeEnabled();
    expect(screen.queryByRole("checkbox")).toBeNull(); // no terms tick for staff
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(where.calls.replace).toEqual([]);
  });
});

describe("APP-3S the browser already has a web session, for a user", () => {
  it("still offers only Google: it neither reuses that session, nor names its owner, nor leaves", async () => {
    open();
    await renderApp(<AppLoginContent />, { as: "user" });

    expect(googleButton()).toBeEnabled();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(document.body.textContent).not.toContain(IDENTITIES.user!.email);
    expect(where.calls.replace).toEqual([]);
    expect(where.calls.assign).toEqual([]);
  });

  it("makes Google show the account chooser, even though an account was used before", async () => {
    localStorage.setItem("clothes_shop_last_google_email", IDENTITIES.user!.email);
    open();
    await renderApp(<AppLoginContent />, { as: "user" });

    expect(google.options?.select_account).toBe(true);
    expect(google.options?.hint).toBeUndefined();
  });

  it("hands over the account chosen in Google, not the one already signed in on the web", async () => {
    open();
    await renderApp(<AppLoginContent />, { as: "user" }); // the web session holds "test-refresh"

    await signInWithGoogle(signedInAs("adminFull", "r-chosen"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-chosen")]));
  });
});

describe("APP-4 an admin (admin đủ quyền) signs in on the page", () => {
  it("goes to the callback once, with the refresh token the API just issued and the state, using replace", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("adminFull", "r-fresh"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-fresh")]));
    expect(where.calls.assign).toEqual([]);
    expect(navigation.router.push).not.toHaveBeenCalled(); // no "back to the last page"
    expect(screen.getByText(msg("auth.login.app.handing"))).toBeInTheDocument();
  });
});

describe("APP-4L a limited admin (admin thiếu quyền) signs in on the page", () => {
  it("goes to the callback too: the admin role is enough to use the app", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("adminLimited", "r-staff"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-staff")]));
  });
});

describe("APP-11 the admin's email code, for an admin (admin đủ quyền)", () => {
  const challenge = () =>
    HttpResponse.json(
      { mfaRequired: true, challengeId: "c-1", email: "a***@example.com", expiresAt: new Date(Date.now() + 300_000).toISOString(), resendsLeft: 3 },
      { status: 201 }
    );
  const codeBox = () => screen.findByRole("textbox", { name: msg("auth.login.twoFactor.codeLabel") });
  const verifyReplies = (reply: () => Response) => server.use(http.post(`${API}/api/auth/2fa/verify`, reply));

  it("asks for the six-digit code after Google and hands the token over only once it is confirmed", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(challenge);
    const box = await codeBox();

    expect(where.calls.replace).toEqual([]); // nothing leaves before the code is right
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();

    verifyReplies(signedInAs("adminFull", "r-mfa"));
    await userEvent.type(box, "012345");
    await userEvent.click(screen.getByRole("button", { name: msg("auth.login.twoFactor.submit") }));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-mfa")]));
    expect(screen.getByText(msg("auth.login.app.handing"))).toBeInTheDocument();
  });

  it("a wrong code hands nothing over and lets the admin type again", async () => {
    open();
    await renderApp(<AppLoginContent />);
    await signInWithGoogle(challenge);
    const box = await codeBox();

    verifyReplies(() => HttpResponse.json({ message: "wrong", errorCode: 2220 }, { status: 401 }));
    await userEvent.type(box, "111111");
    await userEvent.click(screen.getByRole("button", { name: msg("auth.login.twoFactor.submit") }));

    expect(await screen.findByText(msg("shared.errors.byCode.2220"))).toBeInTheDocument();
    expect(where.calls.replace).toEqual([]);
    expect(where.calls.assign).toEqual([]);
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
  });
});

describe("APP-12 the state is claimed before anything leaves, for an admin (admin đủ quyền)", () => {
  it("sends the state with the new session, once, then hands over", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("adminFull", "r-claimed"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-claimed")]));
    expect(claims).toEqual([{ token: "Bearer a1", body: { state: STATE } }]);
  });

  it("hands nothing over while the BE has not answered", async () => {
    open();
    await renderApp(<AppLoginContent />);
    server.use(http.post(`${API}/api/auth/app-login/claim`, () => new Promise<never>(() => {})));

    await signInWithGoogle(signedInAs("adminFull"));

    expect(await screen.findByText(msg("auth.login.app.handing"))).toBeInTheDocument();
    expect(where.calls.replace).toEqual([]);
  });
});

describe("APP-13 a state the BE refuses (typed, used or expired), for an admin (admin đủ quyền)", () => {
  it("says the link is over, offers nothing and hands nothing over", async () => {
    open();
    await renderApp(<AppLoginContent />);
    claimReplies(claimRefused(400, 2230));

    await signInWithGoogle(signedInAs("adminFull"));

    expect(await screen.findByRole("heading", { name: msg("auth.login.app.expired.title") })).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(where.calls.replace).toEqual([]);
    expect(where.calls.assign).toEqual([]);
  });
});

describe("APP-14 the claim fails for another reason, for an admin (admin đủ quyền)", () => {
  it("hands nothing over and lets the admin try again", async () => {
    open();
    await renderApp(<AppLoginContent />);
    claimReplies(claimRefused(500));

    await signInWithGoogle(signedInAs("adminFull"));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg("auth.login.app.failed"));
    expect(where.calls.replace).toEqual([]);

    claimReplies(claimAccepted);
    await signInWithGoogle(signedInAs("adminFull", "r-retry"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-retry")]));
  });
});

describe("APP-5 an account without admin rights (user) signs in on the page", () => {
  it("is told so, nothing is handed over, and Google stays available to pick another account", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("user", "r-customer"));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg("auth.login.app.denied"));
    expect(where.calls.replace).toEqual([]);
    expect(where.calls.assign).toEqual([]);
    expect(claims).toEqual([]);
    expect(googleButton()).toBeEnabled();
  });

  it("a customer holding every permission is refused too: the admin role decides", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(() => HttpResponse.json({ accessToken: "a1", refreshToken: "r-staff", user: { ...IDENTITIES.user, permissions: Object.values(PERMISSIONS) } }));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg("auth.login.app.denied"));
    expect(where.calls.replace).toEqual([]);
  });

  it("goes through once a better account is chosen", async () => {
    open();
    await renderApp(<AppLoginContent />);
    await signInWithGoogle(signedInAs("user"));
    await screen.findByRole("alert");

    await signInWithGoogle(signedInAs("adminFull", "r-admin"));

    await waitFor(() => expect(where.calls.replace).toEqual([CALLBACK("r-admin")]));
  });
});

describe("APP-6 a wrong port or state", () => {
  const BAD = [
    ["no parameters", ""],
    ["a port with letters", `port=80a&state=${STATE}`],
    ["a port below 1024", `port=80&state=${STATE}`],
    ["a port above 65535", `port=70000&state=${STATE}`],
    ["a missing state", "port=53682"],
    ["a short state", "port=53682&state=abc"],
    ["a state that would add a pair to the fragment", `port=53682&state=${"a".repeat(20)}%26refreshToken%3Devil`],
    ["a port given twice", `port=53682&port=53683&state=${STATE}`],
  ] as const;

  it.each(BAD)("shows an error and offers nothing to a guest (khách): %s", async (_name, search) => {
    open(search);
    await renderApp(<AppLoginContent />);

    expect(screen.getByRole("heading", { name: msg("auth.login.app.invalid.title") })).toBeInTheDocument();
    expect(screen.getByText(msg("auth.login.app.invalid.message"))).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(where.calls.replace).toEqual([]);
  });

  it.each(BAD)("offers nothing when the browser already has a web session either (user): %s", async (_name, search) => {
    open(search);
    await renderApp(<AppLoginContent />, { as: "user" });

    expect(screen.getByRole("heading", { name: msg("auth.login.app.invalid.title") })).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(where.calls.replace).toEqual([]);
    expect(where.calls.assign).toEqual([]);
  });
});

describe("APP-7 Google sign-in refused by the API, for a guest (khách)", () => {
  it("does not leave, and says why", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(() => HttpResponse.json({ message: "Mã Google không hợp lệ", errorCode: 99999 }, { status: 400 }));

    expect(await screen.findByText("Mã Google không hợp lệ")).toBeInTheDocument();
    expect(where.calls.replace).toEqual([]);
  });
});

describe("APP-8 the API issues a session without a refresh token, for an admin (admin đủ quyền)", () => {
  it("says so and does not go anywhere", async () => {
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("adminFull", ""));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg("auth.login.app.failed"));
    expect(where.calls.replace).toEqual([]);
    expect(localStorage.getItem(REFRESH_KEY)).toBeFalsy();
  });
});

describe("APP-9 nothing is logged, for an admin (admin đủ quyền)", () => {
  const SECRET = "REFRESH-SECRET-9f2c";

  it("neither writes the refresh token to the console nor leaves it on the page", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
    open();
    await renderApp(<AppLoginContent />);

    await signInWithGoogle(signedInAs("adminFull", SECRET));
    await waitFor(() => expect(where.calls.replace).toHaveLength(1));

    const logged = spies.flatMap((spy) => spy.mock.calls).flat().map(String).join("\n");
    expect(logged).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(SECRET);
  });
});

describe("APP-10 in English", () => {
  it("speaks English when the site is in English", async () => {
    open();
    await renderApp(<AppLoginContent />, { locale: "en" });

    expect(screen.getByRole("heading", { level: 1, name: /ADMIN/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: msg("auth.login.google.continue", "en") })).toBeEnabled();
  });

  it("tells an account without admin rights in English", async () => {
    open();
    await renderApp(<AppLoginContent />, { locale: "en" });

    await signInWithGoogle(signedInAs("user"));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg("auth.login.app.denied", "en"));
  });
});
