import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { E2E, PEOPLE } from "../support/env";
import { pickImage, shot, signIn } from "../support/helpers";

const openDataTable = async (page: Page, name: string) => {
  await page.getByRole("link", { name: "Data" }).click();
  await expect(page).toHaveURL(/\/data$/);
  await page.getByRole("main").getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
};

test("a system admin browses every table: search, filter, sort, details, CSV", async ({ page }) => {
  await signIn(page, PEOPLE.admin.email);
  await page.getByRole("link", { name: "Data" }).click();
  for (const table of ["Clubs", "Members", "Games", "Training reviews", "Sessions", "Sign-in codes", "Rate limits"]) {
    await expect(page.getByRole("main").getByRole("link", { name: new RegExp(table) })).toBeVisible();
  }
  await shot(page, "data-index");

  await page.getByRole("main").getByRole("link", { name: /Members/ }).click();
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) })).toBeVisible();
  await page.getByPlaceholder("Search…").fill("silva");
  await expect(page).toHaveURL(/q=silva/);
  await expect(page.getByRole("row")).toHaveCount(2); // header + Ana
  await page.getByPlaceholder("Search…").fill("");
  await page.getByRole("combobox", { name: "Roles" }).click();
  await page.getByRole("option", { name: "Club admin" }).click();
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.clara.name) })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear" }).click();
  await page.getByRole("button", { name: "Name" }).click();
  await expect(page).toHaveURL(/sort=name/);
  await shot(page, "data-members");

  await page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).click();
  const sheet = page.getByRole("dialog", { name: PEOPLE.ana.name });
  await expect(sheet.getByText(PEOPLE.ana.email)).toBeVisible();
  await shot(page, "data-record");
  await sheet.getByRole("button", { name: "Edit" }).click();
  await expect(sheet.getByRole("button", { name: "Admin", exact: true })).toBeVisible(); // system admins may grant it
  await page.keyboard.press("Escape");

  // Related rows: from Ana's sheet to her games, the list filtered to her.
  await page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).click();
  await page.getByRole("dialog", { name: PEOPLE.ana.name }).getByRole("link", { name: /Games/ }).click();
  await expect(page).toHaveURL(/\/data\/games\?.*of=users/);
  await expect(page.getByText(`Of ${PEOPLE.ana.name}`)).toBeVisible();
  await shot(page, "data-related");
  await page.getByRole("button", { name: "Clear" }).first().click();
  await expect(page.getByText(`Of ${PEOPLE.ana.name}`)).toHaveCount(0);

  // Views: named lists, one tap away.
  await page.goto("/data/users");
  await page.getByRole("button", { name: "Coaches", exact: true }).click();
  await expect(page).toHaveURL(/view=coaches/);
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.coach.name) })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) })).toHaveCount(0);
  await shot(page, "data-view");
  await page.getByRole("button", { name: "All", exact: true }).click();

  // Export: a real Excel file, or CSV, built in the browser.
  let download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "Excel (.xlsx)" }).click();
  const xlsx = await download;
  expect(xlsx.suggestedFilename()).toMatch(/^users-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(readFileSync(await xlsx.path()).subarray(0, 2).toString()).toBe("PK"); // a zip, as .xlsx files are
  download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: "CSV" }).click();
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv.split("\r\n")[0]).toMatch(/^\uFEFF?id,Name,Email,/);
  expect(csv).toContain("Ana Silva");
  expect(csv).not.toContain("passwordHash");
});

test("a club admin edits the club and manages members", async ({ page }) => {
  await signIn(page, PEOPLE.clara.email);
  await page.getByRole("link", { name: "Members" }).first().click();

  // Edit the club: name, picture.
  await page.getByRole("button", { name: "Edit club" }).click();
  const clubDialog = page.getByRole("dialog", { name: "Edit club" });
  await clubDialog.getByLabel("Location").fill("Porto");
  await pickImage(page, clubDialog.locator('input[type="file"]').nth(1), ".fixtures/avatar.png");
  await clubDialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Club saved.")).toBeVisible();

  // Invite someone new by email: they're on the roster right away.
  await page.getByRole("button", { name: "Add member" }).click();
  const add = page.getByRole("dialog", { name: /Add someone to/ });
  await add.getByLabel("Email").fill("nova@e2e.test");
  await add.getByLabel(/Name/).fill("Nova Pessoa");
  await add.getByRole("button", { name: "Coach" }).click();
  await shot(page, "members-add");
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByText(/Nova Pessoa is in the club/)).toBeVisible();
  const nova = page.getByRole("row", { name: /Nova Pessoa/ });
  await expect(nova).toBeVisible();

  // Make the newcomer a club admin instead of a coach (seeded people keep their roles for the other specs).
  await nova.getByRole("button", { name: "Member actions" }).click();
  await page.getByRole("menuitem", { name: "Change roles" }).click();
  const roles = page.getByRole("dialog", { name: "Roles of Nova Pessoa" });
  await expect(roles.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0); // not for club admins
  await roles.getByRole("button", { name: "Coach" }).click();
  await roles.getByRole("button", { name: "Club admin" }).click();
  await roles.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Roles saved.")).toBeVisible();
  await expect(nova.getByText("Club admin")).toBeVisible();
  await shot(page, "members-club-admin");

  // Remove the invite again.
  await nova.getByRole("button", { name: "Member actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from club" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove from club" }).click();
  await expect(page.getByText(/Nova Pessoa left the club/)).toBeVisible();
  await expect(page.getByRole("row", { name: /Nova Pessoa/ })).toHaveCount(0);

  // The Data area shows only the club's tables, scoped to the club.
  await openDataTable(page, "Members");
  await expect(page.getByText("Your club").first()).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.admin.name) })).toHaveCount(0);

  // Club admins edit what they can set adding someone: photo, cover, name, email, phone, roles, active.
  await page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).click();
  let sheet = page.getByRole("dialog", { name: PEOPLE.ana.name });
  await sheet.getByRole("button", { name: "Edit" }).click();
  for (const label of ["Name", "Email", "Phone", "Roles", "Active"]) await expect(sheet.getByText(label, { exact: true }).first()).toBeVisible();
  await sheet.getByLabel("Name").fill(`${PEOPLE.ana.name} E2E`);
  await shot(page, "data-member-edit");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  sheet = page.getByRole("dialog", { name: `${PEOPLE.ana.name} E2E` });
  await sheet.getByRole("button", { name: "Edit" }).click();
  await sheet.getByLabel("Name").fill(PEOPLE.ana.name);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog", { name: PEOPLE.ana.name }).getByRole("button", { name: "Edit" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Their photo and cover are fields like the others, cropped the same way as on a profile.
  await page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).click();
  sheet = page.getByRole("dialog", { name: PEOPLE.ana.name });
  await sheet.getByRole("button", { name: "Edit" }).click();
  const photoUpload = page.waitForResponse((r) => /\/api\/data\/users\/[a-f0-9]{24}\/images\/photo$/.test(r.url()) && r.request().method() === "PUT");
  const coverUpload = page.waitForResponse((r) => /\/api\/data\/users\/[a-f0-9]{24}\/images\/banner$/.test(r.url()) && r.request().method() === "PUT");
  await pickImage(page, sheet.locator('input[type="file"]').nth(1), ".fixtures/avatar.png");
  await pickImage(page, sheet.locator('input[type="file"]').nth(0), ".fixtures/avatar.png");
  await shot(page, "data-member-images");
  await sheet.getByRole("button", { name: "Save" }).click();
  expect((await photoUpload).status()).toBe(200);
  expect((await coverUpload).status()).toBe(200);
  await expect(sheet.getByRole("button", { name: "Edit" })).toBeVisible(); // saved: back to the details
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).locator('img[src*="/api/media/profiles/"]')).toBeVisible();

  // From a member's Data sheet straight to their registration.
  await page.getByRole("row", { name: new RegExp(PEOPLE.ana.name) }).click();
  await page.getByRole("dialog", { name: PEOPLE.ana.name }).getByRole("link", { name: "Registrations" }).click();
  await expect(page).toHaveURL(/\/club-registrations\?member=[a-f0-9]{24}/);
  await expect(page.getByRole("dialog", { name: PEOPLE.ana.name })).toBeVisible();
});

test("game scores are edited with the score grid; players don't get the Data area", async ({ page, browser }) => {
  await signIn(page, PEOPLE.coach.email);
  // A game to edit, whatever ran before (same-origin call with the coach's session cookie).
  const api = (path: string, init?: { method?: string; data?: unknown }) =>
    page.request.fetch(`${E2E.webUrl}/api${path}`, { ...init, headers: { origin: E2E.webUrl, "content-type": "application/json" } });
  const { clubId } = ((await (await api("/auth/session")).json()) as { user: { clubId: string } }).user;
  const { members } = (await (await api(`/clubs/${clubId}`)).json()) as { members: { id: string }[] };
  const created = await api("/games", {
    method: "POST",
    data: { clubId, type: "SINGLES", team1PlayerIds: [members[0]!.id], team2PlayerIds: [members[1]!.id], team1Points: 21, team2Points: 9, confirmDuplicate: true },
  });
  expect(created.status()).toBe(200);
  await openDataTable(page, "Games");
  const first = page.getByRole("row").nth(1);
  await expect(first).toBeVisible();
  await first.click();
  const sheet = page.getByRole("dialog").first();
  await sheet.getByRole("button", { name: "Edit" }).click();
  await sheet.getByRole("button", { name: "Set 1, Team 2" }).click();
  await page.getByRole("dialog", { name: "Set 1 · Team 2" }).getByRole("button", { name: "17", exact: true }).click();
  await shot(page, "data-game-edit");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(sheet.getByText(/–17/)).toBeVisible();

  // Change a player: take team 1's player out, put the same person back with the picker, save.
  await sheet.getByRole("button", { name: "Edit" }).click();
  const chip = sheet.getByRole("button", { name: /^Remove / }).first();
  const removed = ((await chip.getAttribute("aria-label")) ?? "").replace(/^Remove /, "");
  await chip.click();
  await expect(sheet.getByRole("button", { name: `Remove ${removed}` })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Team 1", exact: true }).click();
  await page.getByRole("dialog", { name: "Team 1" }).getByRole("button", { name: removed, exact: true }).click();
  await expect(sheet.getByRole("button", { name: `Remove ${removed}` })).toBeVisible();
  // Singles: one a side, so the picker is gone once the team is full.
  await expect(sheet.getByRole("button", { name: "Team 1", exact: true })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();

  const other = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: test.info().project.use.baseURL });
  const asAna = await other.newPage();
  await signIn(asAna, PEOPLE.ana.email);
  await expect(asAna.getByRole("link", { name: "Data" })).toHaveCount(0);
  await asAna.goto("/data");
  await expect(asAna.getByText("Page not found")).toBeVisible();
  await other.close();
});
