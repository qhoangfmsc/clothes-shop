import { API_URL, toApiError } from "@/src/lib/api";
import { requestWithSession } from "@/src/lib/session";

/* The BE's answer for a state it never issued, already used or let expire */
export const STATE_REFUSED = 2230;

/** Uses up the app's one-time `state`. The BE answers 204 with no body, so this cannot go through `authApi`. */
export async function claimAppLogin(state: string): Promise<void> {
  const res = await requestWithSession((token) =>
    fetch(`${API_URL}/api/auth/app-login/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ state }),
    })
  );
  if (!res.ok) throw await toApiError(res);
}
