import { expect, test } from "@playwright/test";
import { E2E, PEOPLE } from "../support/env";
import { shot, signIn } from "../support/helpers";

test("a club admin adds someone; they open the link, choose a password, and can sign in with it", async ({ page, browser }) => {
  const phone = `93${String(Date.now()).slice(-7)}`;
  await signIn(page, PEOPLE.clara.email);
  await page.getByRole("link", { name: "Members" }).first().click();
  await page.getByRole("button", { name: "Add member" }).click();
  const add = page.getByRole("dialog", { name: /Add someone/ });
  await add.getByLabel("Phone").fill(`+351${phone}`);
  await add.getByLabel(/Name/).fill("Lia Link");
  await add.getByRole("button", { name: "Add member" }).click();

  // A new account can't sign in yet: its set-password link opens straight away, shown once.
  const sheet = page.getByRole("dialog", { name: "Sign-in link for Lia Link" });
  await expect(sheet).toBeVisible();
  const url = await sheet.getByTestId("password-link-url").inputValue();
  expect(url).toMatch(/\/set-password#token=[\w-]{43}$/);
  await shot(page, "password-link");
  await sheet.getByRole("button", { name: "Done" }).click();

  // The person, on their own phone.
  const theirs = await browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: { cookies: [], origins: [{ origin: E2E.webUrl, localStorage: [{ name: "badminton-lang", value: "en-US" }] }] },
  });
  const phonePage = await theirs.newPage();
  await phonePage.goto(url);
  await expect(phonePage.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await expect(phonePage.getByText(`For Lia Link. You'll sign in with +351${phone}.`)).toBeVisible();
  // The token doesn't stay in the address bar.
  expect(phonePage.url()).not.toContain("token");
  await phonePage.getByLabel("New password").fill("benfica2024");
  await phonePage.getByRole("button", { name: "Save and sign in" }).click();
  await expect(phonePage.getByText("That password is too common.")).toBeVisible();
  await phonePage.getByLabel("New password").fill("lia-plays-doubles-7");
  await phonePage.getByRole("button", { name: "Show password" }).click();
  await shot(phonePage, "set-password");
  await phonePage.getByRole("button", { name: "Save and sign in" }).click();
  await expect(phonePage).toHaveURL(/\/dashboard/);

  // And from now on with the phone and that password.
  await theirs.clearCookies();
  await phonePage.goto("/login");
  await phonePage.locator("#signin-phone").fill(phone);
  await phonePage.locator("#signin-password").fill("lia-plays-doubles-7");
  await phonePage.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(phonePage).toHaveURL(/\/dashboard/);

  // A used link is dead.
  await phonePage.goto(url);
  await expect(phonePage.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await theirs.close();
});

test("the login page says what to do about a forgotten password", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText("Forgot your password? Ask your club admin for a new sign-in link.")).toBeVisible();
});

test("password and devices: see this device, change the password, sign in with the new one", async ({ page }) => {
  await signIn(page, PEOPLE.rui.email);
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Password and devices" })).toBeVisible();
  await expect(page.getByTestId("devices").getByText("This device")).toBeVisible();
  await shot(page, "account");

  const change = async (current: string, next: string) => {
    await page.getByRole("button", { name: "Change password" }).click();
    const sheet = page.getByRole("dialog", { name: "Change password" });
    await sheet.getByLabel("Current password").fill(current);
    await sheet.getByLabel("New password").fill(next);
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/^Password changed/)).toBeVisible();
    await expect(sheet).toBeHidden();
  };
  await change(E2E.password, "rui-smashes-hard-3");
  // Still signed in here; the new password works on a fresh sign-in.
  await page.context().clearCookies();
  await signIn(page, PEOPLE.rui.email, "rui-smashes-hard-3");
  await page.goto("/account");
  // Put it back for the other specs.
  await change("rui-smashes-hard-3", E2E.password);
});
