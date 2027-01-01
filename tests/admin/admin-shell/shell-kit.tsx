import { expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { msg } from "@/tests/_support/messages";
import AdminLayoutClient from "@/src/app/[locale]/(admin)/AdminLayoutClient";
import { countsApi, unlockSystem, type CountsAnswer } from "@/tests/_support/admin";
export { countsApi };
import { navigation } from "@/tests/_support/navigation";
import { renderApp } from "@/tests/_support/render";
import type { AuthUser } from "@/src/contexts/auth-context";
import type { IdentityName } from "@/tests/_support/identities";

/* The fake BE and the render function shared by the admin shell tests. */

export interface ShellOptions {
  as?: IdentityName | AuthUser;
  path?: string;
  locale?: "vi" | "en";
  /** What `GET /api/admin/pending-counts` answers (default: nothing waiting) */
  counts?: CountsAnswer;
  /** Skip the system password, as if it had just been entered (default true) */
  unlocked?: boolean;
  waitForAuth?: boolean;
}

export async function renderShell(options: ShellOptions = {}) {
  const { as = "adminFull", path = "/admin", locale, counts, unlocked = true, waitForAuth } = options;
  navigation.pathname = path;
  if (unlocked) unlockSystem();
  const calls = countsApi(counts);
  const view = await renderApp(
    <AdminLayoutClient>
      <p>page content</p>
    </AdminLayoutClient>,
    { as, locale, waitForAuth }
  );
  if (unlocked && waitForAuth !== false) {
    /* The layout settles on the page, on a denial or on the move to /login; ending a test before that leaks its counts request into the next test */
    const shown = () => screen.queryByText("page content");
    const sentToLogin = () => vi.mocked(navigation.router.replace).mock.calls.some(([to]) => to === "/login");
    const denied = ["admin.shell.denied.route.title", "admin.shell.denied.adminRequired.title"].map((key) => msg(key, locale ?? "vi"));
    await waitFor(() => expect(shown() ?? denied.map((title) => screen.queryByText(title)).find(Boolean) ?? sentToLogin()).toBeTruthy());
    if (shown()) await waitFor(() => expect(calls.counts).toBeGreaterThan(0));
  }
  return { calls, ...view };
}
