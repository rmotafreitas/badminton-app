import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { PEOPLE } from "../support/env";
import { shot, signIn } from "../support/helpers";

// "Sign everyone out" isn't exercised here: it would end the other specs' sessions (system tests cover it).
test("a system admin sees the system's health and downloads a full backup", async ({ page }, testInfo) => {
  await signIn(page, PEOPLE.admin.email);
  await page.getByRole("link", { name: "System" }).first().click();
  await expect(page.getByRole("heading", { name: "System" })).toBeVisible();
  await expect(page.getByTestId("system-status")).toContainText("Answering");
  const collections = page.getByTestId("system-collections");
  await expect(collections.getByText("User", { exact: true })).toBeVisible();
  await expect(collections.locator("li").filter({ hasText: "AuthSession" })).toContainText("Not backed up");
  await shot(page, "system");

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download backup" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^badminton-buddy-backup-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
  await expect(page.getByText(/Backup downloaded: \d+ documents\./)).toBeVisible();

  const path = testInfo.outputPath("backup.zip");
  await download.saveAs(path);
  const files = unzipSync(readFileSync(path));
  const manifest = JSON.parse(strFromU8(files["manifest.json"]!)) as { collections: { name: string; count: number }[] };
  const count = (name: string) => manifest.collections.find((c) => c.name === name)?.count ?? 0;
  expect(count("User")).toBeGreaterThan(5);
  expect(count("Club")).toBeGreaterThan(0);
  expect(files["AuthSession.jsonl"]).toBeUndefined();
  const users = strFromU8(files["User.jsonl"]!).trimEnd().split("\n").map((line) => JSON.parse(line));
  expect(users).toHaveLength(count("User"));
  expect(users.find((u) => u.email === PEOPLE.admin.email)).toMatchObject({ _id: { $oid: expect.stringMatching(/^[a-f0-9]{24}$/) }, roles: ["SYSTEM_ADMIN"] });
});

test("the System page isn't there for club admins", async ({ page }) => {
  await signIn(page, PEOPLE.clara.email);
  await expect(page.getByRole("link", { name: "System" })).toHaveCount(0);
  await page.goto("/system");
  await expect(page.getByRole("heading", { name: "System" })).toHaveCount(0);
});
