export const BYPASS_HEADER = "x-vercel-protection-bypass";

/* The secret is sent to the site's own origin only: a header on a request to the API would trigger a CORS preflight. */
export function bypassHeaders(url: string, baseURL: string, secret: string, headers: Record<string, string> = {}): Record<string, string> {
  if (!secret || new URL(url).origin !== new URL(baseURL).origin) return headers;
  return { ...headers, [BYPASS_HEADER]: secret };
}

export function bypassFetch(secret: string, baseURL: string, get: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return get(input, { ...init, headers: bypassHeaders(url, baseURL, secret, init?.headers as Record<string, string> | undefined) });
  };
}
