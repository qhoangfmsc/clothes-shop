export interface AppLoginParams {
  port: number;
  state: string;
}

const PORT_PATTERN = /^[1-9]\d{3,4}$/;
const MIN_PORT = 1024;
const MAX_PORT = 65535;
/* The base64url alphabet: nothing in it can end the fragment value or start another pair */
const STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** The value of `name` when it appears exactly once; a repeated parameter is ambiguous, so it counts as missing */
function onlyValue(search: Pick<URLSearchParams, "getAll">, name: string): string | null {
  const values = search.getAll(name);
  return values.length === 1 ? values[0] : null;
}

/** The `port` and `state` the desktop app asked for, or `null` when either is missing, repeated or not exactly the accepted shape */
export function parseAppLoginParams(search: Pick<URLSearchParams, "getAll">): AppLoginParams | null {
  const port = onlyValue(search, "port");
  const state = onlyValue(search, "state");
  if (port === null || state === null || !PORT_PATTERN.test(port) || !STATE_PATTERN.test(state)) return null;
  const number = Number(port);
  return number >= MIN_PORT && number <= MAX_PORT ? { port: number, state } : null;
}

/** Where the refresh token goes. Protocol, host and path are fixed here and never read from the query, so the token can only reach this machine. */
export function buildAppLoginCallback({ port, state }: AppLoginParams, refreshToken: string): string {
  return `http://127.0.0.1:${port}/callback#${new URLSearchParams({ refreshToken, state }).toString()}`;
}
