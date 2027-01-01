import { describe, expect, it } from "vitest";
import { BYPASS_HEADER, bypassFetch, bypassHeaders } from "@/tests/_support/vercel-bypass";

/* The Vercel Preview is behind SSO; flows GATE-14 and GATE-14E in specs/platform/dev-tooling.md. */

const SITE = "https://clothes-shop-abc-team.vercel.app";

describe("GATE-14 the bypass header goes to the site only", () => {
  it("adds the header to a request to the site's own origin and keeps the others", () => {
    const headers = bypassHeaders(`${SITE}/vi/login`, SITE, "s3cret", { accept: "text/html" });

    expect(headers).toEqual({ accept: "text/html", [BYPASS_HEADER]: "s3cret" });
  });

  it("leaves a request to another origin (the API) untouched, so no CORS preflight is triggered", () => {
    const original = { accept: "application/json" };

    expect(bypassHeaders("https://api.doovan.vn/api/products", SITE, "s3cret", original)).toEqual(original);
  });

  it("adds nothing without a secret", () => {
    expect(bypassHeaders(`${SITE}/vi`, SITE, "", { accept: "*/*" })).toEqual({ accept: "*/*" });
  });
});

describe("GATE-14E the warm-up fetch carries the header when there is a secret", () => {
  function recorder() {
    const sent: (HeadersInit | undefined)[] = [];
    const get = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(init?.headers);
      return new Response("ok");
    }) as typeof fetch;
    return { sent, get };
  }

  it("sends the header on a request to the site", async () => {
    const r = recorder();

    await bypassFetch("s3cret", SITE, r.get)(`${SITE}/vi`);

    expect(r.sent[0]).toEqual({ [BYPASS_HEADER]: "s3cret" });
  });

  it("sends nothing extra when the secret is empty", async () => {
    const r = recorder();

    await bypassFetch("", SITE, r.get)(`${SITE}/vi`);

    expect(r.sent[0]).toEqual({});
  });
});
