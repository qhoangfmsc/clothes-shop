import { describe, expect, it } from "vitest";
import { buildAppLoginCallback, parseAppLoginParams } from "@/src/app/[locale]/(auth)/app-login/_common/callback";

/* The two pure rules behind /app-login (specs/platform/auth.md, flows APP-1 and APP-2): which `port` and `state`
   are accepted, and the one URL the refresh token may be sent to. */

const STATE = "k3J9x_Q-2mN8vB4tYw7ZpA";
const query = (port: string | null, state: string | null = STATE) => {
  const params = new URLSearchParams();
  if (port !== null) params.append("port", port);
  if (state !== null) params.append("state", state);
  return params;
};

describe("APP-1 which port and state are accepted", () => {
  it("takes a plain port and a base64url state", () => {
    expect(parseAppLoginParams(query("53682"))).toEqual({ port: 53682, state: STATE });
  });

  it.each([
    ["the lowest port", "1024"],
    ["the highest port", "65535"],
  ])("takes %s", (_name, port) => {
    expect(parseAppLoginParams(query(port))).toEqual({ port: Number(port), state: STATE });
  });

  it.each(["0", "1", "80", "1023", "65536", "99999"])("refuses port %s (outside 1024–65535)", (port) => {
    expect(parseAppLoginParams(query(port))).toBeNull();
  });

  it.each(["", "abc", "12a4", "-8080", "+8080", "8080.5", "0x1F90", "1e4", " 8080", "8080 ", "08080", "80 80", "٨٠٨٠", "８０８０", "123456", "8080/callback", "8080@evil.example"])(
    "refuses a port that is not plain digits: %j",
    (port) => {
      expect(parseAppLoginParams(query(port))).toBeNull();
    }
  );

  it("refuses a missing port or a missing state", () => {
    expect(parseAppLoginParams(query(null))).toBeNull();
    expect(parseAppLoginParams(query("53682", null))).toBeNull();
    expect(parseAppLoginParams(new URLSearchParams())).toBeNull();
  });

  it("refuses a parameter that appears twice, whatever the values", () => {
    expect(parseAppLoginParams(new URLSearchParams(`port=53682&port=53683&state=${STATE}`))).toBeNull();
    expect(parseAppLoginParams(new URLSearchParams(`port=53682&port=53682&state=${STATE}`))).toBeNull();
    expect(parseAppLoginParams(new URLSearchParams(`port=53682&state=${STATE}&state=${STATE}`))).toBeNull();
  });

  it("takes a state of 16 to 128 characters", () => {
    expect(parseAppLoginParams(query("53682", "a".repeat(16)))?.state).toBe("a".repeat(16));
    expect(parseAppLoginParams(query("53682", "A-_9".repeat(32)))?.state).toBe("A-_9".repeat(32));
  });

  it.each([
    ["too short", "a".repeat(15)],
    ["too long", "a".repeat(129)],
    ["empty", ""],
  ])("refuses a state that is %s", (_name, state) => {
    expect(parseAppLoginParams(query("53682", state))).toBeNull();
  });

  it.each(["&", "#", "=", "/", "%", "+", ".", " ", "?", ":", "\\", "<", '"', "é", "\n"])(
    "refuses a state containing %j (it would break the callback address)",
    (bad) => {
      expect(parseAppLoginParams(query("53682", `${"a".repeat(20)}${bad}${"b".repeat(5)}`))).toBeNull();
    }
  );
});

describe("APP-2 the one address the refresh token is sent to", () => {
  it("is http://127.0.0.1:<port>/callback with the token and the state in the fragment", () => {
    expect(buildAppLoginCallback({ port: 53682, state: STATE }, "r1")).toBe(`http://127.0.0.1:53682/callback#refreshToken=r1&state=${STATE}`);
  });

  it("never carries the token in the part of the address a server (or a proxy) sees", () => {
    const url = new URL(buildAppLoginCallback({ port: 4000, state: STATE }, "secret-token"));

    expect(url.protocol).toBe("http:");
    expect(url.hostname).toBe("127.0.0.1");
    expect(url.port).toBe("4000");
    expect(url.pathname).toBe("/callback");
    expect(url.search).toBe("");
    expect(url.username + url.password).toBe("");
  });

  it.each([
    ["a JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln-_x"],
    ["reserved characters", "a+b/c=d&e#f%g h?i"],
    ["a second pair that tries to override the state", "x&state=evil"],
    ["non-ASCII text", "tôi-là-token"],
  ])("keeps %s inside the refreshToken value", (_name, token) => {
    const url = new URL(buildAppLoginCallback({ port: 53682, state: STATE }, token));
    const fragment = new URLSearchParams(url.hash.slice(1));

    expect(fragment.get("refreshToken")).toBe(token);
    expect(fragment.get("state")).toBe(STATE);
    expect([...fragment.keys()].sort()).toEqual(["refreshToken", "state"]);
  });
});
