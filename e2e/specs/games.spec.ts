import { expect, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
import { gameForm } from "../support/game-form";
import { shot, signIn } from "../support/helpers";

const singlesRatingCell = (page: import("@playwright/test").Page) =>
  page.getByText("Singles rating").locator("xpath=ancestor::*[@data-slot='card'][1]").locator(".tabular").first();
/** The number alone: with no singles game yet it reads "1000 (?)". */
const singlesRating = async (page: import("@playwright/test").Page) => Number.parseInt(await singlesRatingCell(page).innerText(), 10);

test("register, review, edit and delete a game — ratings follow every step", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  const start = await singlesRating(page);

  // Register from the top bar's "New game" menu. A player starts on team 1; nothing is typed.
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("menuitem", { name: /Enter a result/ }).click();
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  const form = gameForm(page, dialog);
  await expect(dialog.getByRole("button", { name: "Team 1 1", exact: true })).toContainText(PEOPLE.ana.name);
  await form.player("Team 2 1", PEOPLE.bruno.name);
  // No "points or sets" question: one row is a points game.
  await form.row("Score", 21, 21);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("A set can't end in a draw.")).toBeVisible();
  await form.score("Team 2 Score", 15);
  await shot(page, "game-register");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Game saved — ratings updated.")).toBeVisible();
  await expect(dialog).toBeHidden();

  // The list and the dashboard update without a reload, and the row says what the win was worth.
  const row = page.getByRole("link", { name: /Ana Silva.*Bruno Costa/s }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(/\+\d+/);
  await shot(page, "games-rating-change");
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  // Exact numbers depend on everyone's ratings (other specs play games too): a win raises it.
  await expect.poll(async () => singlesRating(page)).toBeGreaterThan(start);
  await shot(page, "dashboard");

  // Detail → edit: Bruno won after all.
  await page.getByRole("link", { name: /Ana Silva.*Bruno Costa/s }).first().click();
  await expect(page.getByText("Winner", { exact: true })).toBeVisible();
  // Everyone's rating before and after, and who was the favourite.
  const ratings = page.locator("[data-slot='card']", { has: page.getByText("Rating change", { exact: true }) });
  // What the ratings expected, what happened, and the rule in one line.
  await expect(ratings.getByText("Expected, from the ratings")).toBeVisible();
  await expect(ratings.getByText("How it went")).toBeVisible();
  await expect(ratings.getByText(/Half is the result, half the points scored\./)).toBeVisible();
  await expect(ratings.getByRole("listitem").filter({ hasText: PEOPLE.ana.name })).toContainText(/\d+ → \d+.*\+\d+/s);
  await expect(ratings.getByRole("listitem").filter({ hasText: PEOPLE.bruno.name })).toContainText(/\d+ → \d+.*−\d+/s);
  await shot(page, "game-detail");
  await page.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit game" });
  await gameForm(page, edit).score("Team 1 Score", 15);
  await gameForm(page, edit).score("Team 2 Score", 21);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect.poll(async () => singlesRating(page)).toBeLessThan(start);

  // Delete: the rating replay brings Ana back to where she started.
  await page.goBack();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/games$/);
  await expect(page.getByText("Game deleted.")).toBeVisible();
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect.poll(() => singlesRating(page)).toBe(start);
});

test("doubles: four distinct players, and a coach can register for the club", async ({ page }) => {
  await signIn(page, PEOPLE.coach.email);
  await page.goto("/games?new=true");
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  await dialog.getByRole("radio", { name: "Doubles" }).click();
  const form = gameForm(page, dialog);
  // This coach also plays, so she starts on team 1; tapping her slot swaps her for someone else.
  await expect(dialog.getByRole("button", { name: "Team 1 1", exact: true })).toContainText(PEOPLE.coach.name);
  await form.player("Team 1 1", PEOPLE.ana.name);
  await form.player("Team 1 2", PEOPLE.bruno.name);
  await form.player("Team 2 1", PEOPLE.rui.name);
  // Someone already picked can't be picked twice.
  await dialog.getByRole("button", { name: "Team 2 2", exact: true }).click();
  await expect(page.getByRole("option", { name: new RegExp(PEOPLE.ana.name) })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("option", { name: new RegExp(PEOPLE.coach.name) }).click();
  // Adding a set turns the score into set 1 of a best-of-three.
  await form.row("Score", 21, 17);
  await dialog.getByRole("button", { name: "Add set" }).click();
  await form.row("Set 2", 19, 21);
  await dialog.getByRole("button", { name: "Add set" }).click();
  await form.row("Set 3", 21, 12);
  await expect(dialog.getByRole("button", { name: "Add set" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Game saved — ratings updated.")).toBeVisible();
  await page.getByRole("tab", { name: "Club games" }).click();
  await expect(page.getByRole("link", { name: /Ana Silva & Bruno Costa/ }).first()).toBeVisible();
  await shot(page, "games", { fullPage: true });
});

test("the same result entered again asks first: it's the same game, or save another", async ({ page }) => {
  await signIn(page, PEOPLE.rui.email);
  const register = async () => {
    await page.goto("/games?new=true");
    const dialog = page.getByRole("dialog", { name: "Register a game" });
    const form = gameForm(page, dialog);
    await form.player("Team 2 1", PEOPLE.clara.name);
    await form.row("Score", 21, 13);
    await dialog.getByRole("button", { name: "Save" }).click();
    return dialog;
  };
  const rows = page.getByRole("link", { name: /Rui Santos.*Clara Clube/s });
  await expect(await register()).toBeHidden();
  await expect(page.getByText("Game saved — ratings updated.")).toBeVisible();
  await expect(rows).toHaveCount(1);

  // Again, by mistake: nothing is saved until the person answers.
  await register();
  const ask = page.getByRole("dialog", { name: "Already registered?" });
  await expect(ask).toContainText(/You saved this same result \d+ min ago\./);
  await expect(ask).toContainText("21–13");
  await shot(page, "game-duplicate");
  await ask.getByRole("button", { name: "It's the same game" }).click();
  await expect(page.getByText("It was already saved. Nothing was added.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rows).toHaveCount(1);

  // They really did play the same score twice.
  await register();
  await ask.getByRole("button", { name: "Save as another game" }).click();
  await expect(page.getByText("Game saved — ratings updated.").first()).toBeVisible();
  await expect(rows).toHaveCount(2);
});

test("a game you didn't play is not found", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.goto("/games/0000000000000000000000aa");
  await expect(page.getByText("Page not found")).toBeVisible();
});

test("the games list narrows with taps, and the standings show the club's places", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.goto("/games?new=true");
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  const form = gameForm(page, dialog);
  await form.player("Team 2 1", PEOPLE.bruno.name);
  await form.row("Score", 21, 9);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Game saved — ratings updated.")).toBeVisible();
  // The whole row, so a 21–19 or a doubles game with the same two people is not taken for it.
  const game = page.getByRole("link", { name: /^Ana Silva Bruno Costa 21 9 Rating change/ });
  await expect(game).toHaveCount(1);

  // Won / Lost: one tap on, one tap off. The count and the record follow.
  const filters = page.getByRole("group", { name: "Filters" });
  await filters.getByRole("button", { name: "Lost", exact: true }).click();
  await expect(filters.getByRole("button", { name: "Lost", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(game).toHaveCount(0);
  await filters.getByRole("button", { name: "Won", exact: true }).click();
  await expect(game).toHaveCount(1);
  await expect(filters).toContainText(/\d+ games? · \d+W · 0L/);

  // Games with one person, picked from the club's list: nothing is typed.
  await filters.getByRole("button", { name: "Player", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(PEOPLE.bruno.name) }).click();
  await expect(game).toHaveCount(1);
  await shot(page, "games-filters");
  await filters.getByRole("button", { name: `Stop filtering by ${PEOPLE.bruno.name}` }).click();
  await filters.getByRole("button", { name: "Player", exact: true }).click();
  await page.getByRole("option", { name: new RegExp(PEOPLE.clara.name) }).click();
  await expect(page.getByText("No games match.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(game).toHaveCount(1);
  await expect(filters.getByRole("button", { name: "Won", exact: true })).toHaveAttribute("aria-pressed", "false");

  // The standings: every ranked player once, in order, each a link to their profile.
  await page.getByRole("link", { name: "Standings" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Standings" })).toBeVisible();
  await expect(page.getByText(/places compared with 30 days ago\./)).toBeVisible();
  const main = page.getByRole("main").last();
  const ana = main.getByRole("link", { name: new RegExp(PEOPLE.ana.name) });
  await expect(ana).toHaveCount(1);
  // Nobody was ranked a month ago in a club that has just started playing.
  await expect(ana).toContainText("New");
  await shot(page, "standings");
  await page.getByRole("radiogroup", { name: "Rank by" }).getByRole("radio", { name: "Doubles" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Standings" })).toBeVisible();
  await ana.or(page.getByText("Play a doubles game to enter these standings.")).first().waitFor();
  await page.getByRole("radiogroup", { name: "Rank by" }).getByRole("radio", { name: "Singles" }).click();
  await ana.click();
  await expect(page).toHaveURL(/\/profile\//);
  await expect(page.getByRole("heading", { level: 1, name: PEOPLE.ana.name })).toBeVisible();

  // Leave the club's games as they were for the other specs.
  await page.goto("/games");
  await game.click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Game deleted.")).toBeVisible();
});
