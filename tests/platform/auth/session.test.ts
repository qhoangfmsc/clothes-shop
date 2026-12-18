import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import {
  SESSION_EXPIRED_EVENT,
  clearTokens,
  expireSession,
  getAccessToken,
  getRefreshToken,
  refreshAccessToken,
  requestWithSession,
  revokeSessionOnServer,
  saveAccessToken,
  saveTokens,
} from "@/src/lib/session";
import { API, ACCESS_KEY, REFRESH_KEY, seedSession } from "@/tests/_support/api";
import { server } from "@/tests/_support/msw-server";

/* SES-9 and the contract of the shared session primitives. Spec: specs/platform/auth.md. */

describe("SES-9 token storage", () => {
  it("returns null when nothing is stored", () => {
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("saves, reads and clears under the keys the app has always used", () => {
    saveTokens("a1", "r1");
    expect(localStorage.getItem(ACCESS_KEY)).toBe("a1");
    expect(localStorage.getItem(REFRESH_KEY)).toBe("r1");
    expect(getAccessToken()).toBe("a1");
    expect(getRefreshToken()).toBe("r1");

    saveAccessToken("a2");
    expect(getAccessToken()).toBe("a2");
    expect(getRefreshToken()).toBe("r1");

    clearTokens();
    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("reads null on the server, where there is no window", () => {
    saveTokens("a1", "r1");
    vi.stubGlobal("window", undefined);
    try {
      expect(getAccessToken()).toBeNull();
      expect(getRefreshToken()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("expireSession", () => {
  it("clears the tokens and announces it on window", () => {
    seedSession({ access: "a", refresh: "r" });
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);

    expireSession();
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);

    expect(getAccessToken()).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(SESSION_EXPIRED_EVENT).toBe("auth:session-expired");
  });
});

describe("refreshAccessToken", () => {
  it("returns the new token and stores it", async () => {
    seedSession({ access: "old", refresh: "r1" });
    server.use(http.post(`${API}/api/auth/refresh`, () => HttpResponse.json({ accessToken: "new" })));

    await expect(refreshAccessToken()).resolves.toBe("new");
    expect(getAccessToken()).toBe("new");
  });

  it("returns null without a request when there is no refresh token", async () => {
    await expect(refreshAccessToken()).resolves.toBeNull();
  });

  it("returns null and drops the tokens when the API rejects the refresh token", async () => {
    seedSession({ access: "old", refresh: "r1" });
    server.use(http.post(`${API}/api/auth/refresh`, () => HttpResponse.json({}, { status: 401 })));

    await expect(refreshAccessToken()).resolves.toBeNull();
    expect(getRefreshToken()).toBeNull();
  });
});

describe("requestWithSession", () => {
  const ok = () => new Response("{}", { status: 200 });
  const unauthorized = () => new Response("{}", { status: 401 });

  it("hands the stored token to send", async () => {
    seedSession({ access: "tok" });
    const send = vi.fn(async () => ok());

    await requestWithSession(send);
    expect(send).toHaveBeenCalledWith("tok");
  });

  it("hands send a null token and never refreshes when authenticated is false", async () => {
    seedSession({ access: "tok", refresh: "r1" });
    const send = vi.fn(async () => unauthorized());

    const res = await requestWithSession(send, { authenticated: false });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(null);
    expect(res.status).toBe(401);
  });

  it("retries once with the refreshed token", async () => {
    seedSession({ access: "old", refresh: "r1" });
    server.use(http.post(`${API}/api/auth/refresh`, () => HttpResponse.json({ accessToken: "new" })));
    const send = vi.fn(async (token: string | null) => (token === "new" ? ok() : unauthorized()));

    const res = await requestWithSession(send);
    expect(res.status).toBe(200);
    expect(send.mock.calls.map(([t]) => t)).toEqual(["old", "new"]);
  });

  it("expires the session and throws a 401 ApiError when the refresh fails", async () => {
    seedSession({ access: "old" });
    const send = vi.fn(async () => unauthorized());

    await expect(requestWithSession(send)).rejects.toMatchObject({ status: 401, message: "" });
    expect(getAccessToken()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("SES-10 revoking the session on the BE", () => {
  const logoutAnswers = (answer: (token: string | null) => Response) => {
    const tokens: (string | null)[] = [];
    server.use(
      http.post(`${API}/api/auth/logout`, ({ request }) => {
        const token = request.headers.get("authorization")?.replace("Bearer ", "") ?? null;
        tokens.push(token);
        return answer(token);
      })
    );
    return tokens;
  };
  const refreshAnswers = (answer: () => Response) => {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/api/auth/refresh`, async ({ request }) => {
        bodies.push(await request.json());
        return answer();
      })
    );
    return bodies;
  };

  it("calls logout with the access token it was given and leaves the stored tokens alone", async () => {
    seedSession({ access: "stored-a", refresh: "stored-r" });
    const tokens = logoutAnswers(() => HttpResponse.json({ success: true }));
    const refreshed = refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer("a1", "r1");

    expect(tokens).toEqual(["a1"]);
    expect(refreshed).toEqual([]);
    expect(localStorage.getItem(ACCESS_KEY)).toBe("stored-a");
    expect(localStorage.getItem(REFRESH_KEY)).toBe("stored-r");
  });

  it("renews an expired access token with the refresh token it was given, then asks once more", async () => {
    const tokens = logoutAnswers((token) => (token === "a2" ? HttpResponse.json({ success: true }) : new HttpResponse(null, { status: 401 })));
    const bodies = refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer("a1", "r1");

    expect(bodies).toEqual([{ refreshToken: "r1" }]);
    expect(tokens).toEqual(["a1", "a2"]);
  });

  it("asks again only once: a second 401 ends it", async () => {
    const tokens = logoutAnswers(() => new HttpResponse(null, { status: 401 }));
    refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer("a1", "r1");

    expect(tokens).toEqual(["a1", "a2"]);
  });

  it("goes through the refresh token when there is no access token left", async () => {
    const tokens = logoutAnswers(() => HttpResponse.json({ success: true }));
    refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer(null, "r1");

    expect(tokens).toEqual(["a2"]);
  });

  it("keeps its requests alive so they survive a page change", async () => {
    const real = globalThis.fetch;
    const inits: (RequestInit | undefined)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      inits.push(init);
      return real(input, init);
    });
    logoutAnswers(() => new HttpResponse(null, { status: 401 }));
    refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer("a1", "r1");

    expect(inits).toHaveLength(3);
    expect(inits.every((init) => init?.keepalive === true)).toBe(true);
  });

  it("does not try to renew when it holds no refresh token", async () => {
    const tokens = logoutAnswers(() => new HttpResponse(null, { status: 401 }));
    const bodies = refreshAnswers(() => HttpResponse.json({ accessToken: "a2" }));

    await revokeSessionOnServer("a1", null);

    expect(tokens).toEqual(["a1"]);
    expect(bodies).toEqual([]);
  });
});

describe("SES-10E revoking the session when something goes wrong", () => {
  const expired = vi.fn();
  const listen = () => {
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  };

  it("sends nothing when there is no token at all", async () => {
    let asked = 0;
    server.use(http.all(`${API}/api/auth/*`, () => {
      asked += 1;
      return HttpResponse.json({});
    }));

    await expect(revokeSessionOnServer(null, null)).resolves.toBeUndefined();

    expect(asked).toBe(0);
  });

  it("does not throw when the network is down", async () => {
    server.use(http.post(`${API}/api/auth/logout`, () => HttpResponse.error()));

    await expect(revokeSessionOnServer("a1", "r1")).resolves.toBeUndefined();
  });

  it("does not refresh or throw when the BE answers logout with an error other than 401", async () => {
    const refreshed = vi.fn();
    server.use(
      http.post(`${API}/api/auth/logout`, () => new HttpResponse(null, { status: 500 })),
      http.post(`${API}/api/auth/refresh`, () => {
        refreshed();
        return HttpResponse.json({ accessToken: "a2" });
      })
    );

    await expect(revokeSessionOnServer("a1", "r1")).resolves.toBeUndefined();

    expect(refreshed).not.toHaveBeenCalled();
  });

  it("does not ask again when the refresh answers without a new token", async () => {
    let asked = 0;
    server.use(
      http.post(`${API}/api/auth/logout`, () => {
        asked += 1;
        return new HttpResponse(null, { status: 401 });
      }),
      http.post(`${API}/api/auth/refresh`, () => HttpResponse.json({}))
    );

    await expect(revokeSessionOnServer("a1", "r1")).resolves.toBeUndefined();

    expect(asked).toBe(1);
  });

  it("stops quietly when the refresh token is refused: no second try, no session-expired event", async () => {
    const stop = listen();
    let asked = 0;
    server.use(
      http.post(`${API}/api/auth/logout`, () => {
        asked += 1;
        return new HttpResponse(null, { status: 401 });
      }),
      http.post(`${API}/api/auth/refresh`, () => HttpResponse.json({ accessToken: "a2" }, { status: 401 }))
    );

    await expect(revokeSessionOnServer("a1", "r1")).resolves.toBeUndefined();
    stop();

    expect(asked).toBe(1);
    expect(expired).not.toHaveBeenCalled();
  });
});
