import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoogleSignInButton from "@/src/app/[locale]/(auth)/login/_components/GoogleSignInButton";
import { useAuth } from "@/src/contexts/auth-context";
import { PENDING_KEY } from "@/src/lib/two-factor";
import { ACCESS_KEY, API, REFRESH_KEY } from "@/tests/_support/api";
import { google } from "@/tests/_support/google";
import { IDENTITIES } from "@/tests/_support/identities";
import { msg, msgf } from "@/tests/_support/messages";
import { navigation } from "@/tests/_support/navigation";
import { server } from "@/tests/_support/msw-server";
import { testClock } from "@/tests/_support/now-clock";
import { renderApp } from "@/tests/_support/render";

/* The admin's second step on the Google button: the six-digit code from the email (specs/platform/auth.md, flows
   TF-1 … TF-9E). Only `Date` is faked and `useNow` is a clock the test moves by hand, so user-event and the mock API run as usual. */

vi.mock("@/src/hooks/use-now", async () => {
  const { useSyncExternalStore } = await import("react");
  const { testClock: clock } = await import("@/tests/_support/now-clock");
  return { useNow: () => [useSyncExternalStore(clock.subscribe, clock.get), clock.sync] };
});

const NOW = Date.parse("2027-01-01T10:00:00.000Z");
const TEXT = (key: string) => msg(`auth.login.twoFactor.${key}`);
const ERROR = (code: number) => msg(`shared.errors.byCode.${code}`);
const ADMIN = IDENTITIES.adminFull!;

const challenge = (over: Record<string, unknown> = {}) => ({
  mfaRequired: true,
  challengeId: "c-1",
  email: "a***@example.com",
  expiresAt: new Date(NOW + 5 * 60_000).toISOString(),
  resendsLeft: 3,
  ...over,
});
const apiError = (status: number, errorCode?: number) => HttpResponse.json({ statusCode: status, message: "server text", ...(errorCode ? { errorCode } : {}) }, { status });

function apiWith(google_: () => Response = () => HttpResponse.json(challenge(), { status: 201 })) {
  const calls = { verify: [] as unknown[], resend: [] as unknown[] };
  const answers = {
    verify: (): Response => HttpResponse.json({ accessToken: "a1", refreshToken: "r1", user: ADMIN }),
    resend: (): Response => HttpResponse.json({ expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), resendsLeft: 2 }),
  };
  server.use(
    http.post(`${API}/api/auth/google`, google_),
    http.post(`${API}/api/auth/2fa/verify`, async ({ request }) => {
      calls.verify.push(await request.json());
      return answers.verify();
    }),
    http.post(`${API}/api/auth/2fa/resend`, async ({ request }) => {
      calls.resend.push(await request.json());
      return answers.resend();
    })
  );
  return { calls, answers };
}

const googleButton = () => screen.getByRole("button", { name: msg("auth.login.google.continue") });
const codeBox = () => screen.getByRole("textbox", { name: TEXT("codeLabel") });
const confirm = () => screen.getByRole("button", { name: TEXT("submit") });
const resendButton = () => screen.queryByRole("button", { name: new RegExp(`^(${TEXT("resend")}|${TEXT("resendIn").replace(/\{seconds\}/, "\\d+")})`) });
const tick = (ms: number) => act(() => testClock.advance(ms));

async function openCodeScreen(props: { onSignedIn?: (u: unknown) => void; redirectAfterLogin?: boolean } = {}) {
  await renderApp(<GoogleSignInButton requireConsent={false} {...props} />);
  await userEvent.click(googleButton());
  await google.succeed("google-code");
  await screen.findByRole("textbox", { name: TEXT("codeLabel") });
}
const type = (code: string) => userEvent.type(codeBox(), code);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  testClock.sync();
});
afterEach(() => vi.useRealTimers());

describe("TF-1 Google asks an admin for the code, for an admin đủ quyền", () => {
  it("shows the code screen with the masked email and the countdown, and keeps the session empty", async () => {
    apiWith();
    const onSignedIn = vi.fn();

    await openCodeScreen({ onSignedIn });

    expect(screen.getByText(msgf("auth.login.twoFactor.instruction", { email: "a***@example.com" }))).toBeInTheDocument();
    expect(screen.getByText(msgf("auth.login.twoFactor.expiresIn", { time: "05:00" }))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: msg("auth.login.google.continue") })).toBeNull();
    expect(localStorage.getItem(ACCESS_KEY)).toBeNull();
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("counts down every second from the time BE gave", async () => {
    apiWith();
    await openCodeScreen();

    tick(61_000);

    expect(await screen.findByText(msgf("auth.login.twoFactor.expiresIn", { time: "03:59" }))).toBeInTheDocument();
  });
});

describe("TF-2 the right code, for an admin đủ quyền", () => {
  it("sends the code as text, stores the session, tells the caller once and forgets the challenge", async () => {
    const { calls } = apiWith();
    const onSignedIn = vi.fn();
    await openCodeScreen({ onSignedIn });

    await type("012345");
    await userEvent.click(confirm());

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(calls.verify).toEqual([{ challengeId: "c-1", code: "012345" }]);
    expect(onSignedIn).toHaveBeenCalledWith(ADMIN);
    expect(localStorage.getItem(ACCESS_KEY)).toBe("a1");
    expect(localStorage.getItem(REFRESH_KEY)).toBe("r1");
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it("on /login also leaves the page", async () => {
    apiWith();
    await openCodeScreen({ redirectAfterLogin: true });

    await type("123456");
    await userEvent.click(confirm());

    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith("/"));
  });

  it("the Enter key confirms too", async () => {
    const { calls } = apiWith();
    await openCodeScreen();

    await type("654321{Enter}");

    await waitFor(() => expect(calls.verify).toHaveLength(1));
  });
});

describe("TF-3 typing the code, for an admin đủ quyền", () => {
  it("takes digits only, at most six, and keeps a leading zero", async () => {
    apiWith();
    await openCodeScreen();

    await type("0a1b2-3 4567");

    expect(codeBox()).toHaveValue("012345");
    expect(codeBox()).toHaveAttribute("inputmode", "numeric");
    expect(codeBox()).toHaveAttribute("autocomplete", "one-time-code");
  });

  it("cleans a pasted code", async () => {
    apiWith();
    await openCodeScreen();

    await userEvent.click(codeBox());
    await userEvent.paste("012 345");

    expect(codeBox()).toHaveValue("012345");
  });

  it("locks the confirm button until there are six digits", async () => {
    const { calls } = apiWith();
    await openCodeScreen();

    expect(confirm()).toBeDisabled();
    await type("12345");
    expect(confirm()).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(calls.verify).toHaveLength(0);

    await type("6");
    expect(confirm()).toBeEnabled();
  });
});

describe("TF-4 a wrong code, for an admin đủ quyền", () => {
  it("says so in words, clears the box and stays", async () => {
    const { answers } = apiWith();
    answers.verify = () => apiError(401, 2220);
    await openCodeScreen();

    await type("111111");
    await userEvent.click(confirm());

    expect(await screen.findByText(ERROR(2220))).toBeInTheDocument();
    expect(codeBox()).toHaveValue("");
    expect(codeBox()).toHaveFocus();
    expect(localStorage.getItem(ACCESS_KEY)).toBeNull();
  });
});

describe("TF-5 the visitor must start again, for an admin đủ quyền", () => {
  it.each([
    ["five wrong codes", 2222, 401],
    ["the account is locked", 2203, 403],
  ])("%s: back to Google with the reason, challenge forgotten", async (_name, code, status) => {
    const { answers } = apiWith();
    answers.verify = () => apiError(status, code);
    await openCodeScreen();

    await type("222222");
    await userEvent.click(confirm());

    expect(await screen.findByText(ERROR(code))).toBeInTheDocument();
    expect(googleButton()).toBeEnabled();
    expect(screen.queryByRole("textbox", { name: TEXT("codeLabel") })).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("the back button does the same without a reason", async () => {
    apiWith();
    await openCodeScreen();

    await userEvent.click(screen.getByRole("button", { name: TEXT("back") }));

    expect(googleButton()).toBeEnabled();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });
});

describe("TF-6 the code runs out, for an admin đủ quyền", () => {
  it("at zero says it expired, locks confirm and keeps the resend button", async () => {
    apiWith();
    await openCodeScreen();
    await type("123456");

    tick(5 * 60_000 + 1_000);

    expect(await screen.findByText(TEXT("expired"))).toBeInTheDocument();
    expect(screen.queryByText(/05:00|00:00/)).toBeNull();
    expect(confirm()).toBeDisabled();
    expect(resendButton()).toBeEnabled();
  });

  it("2221 after the time is up invites a resend and stays", async () => {
    const { answers } = apiWith(() => HttpResponse.json(challenge({ expiresAt: new Date(NOW + 30_000).toISOString() }), { status: 201 }));
    answers.verify = () => {
      vi.setSystemTime(NOW + 31_000); // the screen still shows time left; the clock has moved past the deadline
      return apiError(401, 2221);
    };
    await openCodeScreen();
    await type("123456");

    await userEvent.click(confirm());

    expect(await screen.findByText(TEXT("expired"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: msg("auth.login.google.continue") })).toBeNull();
    expect(resendButton()).toBeInTheDocument();
  });

  it("2221 before the time is up means the challenge is gone: back to Google", async () => {
    const { answers } = apiWith();
    answers.verify = () => apiError(401, 2221);
    await openCodeScreen();

    await type("123456");
    await userEvent.click(confirm());

    expect(await screen.findByText(ERROR(2221))).toBeInTheDocument();
    expect(googleButton()).toBeEnabled();
  });
});

describe("TF-7 sending the code again, for an admin đủ quyền", () => {
  it("is locked for 60 seconds after sign-in, then opens", async () => {
    apiWith();
    await openCodeScreen();

    expect(resendButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: msgf("auth.login.twoFactor.resendIn", { seconds: 60 }) })).toBeInTheDocument();

    tick(30_000);
    expect(await screen.findByRole("button", { name: msgf("auth.login.twoFactor.resendIn", { seconds: 30 }) })).toBeDisabled();

    tick(30_000);
    await waitFor(() => expect(resendButton()).toBeEnabled());
  });

  it("a new code: new deadline and count, empty box, locked again for 60 seconds", async () => {
    const { calls } = apiWith();
    await openCodeScreen();
    await type("123");
    tick(60_000);
    await waitFor(() => expect(resendButton()).toBeEnabled());

    await userEvent.click(resendButton()!);

    expect(await screen.findByText(TEXT("resent"))).toBeInTheDocument();
    expect(calls.resend).toEqual([{ challengeId: "c-1" }]);
    expect(codeBox()).toHaveValue("");
    expect(screen.getByText(msgf("auth.login.twoFactor.resendsLeft", { count: 2 }))).toBeInTheDocument();
    expect(screen.getByText(msgf("auth.login.twoFactor.expiresIn", { time: "05:00" }))).toBeInTheDocument();
    expect(resendButton()).toBeDisabled();
  });

  it("disappears when no resend is left", async () => {
    apiWith(() => HttpResponse.json(challenge({ resendsLeft: 0 }), { status: 201 }));

    await openCodeScreen();
    tick(120_000);

    expect(resendButton()).toBeNull();
    expect(screen.queryByText(/lần gửi lại/)).toBeNull();
  });

  it("disappears after the last resend is used", async () => {
    const { answers } = apiWith(() => HttpResponse.json(challenge({ resendsLeft: 1 }), { status: 201 }));
    answers.resend = () => HttpResponse.json({ expiresAt: new Date(Date.now() + 300_000).toISOString(), resendsLeft: 0 });
    await openCodeScreen();
    tick(60_000);
    await waitFor(() => expect(resendButton()).toBeEnabled());

    await userEvent.click(resendButton()!);

    await screen.findByText(TEXT("resent"));
    expect(resendButton()).toBeNull();
  });
});

describe("TF-7E a resend that is refused, for an admin đủ quyền", () => {
  async function pressResend() {
    tick(60_000);
    await waitFor(() => expect(resendButton()).toBeEnabled());
    await userEvent.click(resendButton()!);
  }

  it("2223 (no resends left) sends the visitor back to Google", async () => {
    const { answers } = apiWith();
    answers.resend = () => apiError(429, 2223);
    await openCodeScreen();

    await pressResend();

    expect(await screen.findByText(ERROR(2223))).toBeInTheDocument();
    expect(googleButton()).toBeEnabled();
  });

  it("2224 (too soon) starts a 60 second countdown and stays", async () => {
    const { answers } = apiWith();
    answers.resend = () => apiError(429, 2224);
    await openCodeScreen();

    await pressResend();

    expect(await screen.findByText(ERROR(2224))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: msgf("auth.login.twoFactor.resendIn", { seconds: 60 }) })).toBeDisabled();
    expect(codeBox()).toBeInTheDocument();
  });

  it.each([
    ["too many requests (2225)", () => apiError(429, 2225), ERROR(2225)],
    ["a mail that could not be sent (2301)", () => apiError(503, 2301), ERROR(2301)],
    ["a 429 without a code", () => apiError(429), TEXT("rateLimited")],
  ])("%s: says try later, stays, and confirming still works", async (_name, answer, words) => {
    const { answers, calls } = apiWith();
    answers.resend = answer;
    await openCodeScreen();

    await pressResend();

    expect(await screen.findByText(words)).toBeInTheDocument();
    await type("123456");
    await userEvent.click(confirm());
    await waitFor(() => expect(calls.verify).toHaveLength(1));
  });

  it("the same three answers to a confirm also leave the visitor on the code screen", async () => {
    const { answers } = apiWith();
    answers.verify = () => apiError(429);
    await openCodeScreen();

    await type("123456");
    await userEvent.click(confirm());

    expect(await screen.findByText(TEXT("rateLimited"))).toBeInTheDocument();
    expect(codeBox()).toHaveValue("123456");
  });

  it("an answer nobody planned for says the default sentence", async () => {
    const { answers } = apiWith();
    answers.verify = () => HttpResponse.json({}, { status: 500 });
    await openCodeScreen();

    await type("123456");
    await userEvent.click(confirm());

    expect(await screen.findByText(TEXT("failed"))).toBeInTheDocument();
  });
});

describe("TF-8 Google refuses before any code, for an admin đủ quyền", () => {
  it.each([
    ["the account is locked (2203)", () => apiError(403, 2203), ERROR(2203)],
    ["too many sign-ins (2225)", () => apiError(429, 2225), ERROR(2225)],
    ["the mail could not be sent (2301)", () => apiError(503, 2301), ERROR(2301)],
    ["a 429 without a code", () => apiError(429), msg("auth.login.google.rateLimited")],
  ])("%s: says so and stays on the sign-in screen", async (_name, answer, words) => {
    apiWith(answer);

    await renderApp(<GoogleSignInButton requireConsent={false} />);
    await userEvent.click(googleButton());
    await google.succeed("google-code");

    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(googleButton()).toBeEnabled();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });
});

describe("TF-9 reloading on the code screen, for an admin đủ quyền", () => {
  it("brings the screen back with the same deadline, count and resend lock", async () => {
    apiWith();
    const first = await renderApp(<GoogleSignInButton requireConsent={false} />);
    await userEvent.click(googleButton());
    await google.succeed("google-code");
    await screen.findByRole("textbox", { name: TEXT("codeLabel") });
    tick(20_000);
    first.unmount();

    await renderApp(<GoogleSignInButton requireConsent={false} />);

    expect(await screen.findByRole("textbox", { name: TEXT("codeLabel") })).toBeInTheDocument();
    expect(screen.getByText(msgf("auth.login.twoFactor.expiresIn", { time: "04:40" }))).toBeInTheDocument();
    expect(screen.getByText(msgf("auth.login.twoFactor.resendsLeft", { count: 3 }))).toBeInTheDocument();
    expect(resendButton()).toBeDisabled();
  });

  it("a restored challenge can still be confirmed", async () => {
    const { calls } = apiWith();
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...challenge(), createdAt: NOW, resendAvailableAt: NOW + 60_000 }));

    await renderApp(<GoogleSignInButton requireConsent={false} />);
    await screen.findByRole("textbox", { name: TEXT("codeLabel") });
    await type("123456");
    await userEvent.click(confirm());

    await waitFor(() => expect(calls.verify).toEqual([{ challengeId: "c-1", code: "123456" }]));
  });
});

describe("TF-9E a challenge that should not come back, for a guest (khách)", () => {
  it.each([
    ["older than fifteen minutes", JSON.stringify({ ...challenge(), createdAt: NOW - 16 * 60_000, resendAvailableAt: NOW })],
    ["damaged", "{oops"],
    ["missing a field", JSON.stringify({ challengeId: "c-1" })],
  ])("%s: the sign-in screen shows and the leftover is removed", async (_name, stored) => {
    sessionStorage.setItem(PENDING_KEY, stored);

    await renderApp(<GoogleSignInButton requireConsent={false} />);

    expect(googleButton()).toBeEnabled();
    expect(screen.queryByRole("textbox", { name: TEXT("codeLabel") })).toBeNull();
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("a guest still signs in with no code screen at all", async () => {
    server.use(http.post(`${API}/api/auth/google`, () => HttpResponse.json({ accessToken: "a1", refreshToken: "r1", user: IDENTITIES.user })));
    const onSignedIn = vi.fn();
    function Who() {
      const { user } = useAuth();
      return <p data-testid="who">{user ? user.email : "nobody"}</p>;
    }

    await renderApp(
      <>
        <Who />
        <GoogleSignInButton requireConsent={false} onSignedIn={onSignedIn} />
      </>
    );
    await userEvent.click(googleButton());
    await google.succeed("google-code");

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(IDENTITIES.user));
    expect(screen.queryByRole("textbox", { name: TEXT("codeLabel") })).toBeNull();
    expect(screen.getByTestId("who")).toHaveTextContent(IDENTITIES.user!.email);
  });
});
