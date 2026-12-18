import { vi } from "vitest";
import { setupServer } from "msw/node";

/** One MSW server for the whole Vitest run. Tests add their own handlers with `server.use(...)`; any request
 *  without a handler fails the test (see `setup.ts`), so a test can never hit the real network by accident. */
export const server = setupServer();

const inFlight = new Set<string>();
server.events.on("request:start", ({ requestId }) => inFlight.add(requestId));
server.events.on("request:end", ({ requestId }) => inFlight.delete(requestId));

/** Waits (at most 2 s) for requests a test left running, so they cannot reach the next test's handlers. */
export async function settleRequests() {
  const deadline = Date.now() + 2000;
  while (inFlight.size > 0 && Date.now() < deadline && !vi.isFakeTimers()) await new Promise((resolve) => setTimeout(resolve, 5));
  inFlight.clear();
}
