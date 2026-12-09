import { expect, test } from "@playwright/test";
import { E2E, PEOPLE } from "../support/env";
import { pickImage, shot, signIn } from "../support/helpers";

test("edit your profile with a photo; it appears everywhere and is cached forever", async ({ page }) => {
  await signIn(page, PEOPLE.coach.email);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit your profile" });
  await pickImage(page, dialog.locator('input[type="file"]').nth(1), ".fixtures/avatar.png");
  await dialog.getByLabel("Bio").fill("Head coach. Loves a good drop shot.");
  await dialog.getByLabel("Name").fill("Carla Coach");
  const imageResponse = page.waitForResponse((r) => /\/api\/media\/profiles\/[a-f0-9]{24}\/photo\//.test(r.url()));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  const image = await imageResponse;
  expect(image.headers()["cache-control"]).toBe("private, max-age=31536000, immutable");
  expect(image.headers()["content-type"]).toBe("image/webp");
  await expect(page.locator("p", { hasText: "Head coach. Loves a good drop shot." })).toBeVisible();
  // The sidebar avatar (session user) updated without a reload.
  await expect(page.locator('[data-sidebar="footer"] img')).toHaveAttribute("src", /\/api\/media\/profiles\//);
  await shot(page, "profile", { fullPage: true });
});

test("a refused photo doesn't undo the save; the dialog stays open to pick another", async ({ page }) => {
  await signIn(page, PEOPLE.bruno.email);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit your profile" });
  const photoInput = dialog.locator('input[type="file"]').nth(1);
  // Named and typed like a PNG, but not an image: the API reads the bytes, not the name.
  await photoInput.setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("definitely not a picture") });
  await dialog.getByLabel("Bio").fill("Saved even though the photo wasn't.");
  const refused = page.waitForResponse((r) => r.url().endsWith("/api/profiles/me/images/photo") && r.request().method() === "PUT");
  await dialog.getByRole("button", { name: "Save" }).click();
  expect((await refused).status()).toBe(422);
  await expect(page.getByText("Photo wasn't saved: that file isn't an image we can read.")).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(page.locator("p", { hasText: "Saved even though the photo wasn't." })).toBeVisible();

  await pickImage(page, photoInput, ".fixtures/avatar.png");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-sidebar="footer"] img')).toHaveAttribute("src", /\/api\/media\/profiles\/[a-f0-9]{24}\/photo\/[a-f0-9]{32}\?s=thumb$/);
});

test("a picked cover is cropped to 3:1 where you put it; cancelling the crop picks nothing", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit your profile" });
  const coverInput = dialog.locator('input[type="file"]').nth(0);

  await coverInput.setInputFiles(".fixtures/avatar.png");
  const cropper = page.getByRole("dialog", { name: "Cover" });
  await expect(cropper).toBeVisible();
  await cropper.getByRole("button", { name: "Cancel" }).click();
  await expect(cropper).toBeHidden();
  await expect(dialog.locator('img[src^="blob:"]')).toHaveCount(0); // nothing new picked

  // The fixture is square: zoomed in twice, the 3:1 crop is 320 × 107 of its pixels.
  await pickImage(page, coverInput, ".fixtures/avatar.png", async (c) => {
    await c.getByRole("slider", { name: "Zoom" }).fill("2");
    const area = (await c.getByTestId("crop-area").boundingBox())!;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width / 2 + 40, area.y + area.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    await shot(page, "image-crop");
  });
  await expect(dialog.locator('img[src^="blob:"]')).toHaveCount(1); // the crop, previewed before saving
  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/profiles/me/images/banner") && r.request().method() === "PUT");
  await dialog.getByRole("button", { name: "Save" }).click();
  const response = await uploaded;
  expect(response.status()).toBe(200);
  const { bannerUrl } = (await response.json()) as { bannerUrl: string };
  const size = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }, bannerUrl);
  expect(size).toEqual([320, 107]);
});

test("contact details: staff of the club see them, other players don't", async ({ page, browser }) => {
  await signIn(page, PEOPLE.coach.email);
  await page.getByRole("link", { name: "Members" }).first().click();
  await expect(page).toHaveURL(/\/users$/);
  await page.getByRole("table").getByRole("link", { name: new RegExp(PEOPLE.ana.name) }).click();
  await expect(page.getByText(PEOPLE.ana.email)).toBeVisible();
  const profileUrl = page.url();

  const other = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: test.info().project.use.baseURL });
  const asBruno = await other.newPage();
  await signIn(asBruno, PEOPLE.bruno.email);
  await asBruno.goto(profileUrl);
  await expect(asBruno.getByRole("heading", { name: PEOPLE.ana.name })).toBeVisible();
  await expect(asBruno.getByText(PEOPLE.ana.email)).toHaveCount(0);
  await asBruno.getByRole("tab", { name: "Head to head" }).click();
  await shot(asBruno, "profile-other");
  await other.close();
});

test("someone else's profile: their real totals, and partners kept apart from opponents", async ({ page }) => {
  // Bruno and Ana share games.spec's doubles game, as partners. Ana also has games Bruno wasn't in.
  await signIn(page, PEOPLE.coach.email);
  const api = (path: string, init?: { method?: string; data?: unknown }) =>
    page.request.fetch(`${E2E.webUrl}/api${path}`, { ...init, headers: { origin: E2E.webUrl, "content-type": "application/json" } });
  const { clubId } = ((await (await api("/auth/session")).json()) as { user: { clubId: string } }).user;
  const { members } = (await (await api(`/clubs/${clubId}`)).json()) as { members: { id: string; name: string }[] };
  const id = (name: string) => members.find((m) => m.name === name)!.id;
  const [ana, bruno, rui, coach] = [PEOPLE.ana, PEOPLE.bruno, PEOPLE.rui, PEOPLE.coach].map((p) => id(p.name));
  const post = (data: object) => api("/games", { method: "POST", data: { clubId, confirmDuplicate: true, ...data } });
  expect((await post({ type: "DOUBLES", team1PlayerIds: [bruno, ana], team2PlayerIds: [rui, coach], sets: [{ team1Score: 21, team2Score: 14 }] })).status()).toBe(200);
  expect((await post({ type: "SINGLES", team1PlayerIds: [ana], team2PlayerIds: [rui], sets: [{ team1Score: 21, team2Score: 11 }] })).status()).toBe(200);
  const history = (await (await api(`/games/ratings/${ana}`)).json()) as { singles: unknown[]; doubles: unknown[] };
  const total = history.singles.length + history.doubles.length;
  await page.context().clearCookies();

  await signIn(page, PEOPLE.bruno.email);
  await page.goto(`/profile/${ana}`);
  // A player only receives the games they shared with her; the totals still count all of hers.
  const games = page.locator(".rounded-xl", { has: page.getByText("Games", { exact: true }) }).first();
  await expect(games).toContainText(String(total));
  await page.getByRole("tab", { name: "Games" }).click();
  await expect(page.getByText(new RegExp(`\\d+ of ${total} games listed: only the ones you played in\\.`))).toBeVisible();

  await page.getByRole("tab", { name: "Head to head" }).click();
  const card = (title: string) => page.locator("[data-slot='card']", { has: page.getByText(title, { exact: true }) });
  // Won together: a win as partners, not a win over the partner.
  await expect(card("As partners").getByRole("link", { name: /Bruno Costa & Ana Silva/ })).toBeVisible();
  await expect(card("As partners").locator(".text-win").first()).not.toHaveText("0");
  await expect(card("Against each other").getByRole("link", { name: /Bruno Costa & Ana Silva/ })).toHaveCount(0);
  await shot(page, "profile-head-to-head", { fullPage: true });
});

test("members list: search is accent-insensitive", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.getByRole("link", { name: "Members" }).first().click();
  await page.getByPlaceholder("Search members…").fill("rui santos");
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByPlaceholder("Search members…").fill("");
  await shot(page, "members");
});

test("members list: ranked by singles or by doubles, and the choice sticks", async ({ page }) => {
  // Ana has doubles games by now (games.spec, and the test above).
  await signIn(page, PEOPLE.ana.email);
  await page.getByRole("link", { name: "Members" }).first().click();
  const rank = (name: string) => page.getByRole("row", { name: new RegExp(name) }).getByRole("cell").first();
  const by = (name: "Singles" | "Doubles") => page.getByRole("radiogroup", { name: "Rank by" }).getByRole("radio", { name });

  await by("Doubles").click();
  await expect(by("Doubles")).toBeChecked();
  await expect(rank(PEOPLE.ana.name)).toHaveText(/^\d+$/);
  // Searching doesn't renumber: her place is her place in the club.
  const place = await rank(PEOPLE.ana.name).innerText();
  await page.getByPlaceholder("Search members…").fill("ana");
  await expect(rank(PEOPLE.ana.name)).toHaveText(place);
  await page.getByPlaceholder("Search members…").fill("");
  await shot(page, "members-doubles");

  await page.reload();
  await expect(by("Doubles")).toBeChecked();
  await by("Singles").click();
  await expect(by("Singles")).toBeChecked();
});
