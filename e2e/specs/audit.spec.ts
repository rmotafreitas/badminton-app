import { expect, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
import { shot, signIn } from "../support/helpers";

test("a system admin anonymises someone by holding the button; the audit trail shows it and can't be exported", async ({ page }) => {
  await signIn(page, PEOPLE.admin.email);
  await page.goto("/data/users");

  // Someone to erase (the seeded people stay as they are for the other specs).
  await page.getByRole("button", { name: "New", exact: true }).click();
  const create = page.getByRole("dialog", { name: "New in Members" });
  await create.getByLabel("Name", { exact: true }).fill("Apagar Pessoa");
  await create.getByLabel("Email").fill("apagar@e2e.test");
  await create.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Created.")).toBeVisible();

  await page.getByPlaceholder("Search…").fill("apagar");
  await page.getByRole("row", { name: /Apagar Pessoa/ }).click();
  const sheet = page.getByRole("dialog", { name: "Apagar Pessoa" });
  await sheet.getByRole("button", { name: /Anonymise/ }).click();
  const confirm = page.getByRole("alertdialog", { name: "Anonymise Apagar Pessoa?" });
  await expect(confirm).toContainText("Their games and ratings stay");
  await shot(page, "anonymise");

  // A tap isn't enough: it has to be held.
  const hold = confirm.getByRole("button", { name: "Hold to anonymise" });
  await hold.click();
  await page.waitForTimeout(400);
  await expect(confirm).toBeVisible();
  await hold.hover();
  await page.mouse.down();
  await expect(page.getByText("Apagar Pessoa was anonymised.")).toBeVisible({ timeout: 5000 });
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: "Deleted player" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The audit trail: read-only, no export, the anonymisation on top.
  await page.goto("/data/auditEvents");
  await expect(page.getByRole("heading", { name: "Audit trail" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New", exact: true })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Account anonymised/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Failed sign-ins", exact: true }).click();
  await expect(page).toHaveURL(/view=failedSignIns/);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("row", { name: /Account created/ }).first().click();
  const entry = page.getByRole("dialog");
  await expect(entry.getByText("Changes")).toBeVisible();
  await expect(entry.getByText("apagar@e2e.test")).toHaveCount(0); // scrubbed with the person
  await shot(page, "audit-entry");
});

test("a club admin sees their club's trail, without addresses", async ({ page }) => {
  await signIn(page, PEOPLE.clara.email);
  await page.goto("/data/auditEvents");
  await expect(page.getByRole("heading", { name: "Audit trail" })).toBeVisible();
  await expect(page.getByText("Your club").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /Signed in/ }).first()).toBeVisible();
  await page.getByRole("row", { name: /Signed in/ }).first().click();
  await expect(page.getByRole("dialog").getByText("IP address")).toHaveCount(0);
});
