import { expect, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
import { gameForm } from "../support/game-form";
import { shot, signIn } from "../support/helpers";

test("phone: bottom tabs, the big + offers what to do next, the sidebar is a sheet", async ({ page }) => {
  await page.goto("/login");
  await shot(page, "login");
  await signIn(page, PEOPLE.ana.email);
  await shot(page, "dashboard");
  const tabs = page.getByRole("navigation").last();
  await tabs.getByRole("link", { name: "Games" }).click();
  await expect(page).toHaveURL(/\/games/);
  await shot(page, "games");

  // The + is a bottom sheet of actions, all in thumb reach.
  await tabs.getByRole("button", { name: "New game" }).click();
  const actions = page.getByRole("dialog", { name: "What do you want to do?" });
  await expect(actions.getByRole("link", { name: /Keep score/ })).toBeVisible();
  await shot(page, "actions");
  await actions.getByRole("link", { name: /Enter a result/ }).click();
  const dialog = page.getByRole("dialog", { name: "Register a game" });
  await expect(dialog.getByRole("button", { name: "Team 1 1", exact: true })).toContainText(PEOPLE.ana.name);
  // The score is a grid of big numbers, never the keyboard.
  await dialog.getByRole("button", { name: "Team 1 Score", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Team 1 score" }).getByRole("button", { name: "21, most games" })).toBeVisible();
  await shot(page, "score-picker");
  await page.getByRole("dialog", { name: "Team 1 score" }).getByRole("button", { name: "21", exact: true }).click();
  await page.getByRole("dialog", { name: "Team 2 score" }).getByRole("button", { name: "18", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Team 2 Score", exact: true })).toHaveText("18");
  await shot(page, "game-register");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("link", { name: "Training" }).click();
  await expect(page).toHaveURL(/\/training-review/);
  await expect(page.getByRole("dialog")).toBeHidden();
  await shot(page, "training");

  // Navigating from the account menu inside the sheet closes the sheet too.
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Ana Silva/ }).click();
  await page.getByRole("menuitem", { name: "My profile" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.goto("/training-review");
  await tabs.getByRole("link", { name: "Profile" }).click();
  await shot(page, "profile");
});

test("phone: keep score live — tap a half per rally, undo, then save the game", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.goto("/score");
  // You're already on your side; the opponent is one tap away (or later, when saving).
  await expect(page.getByRole("button", { name: "Your side 1" })).toContainText(PEOPLE.ana.name);
  await page.getByRole("button", { name: "Opponents 1" }).click();
  await page.getByRole("option", { name: new RegExp(PEOPLE.bruno.name) }).click();
  await shot(page, "score-setup");
  await page.getByRole("button", { name: "Start" }).click();

  const ana = page.getByRole("button", { name: "Point for Ana" });
  const bruno = page.getByRole("button", { name: "Point for Bruno" });
  await bruno.click();
  await expect(bruno).toContainText("1");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(bruno).toContainText("0");
  for (let i = 0; i < 20; i++) await ana.click();
  await bruno.click();
  await shot(page, "scoreboard");
  await ana.click();

  // 21–1: game over; save it straight away (the result form is already filled in).
  const over = page.getByRole("alertdialog", { name: "Game over" });
  await expect(over.getByText("21–1")).toBeVisible();
  await shot(page, "game-over");
  await over.getByRole("button", { name: "Save game" }).click();
  const form = page.getByRole("dialog", { name: "Register a game" });
  await expect(form.getByRole("button", { name: "Team 1 Score", exact: true })).toHaveText("21");
  await expect(form.getByRole("button", { name: "Team 2 Score", exact: true })).toHaveText("1");
  await expect(form.getByRole("button", { name: "Team 2 1", exact: true })).toContainText(PEOPLE.bruno.name);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/games\/[a-f0-9]{24}$/);
  await expect(page.getByText("Winner", { exact: true })).toBeVisible();

  // The match is cleared: the next visit starts fresh.
  await page.goto("/score");
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
});

test("phone: the install card explains how to add the app, and 'not now' sticks", async ({ page }) => {
  await signIn(page, PEOPLE.rui.email);
  await expect(page.getByText("Install Badminton Buddy")).toBeVisible();
  // No install prompt in a test browser: the card falls back to the browser-menu steps.
  await page.getByRole("button", { name: "Install", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "Add to your home screen" });
  await expect(guide.getByText(/Install app.*Add to Home screen/)).toBeVisible();
  await shot(page, "install-guide");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByText("Install Badminton Buddy")).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Install Badminton Buddy")).toBeHidden();
});

test("phone: club admins manage members and browse data as cards and sheets", async ({ page }) => {
  await signIn(page, PEOPLE.clara.email);
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Members" }).click();
  await expect(page.getByRole("button", { name: "Add member" })).toBeVisible();
  await shot(page, "members-club-admin");

  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Data" }).click();
  await shot(page, "data-index");
  await page.getByRole("main").getByRole("link", { name: /Members/ }).click();
  // Rows are cards on a phone: tap one, its details come up in a bottom sheet.
  await page.getByRole("button", { name: new RegExp(PEOPLE.ana.name) }).click();
  const sheet = page.getByRole("dialog", { name: PEOPLE.ana.name });
  await expect(sheet).toBeVisible();
  await shot(page, "data-record");
  // From her sheet to her games (a club admin sees the tables of their club only), then back via a view.
  await sheet.getByRole("link", { name: /Games/ }).click();
  await expect(page.getByText(`Of ${PEOPLE.ana.name}`)).toBeVisible();
  await page.goto("/data/users?view=coaches");
  await expect(page.getByRole("button", { name: "Coaches", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: new RegExp(PEOPLE.coach.name) })).toBeVisible();
  await shot(page, "data-view");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Excel (.xlsx)" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
});

test("phone: the registration form, from the sidebar to the details sheet", async ({ page }) => {
  await signIn(page, PEOPLE.rui.email);
  await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Registration" }).click();
  await expect(page.getByRole("button", { name: "Download form (PDF)" })).toBeVisible();
  await shot(page, "registration");
  await page.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByRole("dialog", { name: "Your details" }).getByLabel("Postal code").first()).toBeVisible();
  await shot(page, "registration-details");
});

test("phone: crop a photo with a pinch and a drag, without moving the sheet underneath", async ({ page }) => {
  await signIn(page, PEOPLE.rui.email);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit your profile" });
  await sheet.locator('input[type="file"]').nth(1).setInputFiles(".fixtures/avatar.png");
  const cropper = page.getByRole("dialog", { name: "Photo" });
  const area = cropper.getByTestId("crop-area");
  await expect(area).toBeVisible();
  const box = (await area.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // Real touches (Chrome turns them into pointer events, as on a phone).
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
  // Two fingers spread from 40 to 160 px apart: four times closer.
  await touch("touchStart", [[x - 20, y], [x + 20, y]]);
  for (let i = 1; i <= 8; i++) await touch("touchMove", [[x - 20 - i * 7.5, y], [x + 20 + i * 7.5, y]]);
  await touch("touchEnd", []);
  // One finger dragged down: it moves the photo, not the bottom sheet behind (which a downward swipe would close).
  await touch("touchStart", [[x, y]]);
  for (let i = 1; i <= 8; i++) await touch("touchMove", [[x, y + i * 25]]);
  await touch("touchEnd", []);
  await shot(page, "image-crop");
  await cropper.getByRole("button", { name: "Use", exact: true }).click();
  await expect(cropper).toBeHidden();
  await expect(sheet).toBeVisible();

  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/profiles/me/images/photo") && r.request().method() === "PUT");
  await sheet.getByRole("button", { name: "Save" }).click();
  const response = await uploaded;
  expect(response.status()).toBe(200);
  const { photoUrl } = (await response.json()) as { photoUrl: string };
  const [width, height] = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }, photoUrl);
  // A quarter of the 640 px fixture, square.
  expect(width).toBe(height);
  expect(width).toBeGreaterThanOrEqual(155);
  expect(width).toBeLessThanOrEqual(165);
});

test("phone: the recap's share button stays above the tabs, in thumb reach", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  const d = new Date();
  await page.goto(`/recap/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  await expect(page.locator("[data-recap-card]")).toBeVisible();
  const share = page.getByRole("button", { name: "Share", exact: true }).last();
  await expect(page.getByRole("button", { name: "Download", exact: true }).last()).toBeInViewport();
  await expect(share).toBeVisible();
  await page.mouse.wheel(0, 2000);
  await expect(share).toBeInViewport();
  const tabs = await page.locator("nav").last().boundingBox();
  const button = await share.boundingBox();
  expect(button!.y + button!.height).toBeLessThanOrEqual(tabs!.y + 1);
  await shot(page, "recap");
});
