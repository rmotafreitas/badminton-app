import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ExportAborted } from "@/shared/lib/export/collect";
import { backupFileName, type BackupDocument, collectBackup } from "./backup";
import { zipBackup } from "./backup-zip";

const doc = (id: string): BackupDocument => ({ _id: { $oid: id }, name: `n${id}` });

/** Two documents a page, cursor = the last id. */
function pages(data: Record<string, BackupDocument[]>, fail: { times: number; status?: number } = { times: 0 }) {
  const calls: string[] = [];
  const fetchPage = async (collection: string, after: string | null) => {
    calls.push(`${collection}:${after ?? "-"}`);
    if (fail.times > 0) {
      fail.times--;
      throw Object.assign(new Error("boom"), { status: fail.status ?? 503 });
    }
    const all = data[collection] ?? [];
    const start = after ? all.findIndex((d) => (d._id as { $oid: string }).$oid === after) + 1 : 0;
    const documents = all.slice(start, start + 2);
    const next = start + 2 < all.length ? ((documents.at(-1)!._id as { $oid: string }).$oid ?? null) : null;
    return { documents, next };
  };
  return { fetchPage, calls };
}

describe("collectBackup", () => {
  it("reads every page of every collection, in order, and reports progress", async () => {
    const data = { User: ["1", "2", "3", "4", "5"].map(doc), Club: [doc("9")] };
    const { fetchPage, calls } = pages(data);
    const progress: number[] = [];
    const result = await collectBackup({
      collections: [
        { name: "User", count: 5 },
        { name: "Club", count: 1 },
      ],
      fetchPage,
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p.done),
    });
    expect(result.map((c) => [c.name, c.documents.length])).toEqual([
      ["User", 5],
      ["Club", 1],
    ]);
    expect(calls).toEqual(["User:-", "User:2", "User:4", "Club:-"]);
    expect(progress).toEqual([2, 4, 5, 6]);
  });

  it("retries a page that failed for a passing reason, and gives up on one that won't change", async () => {
    const data = { User: [doc("1")] };
    const flaky = pages(data, { times: 1 });
    const ok = await collectBackup({ collections: [{ name: "User", count: 1 }], fetchPage: flaky.fetchPage, signal: new AbortController().signal });
    expect(ok[0]?.documents).toHaveLength(1);
    const forbidden = pages(data, { times: 5, status: 403 });
    await expect(collectBackup({ collections: [{ name: "User", count: 1 }], fetchPage: forbidden.fetchPage, signal: new AbortController().signal })).rejects.toMatchObject({ status: 403 });
    expect(forbidden.calls).toHaveLength(1);
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(collectBackup({ collections: [{ name: "User", count: 1 }], fetchPage: pages({}).fetchPage, signal: controller.signal })).rejects.toBeInstanceOf(ExportAborted);
  });
});

describe("the backup zip", () => {
  it("has a manifest, restore notes and one JSON Lines file per collection", () => {
    const zip = zipBackup(
      [
        { name: "User", documents: [doc("1"), { ...doc("2"), at: { $date: "2026-12-15T10:00:00Z" } }] },
        { name: "Club", documents: [] },
      ],
      { createdAt: new Date("2026-12-15T10:30:00Z"), release: "abc1234", environment: "production" },
    );
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(["Club.jsonl", "README.txt", "User.jsonl", "manifest.json"]);
    expect(JSON.parse(strFromU8(files["manifest.json"]!))).toEqual({
      format: "badminton-buddy-backup",
      version: 1,
      createdAt: "2026-12-15T10:30:00.000Z",
      release: "abc1234",
      environment: "production",
      collections: [
        { name: "User", count: 2 },
        { name: "Club", count: 0 },
      ],
    });
    const lines = strFromU8(files["User.jsonl"]!).trimEnd().split("\n");
    expect(lines.map((l) => JSON.parse(l)._id.$oid)).toEqual(["1", "2"]);
    expect(strFromU8(files["Club.jsonl"]!)).toBe("");
    expect(strFromU8(files["README.txt"]!)).toContain("bun run db:restore");
  });

  it("is named after the moment it was made", () => {
    expect(backupFileName(new Date(2026, 11, 5, 9, 7))).toBe("badminton-buddy-backup-2026-12-05-0907.zip");
  });
});
