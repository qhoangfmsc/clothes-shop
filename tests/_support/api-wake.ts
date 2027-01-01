export interface WakeResult {
  awake: boolean;
  attempts: number;
}

export interface WakeOptions {
  get?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  totalMs?: number;
  intervalMs?: number;
  attemptMs?: number;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/* A sleeping API answers its first request after a long pause. Any HTTP answer (even 404) means it is up. */
export async function wakeApi(apiUrl: string, options: WakeOptions = {}): Promise<WakeResult> {
  const { get = fetch, sleep = realSleep, now = Date.now, totalMs = 120_000, intervalMs = 5_000, attemptMs = 20_000 } = options;
  const start = now();
  for (let attempts = 1; ; attempts++) {
    try {
      await get(`${apiUrl.replace(/\/$/, "")}/`, { signal: AbortSignal.timeout(attemptMs) });
      return { awake: true, attempts };
    } catch {
      if (now() - start >= totalMs) return { awake: false, attempts };
    }
    await sleep(intervalMs);
  }
}
