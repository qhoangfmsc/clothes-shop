import type { Page } from "@playwright/test";
import { expect, test } from "@/tests/_support/e2e";

/* E2E-1 (specs/platform/auth.md): read-only, so it is safe against any API. Google's popup itself cannot be
   automated; what must hold is that the button stays locked until the visitor accepts the terms. */

test("login page: Google button stays locked until the terms are accepted", async ({ page }) => {
  await page.goto("/vi/login");

  const google = page.getByRole("button", { name: "Tiếp tục với Google" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Chào mừng trở lại");
  await expect(google).toBeDisabled();

  await page.getByRole("checkbox").check();
  await expect(google).toBeEnabled();

  await page.getByRole("checkbox").uncheck();
  await expect(google).toBeDisabled();
});

test("login page: no horizontal scroll", async ({ page }) => {
  await page.goto("/vi/login");

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

/* E2E-4: the page the admin desktop app opens. Read-only; Google's popup cannot be automated, so what is checked is
   what the page offers, the refusal of wrong parameters and the layout. */
const APP_STATE = "k3J9x_Q-2mN8vB4tYw7ZpA";

/* CI targets the deployed site, which has no /app-login until this change ships: skip then, run once it is live. */
async function openAppLogin(page: Page, query: string) {
  const response = await page.goto(`/vi/app-login?${query}`);
  test.skip(response?.status() === 404, "/app-login is not deployed on this target yet");
}

test("app-login: shows the admin mark and a Google button that is ready, with no terms tick", async ({ page }) => {
  await openAppLogin(page, `port=53682&state=${APP_STATE}`);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/ADMIN/);
  await expect(page.getByText("Đăng nhập", { exact: true })).toHaveCount(0);
  await expect(page.getByText("ADMIN", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeEnabled();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("app-login: a wrong port or state offers nothing", async ({ page }) => {
  await openAppLogin(page, `port=80&state=${APP_STATE}`);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Liên kết không hợp lệ");
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/vi\/app-login/); // never left the page
});

test("app-login: no horizontal scroll", async ({ page }) => {
  await openAppLogin(page, `port=53682&state=${APP_STATE}`);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
