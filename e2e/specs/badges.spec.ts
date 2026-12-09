import { expect, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
import { gameForm } from "../support/game-form";
import { shot, signIn } from "../support/helpers";

test("a first game earns badges: a toast at once, then on the profile", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  // No singles game yet: the rating is the provisional starting one.
  await expect(page.getByText("Singles rating").locator("xpath=ancestor::*[@data-slot='card'][1]")).toContainText("1000 (?)");
  await page.goto("/profile");
  const badges = page.locator("[data-slot='card']", { has: page.getByText("Badges", { exact: true }) });
  await expect(badges).toContainText("0 of 11 earned");

  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("menuitem", { name: /Enter a result/ }).click();
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  const form = gameForm(page, dialog);
  await form.player("Team 2 1", PEOPLE.rui.name);
  await form.row("Score", 21, 9);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  // 21–9: first game, first win, and a one-sided set. Three badges, one toast naming them.
  await expect(page.getByText("3 new badges")).toBeVisible();
  await expect(page.getByText("Regular · Winner · Dominant")).toBeVisible();
  // Saving opens the games list; the profile has the badges.
  await page.getByRole("link", { name: "Profile" }).first().click();
  await expect(badges).toContainText("3 of 11 earned");
  await expect(badges.getByRole("listitem").first()).toContainText("Bronze");
  await shot(page, "profile-badges", { fullPage: true });
});
