import type { FullConfig } from "@playwright/test";
import { wakeApi } from "./api-wake";
import { loadE2EEnv } from "./e2e-session";
import { bypassFetch } from "./vercel-bypass";

export const WARM_UP_PATHS = ["/vi", "/en", "/vi/shop", "/vi/login", "/vi/cart", "/vi/orders", "/vi/wishlist", "/vi/account"];

/* A cold `next dev` that compiles several pages at once reads a half-written JSON file and answers 500, so open them one by one first. */
export async function warmUp(baseURL: string, get: typeof fetch = fetch) {
  for (const path of WARM_UP_PATHS) {
    try {
      await get(new URL(path, baseURL));
    } catch {
      // an unreachable server is reported by the tests themselves
    }
  }
}

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3000";
  const { apiUrl } = loadE2EEnv();
  if (process.env.E2E_BASE_URL && apiUrl) {
    const { awake, attempts } = await wakeApi(apiUrl);
    if (!awake) console.warn(`\n[e2e] API ${new URL(apiUrl).host} did not answer after ${attempts} tries; the tests will report it.\n`);
    else if (attempts > 1) console.log(`[e2e] API ${new URL(apiUrl).host} woke up after ${attempts} tries`);
  }
  await warmUp(baseURL, bypassFetch(process.env.E2E_VERCEL_BYPASS ?? "", baseURL));
}
