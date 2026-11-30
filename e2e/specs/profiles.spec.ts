import { expect, test } from "@playwright/test";
import { PEOPLE } from "../support/env";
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
  await expect(page.locator('[data-sidebar="footer"] img')).toHaveAttribute("src", /\/api\/media\/profiles\/[a-f0-9]{24}\/photo\/[a-f0-9]{32}$/);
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

test("members list: search is accent-insensitive", async ({ page }) => {
  await signIn(page, PEOPLE.ana.email);
  await page.getByRole("link", { name: "Members" }).first().click();
  await page.getByPlaceholder("Search members…").fill("rui santos");
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByPlaceholder("Search members…").fill("");
  await shot(page, "members");
});
