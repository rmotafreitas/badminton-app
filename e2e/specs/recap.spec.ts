import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { E2E, PEOPLE } from "../support/env";
import { shot, signIn } from "../support/helpers";

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// Beatriz played her first game in the badges spec (it runs first: specs run in file order, one at a time).
test("the month's recap: from the dashboard to a 1080×1920 image", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  // Exact: in December and January the year's banner is a link too, and its text ends the same way.
  await page.getByRole("link", { name: "See your recap", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/recap/${thisMonth()}$`));

  const card = page.locator("[data-recap-card]");
  await expect(card).toBeVisible();
  // Her one game was a 21–9 win against Rui: the card names him short, the page in full.
  await expect(card).toContainText("Rui S.");
  await expect(card).toContainText("Clube E2E");
  await expect(page.getByText("Rui Santos").first()).toBeVisible();
  await shot(page, "recap-page", { fullPage: true });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`badminton-${thisMonth()}.png`);
  await file.saveAs("screenshots/recap-month.png");
  // A real PNG at the story size.
  const size = await page.evaluate(async (path) => {
    const bitmap = await createImageBitmap(await (await fetch(path)).blob());
    return [bitmap.width, bitmap.height];
  }, `data:image/png;base64,${(await import("node:fs")).readFileSync("screenshots/recap-month.png").toString("base64")}`);
  expect(size).toEqual([1080, 1920]);
});

test("on a computer, Share copies the image to paste anywhere", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, PEOPLE.bea.email);
  await page.goto(`/recap/${thisMonth()}`);
  await expect(page.locator("[data-recap-card]")).toBeVisible();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByText("Image copied: paste it into WhatsApp, Instagram or anywhere.")).toBeVisible();
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  expect(types).toContain("image/png");
});

test("the year's recap and the profile's list of recaps", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  await page.goto("/profile");
  const year = String(new Date().getFullYear());
  await page.getByRole("link", { name: year, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/recap/${year}$`));
  await expect(page.locator("[data-recap-card]")).toContainText(year);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await (await download).saveAs("screenshots/recap-year.png");
});

test("a period that isn't a month or a year is not found", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  await page.goto("/recap/2026-13");
  await expect(page.locator("[data-recap-card]")).toHaveCount(0);
});

test("a busy month still fits the image: three partners, three rivals, highlights, badges", async ({ page }) => {
  await signIn(page, PEOPLE.bea.email);
  const api = (path: string, init?: { method?: string; data?: unknown }) =>
    page.request.fetch(`${E2E.webUrl}/api${path}`, { ...init, headers: { origin: E2E.webUrl, "content-type": "application/json" } });
  const { user } = (await (await api("/auth/session")).json()) as { user: { id: string; clubId: string } };
  const { members } = (await (await api(`/clubs/${user.clubId}`)).json()) as { members: { id: string; name: string }[] };
  const id = (name: string) => members.find((m) => m.name === name)!.id;
  const [ana, bruno, rui, clara, carla] = [PEOPLE.ana, PEOPLE.bruno, PEOPLE.rui, PEOPLE.clara, PEOPLE.coach].map((p) => id(p.name));
  const comeback = [
    { team1Score: 18, team2Score: 21 },
    { team1Score: 23, team2Score: 21 },
    { team1Score: 21, team2Score: 17 },
  ];
  const games = [
    { type: "DOUBLES", team1PlayerIds: [user.id, ana], team2PlayerIds: [bruno, rui], sets: comeback },
    { type: "DOUBLES", team1PlayerIds: [user.id, clara], team2PlayerIds: [bruno, carla], sets: [{ team1Score: 21, team2Score: 12 }] },
    { type: "DOUBLES", team1PlayerIds: [user.id, carla], team2PlayerIds: [ana, rui], sets: [{ team1Score: 30, team2Score: 29 }] },
    { type: "SINGLES", team1PlayerIds: [user.id], team2PlayerIds: [bruno], sets: [{ team1Score: 21, team2Score: 19 }] },
    { type: "SINGLES", team1PlayerIds: [user.id], team2PlayerIds: [ana], sets: [{ team1Score: 15, team2Score: 21 }] },
    { type: "DOUBLES", team1PlayerIds: [user.id, ana], team2PlayerIds: [clara, rui], sets: [{ team1Score: 21, team2Score: 16 }] },
  ];
  for (const g of games) expect((await api("/games", { method: "POST", data: { clubId: user.clubId, ...g } })).status()).toBe(200);
  // A cover photo: the image's background, with a tint picked from how bright it is.
  const cover = await page.request.put(`${E2E.webUrl}/api/profiles/me/images/banner`, {
    headers: { origin: E2E.webUrl },
    multipart: { file: { name: "cover.png", mimeType: "image/png", buffer: readFileSync(".fixtures/avatar.png") } },
  });
  expect(cover.status()).toBeLessThan(300);

  await page.goto(`/recap/${thisMonth()}`);
  const card = page.locator("[data-recap-card]");
  await expect(card).toContainText("Ana S.");
  // Nothing spills past the card: its footer is inside it.
  const footer = card.getByText(/^Badminton Buddy ·/);
  const [cardBox, footerBox] = [await card.boundingBox(), await footer.boundingBox()];
  expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await (await download).saveAs("screenshots/recap-busy.png");
});
