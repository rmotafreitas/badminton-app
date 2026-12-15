import { expect, type Page, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
import { gameForm } from "../support/game-form";
import { shot, signIn } from "../support/helpers";

/** The service worker has stored the whole app and controls the page. */
async function appInstalled(page: Page) {
  await page.waitForFunction(async () => (await navigator.serviceWorker?.getRegistration())?.active?.state === "activated", undefined, { timeout: 30_000 });
  // The first page was loaded before the worker existed: a reload puts it in charge.
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test("the app opens with no network at all, on any screen, with the last data and the faces", async ({ page, context }) => {
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  // Visit the members once, so their names (and any photos) are on this phone.
  await page.goto("/users");
  await expect(page.getByRole("link", { name: new RegExp(PEOPLE.rui.name) }).first()).toBeVisible();

  await context.setOffline(true);
  // A cold start offline: the shell and every screen's code come from the worker, the data from the saved cache.
  await page.goto("/dashboard");
  await expect(page.getByRole("status").filter({ hasText: "You're offline" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const [link, url] of [["Games", /\/games/], ["Profile", /\/profile/]] as const) {
    await page.getByRole("navigation").last().getByRole("link", { name: link }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  // A screen never opened before in this session still loads: its code was stored ahead.
  await page.goto("/standings");
  await expect(page.getByRole("heading", { level: 1, name: "Standings" })).toBeVisible();
  await page.goto("/users");
  await expect(page.getByRole("link", { name: new RegExp(PEOPLE.rui.name) }).first()).toBeVisible();
  await shot(page, "offline-cold-start");
  // The logo is a few kB from the worker's cache, not the 1.9 MB artwork.
  const logo = await page.evaluate(() => performance.getEntriesByType("resource").find((entry) => /logo-144.*\.webp$/.test(entry.name))?.name ?? null);
  expect(logo).not.toBeNull();
  await context.setOffline(false);
});

test("a game saved with no network waits on the phone, survives a restart and is sent when the network is back", async ({ page, context }) => {
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  // The form picks from the club's members: seeing them once puts them on this phone before the network goes.
  await page.goto("/users");
  await expect(page.getByRole("link", { name: new RegExp(PEOPLE.bruno.name) }).first()).toBeVisible();
  await page.getByRole("navigation").last().getByRole("link", { name: "Games" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();

  await context.setOffline(true);
  await page.getByRole("navigation").last().getByRole("button", { name: "New game" }).click();
  await page.getByRole("dialog", { name: "What do you want to do?" }).getByRole("link", { name: /Enter a result/ }).click();
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  const form = gameForm(page, dialog);
  await form.player("Team 2 1", PEOPLE.bruno.name);
  await form.row("Score", 21, 17);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved on this phone. It will be sent when you're back online.")).toBeVisible();
  await expect(dialog).toBeHidden();

  const waiting = page.getByRole("region", { name: "Waiting to be sent" });
  await expect(waiting).toContainText(PEOPLE.bruno.name);
  await expect(waiting).toContainText("21–17");
  await expect(page.getByRole("status").filter({ hasText: "1 game waiting to be sent." })).toBeVisible();
  await shot(page, "offline-game-waiting");

  // The app is closed and opened again, still offline: the game is still there.
  await page.goto("/games");
  await expect(page.getByRole("region", { name: "Waiting to be sent" })).toContainText("21–17");

  await context.setOffline(false);
  await expect(page.getByText("The games saved on this phone were sent. Ratings updated.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Waiting to be sent" })).toBeHidden();
  // It is a real game now, with its rating change, and exactly one of it.
  const row = page.getByRole("link", { name: new RegExp(`^${PEOPLE.ana.name} ${PEOPLE.bruno.name} 21 17 Rating change`) });
  await expect(row).toHaveCount(1);
  await row.click();
  // The list also says "Rating change" (to screen readers): look only once the game's own page is up.
  await expect(page).toHaveURL(/\/games\/[a-f0-9]{24}/);
  await expect(page.getByText("Rating change")).toBeVisible();
});

test("a server that is still waking up doesn't hold the app: screens open, and a new game is kept and sent when it answers", async ({ page, context }) => {
  test.setTimeout(90_000);
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  await page.goto("/users");
  await expect(page.getByRole("link", { name: new RegExp(PEOPLE.bruno.name) }).first()).toBeVisible();
  await page.getByRole("navigation").last().getByRole("link", { name: "Games" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();

  // From here on the server takes 8 s to answer anything, as when it was asleep.
  const WAKE_MS = 8_000;
  await context.route(/\/api\/(?!media)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, WAKE_MS));
    await route.continue().catch(() => undefined);
  });

  await page.getByRole("navigation").last().getByRole("button", { name: "New game" }).click();
  await page.getByRole("dialog", { name: "What do you want to do?" }).getByRole("link", { name: /Enter a result/ }).click();
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  const form = gameForm(page, dialog);
  await form.player("Team 2 1", PEOPLE.bruno.name);
  await form.row("Score", 21, 12);
  await dialog.getByRole("button", { name: "Save" }).click();
  // The form gives the server a few seconds, not the whole wake-up.
  await expect(dialog).toBeHidden({ timeout: WAKE_MS - 2_000 });
  await expect(page.getByText("Saved on this phone. It'll be sent as soon as the server answers.")).toBeVisible();
  const waiting = page.getByRole("region", { name: "Waiting to be sent" });
  await expect(waiting).toContainText("21–12");

  // Meanwhile a clubmate's page opens with what the roster knows, without waiting for their profile.
  await page.goto("/users");
  await page.getByRole("link", { name: new RegExp(PEOPLE.bruno.name) }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: PEOPLE.bruno.name })).toBeVisible({ timeout: WAKE_MS - 3_000 });

  // The server answers: the game goes out by itself, once.
  await expect(page.getByText("The games saved on this phone were sent. Ratings updated.")).toBeVisible({ timeout: 45_000 });
  await context.unroute(/\/api\/(?!media)/);
  await page.goto("/games");
  await expect(page.getByRole("region", { name: "Waiting to be sent" })).toBeHidden();
  await expect(page.getByRole("link", { name: new RegExp(`^${PEOPLE.ana.name} ${PEOPLE.bruno.name} 21 12 Rating change`) })).toHaveCount(1);
});

test("the same result saved again while the server is slow is not lost: it waits for the person's answer", async ({ page, context }) => {
  test.setTimeout(90_000);
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  await page.goto("/games");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();
  const enter = async () => {
    await page.getByRole("navigation").last().getByRole("button", { name: "New game" }).click();
    await page.getByRole("dialog", { name: "What do you want to do?" }).getByRole("link", { name: /Enter a result/ }).click();
    const dialog = page.getByRole("dialog", { name: "Register a game" });
    const form = gameForm(page, dialog);
    await form.player("Team 2 1", PEOPLE.rui.name);
    await form.row("Score", 21, 9);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
  };
  await enter();
  await expect(page.getByText("Game saved")).toBeVisible();
  await page.goto("/games");

  // The rematch ends the same, and this time the server is slow: the form closes before it could ask.
  await context.route(/\/api\/(?!media)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue().catch(() => undefined);
  });
  await enter();
  const waiting = page.getByRole("region", { name: "Waiting to be sent" });
  await expect(waiting.getByText("This result is already registered. Was it another game with the same score?")).toBeVisible({ timeout: 30_000 });
  await context.unroute(/\/api\/(?!media)/);
  // The question outlives the toast and a restart of the app.
  await page.goto("/games");
  await expect(waiting).toContainText("21–9");
  await expect(page.getByRole("status").filter({ hasText: "A saved game needs your answer." })).toBeVisible();
  await shot(page, "duplicate-waiting-for-answer");
  await waiting.getByRole("button", { name: "Save as another game" }).click();
  await expect(page.getByText("The games saved on this phone were sent. Ratings updated.")).toBeVisible({ timeout: 20_000 });
  await expect(waiting).toBeHidden();
  await expect(page.getByRole("link", { name: new RegExp(`^${PEOPLE.ana.name} ${PEOPLE.rui.name} 21 9 Rating change`) })).toHaveCount(2);
});

test("offline, a screen that isn't on the phone says so, and opens by itself when the network is back", async ({ page, context }) => {
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await context.setOffline(true);
  // The video analysis is big and rarely used: its code is fetched when asked for, not stored ahead.
  await page.getByRole("navigation").last().getByRole("link", { name: "Analysis" }).click();
  await expect(page.getByText("This screen isn't saved on this phone yet. It opens when you're back online.")).toBeVisible();
  await shot(page, "offline-screen-not-saved");
  // The rest of the app is still there.
  await page.getByRole("navigation").last().getByRole("link", { name: "Games" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();
  await page.getByRole("navigation").last().getByRole("link", { name: "Analysis" }).click();
  await expect(page.getByText("This screen isn't saved on this phone yet. It opens when you're back online.")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole("heading", { level: 1, name: "Rally Analysis" })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/analysis/);
});

test("a deploy that removed a screen's code reloads the app once instead of failing", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await appInstalled(page);
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => window.dispatchEvent(new Event("vite:preloadError", { cancelable: true })));
  await reloaded;
  await expect(page).toHaveURL(/\/dashboard/);
  // A second failure right after is left alone: no reload loop.
  await page.evaluate(() => {
    (window as unknown as { reloads: number }).reloads = 0;
    window.addEventListener("beforeunload", () => ((window as unknown as { reloads: number }).reloads += 1));
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { reloads: number }).reloads)).toBe(0);
});
