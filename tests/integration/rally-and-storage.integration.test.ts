import { beforeAll, describe, expect, it } from "bun:test";
import { PrismaRallySessionRepository, PrismaUserRepository, S3ObjectStorage, sharpImageProcessor } from "@bb/infrastructure";
import { BusinessRuleViolation } from "@bb/domain";
import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { useIsolatedDatabase } from "./support";

const isolated = useIsolatedDatabase();
let db: PrismaClient;
beforeAll(() => {
  db = isolated.db;
});

describe("PrismaRallySessionRepository", () => {
  const recordedAt = new Date("2026-11-01T10:00:00Z");

  it("enforces one session per (owner, clientId)", async () => {
    const repo = new PrismaRallySessionRepository(db);
    const owner = await new PrismaUserRepository(db).create({ name: "O", provider: "password", providerId: "o" });
    const input = { ownerId: owner.id, clientId: "client-unique", title: null, recordedAt, durationS: 10, gameId: null, trainingDate: null };
    await repo.create(input);
    await expect(repo.create(input)).rejects.toThrow();
    expect((await repo.findByClientId(owner.id, "client-unique"))?.status).toBe("pending");
  });

  it("the analysis lock is a compare-and-set: one device wins, the lease expires, the holder renews", async () => {
    const repo = new PrismaRallySessionRepository(db);
    const owner = await new PrismaUserRepository(db).create({ name: "L", provider: "password", providerId: "l" });
    const s = await repo.create({ ownerId: owner.id, clientId: "client-lock", title: null, recordedAt, durationS: 10, gameId: null, trainingDate: null });
    const now = new Date();
    const until = new Date(now.getTime() + 600_000);
    const results = await Promise.all(["device-a", "device-b", "device-c"].map((d) => repo.acquireLock(s.id, d, until, now)));
    const winners = results.filter(Boolean);
    expect(winners).toHaveLength(1);
    const holder = winners[0]!.analysisLock!.deviceId;
    expect(await repo.acquireLock(s.id, holder, until, now)).not.toBeNull();
    const later = new Date(until.getTime() + 1000);
    expect((await repo.acquireLock(s.id, "device-z", new Date(later.getTime() + 600_000), later))?.analysisLock?.deviceId).toBe("device-z");
    await repo.update(s.id, { analysisLock: null });
    expect((await repo.findById(s.id))?.analysisLock).toBeNull();
    expect(await repo.acquireLock(s.id, "device-y", until, now)).not.toBeNull();
  });

  it("participants drive who sees a session; expired unpinned videos are found", async () => {
    const repo = new PrismaRallySessionRepository(db);
    const users = new PrismaUserRepository(db);
    const owner = await users.create({ name: "P1", provider: "password", providerId: "p1" });
    const mate = await users.create({ name: "P2", provider: "password", providerId: "p2" });
    const s = await repo.create({ ownerId: owner.id, clientId: "client-part", title: null, recordedAt, durationS: 10, gameId: null, trainingDate: null });
    await repo.update(s.id, {
      participants: [{ playerId: "P2", userId: mate.id }],
      summary: { stats: { shots: 3 } },
      videoKey: `sessions/${s.id}/review.mp4`,
      videoExpiresAt: new Date(Date.now() - 1000),
    });
    expect((await repo.findForUser(mate.id)).map((x) => x.id)).toContain(s.id);
    expect((await repo.findWithParticipant(mate.id))[0]?.summary).toEqual({ stats: { shots: 3 } });
    expect((await repo.findExpiredVideos(new Date())).map((x) => x.id)).toContain(s.id);
    await repo.update(s.id, { pinned: true });
    expect((await repo.findExpiredVideos(new Date())).map((x) => x.id)).not.toContain(s.id);
  });
});

const s3 =
  process.env.S3_ENDPOINT && process.env.S3_BUCKET
    ? new S3ObjectStorage({
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION ?? "us-east-1",
        bucket: process.env.S3_BUCKET,
        accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
      })
    : null;

describe.skipIf(!s3)("S3ObjectStorage (SeaweedFS)", () => {
  it("presigned PUT → presigned GET → delete, as the browser uses them", async () => {
    const key = `it/${crypto.randomUUID()}/review.mp4`;
    const body = new Uint8Array([0, 1, 2, 3, 250]);
    const put = await fetch(await s3!.presignPut(key, "video/mp4", 300), { method: "PUT", body, headers: { "content-type": "video/mp4" } });
    expect(put.ok).toBe(true);
    const get = await fetch(await s3!.presignGet(key, 300));
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(body);
    await s3!.delete(key);
    expect((await fetch(await s3!.presignGet(key, 300))).status).toBe(404);
    await s3!.delete(key); // deleting twice is fine
  });

  it("server-side put → get → delete (processed images)", async () => {
    const key = `images/profiles/photo/${crypto.randomUUID()}.webp`;
    const body = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
    await s3!.put(key, body, "image/webp");
    expect(await s3!.get(key)).toEqual(body);
    await s3!.delete(key);
    expect(await s3!.get(key)).toBeNull();
  });
});

describe("sharpImageProcessor", () => {
  const preset = { maxWidth: 512, maxHeight: 512, quality: 70 };
  const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: BusinessRuleViolation) => e.code);
  const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#15803d" } });

  it("re-encodes to WebP within bounds", async () => {
    const png = await solid(2000, 1000).png().toBuffer();
    const meta = await sharp(await sharpImageProcessor.toWebp(png, preset)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 512, 256]);
  });

  it("accepts JPEG, PNG, WebP, AVIF and GIF (first frame) by their bytes", async () => {
    for (const encoded of [solid(64, 32).jpeg(), solid(64, 32).png(), solid(64, 32).webp(), solid(64, 32).avif(), solid(64, 32).gif()]) {
      const meta = await sharp(await sharpImageProcessor.toWebp(await encoded.toBuffer(), preset)).metadata();
      expect([meta.format, meta.width, meta.pages ?? 1]).toEqual(["webp", 64, 1]);
    }
  });

  it("refuses other formats, unreadable bytes and decompression bombs", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    expect(await code(sharpImageProcessor.toWebp(svg, preset))).toBe("image_unsupported");
    expect(await code(sharpImageProcessor.toWebp(await solid(16, 16).tiff().toBuffer(), preset))).toBe("image_unsupported");
    expect(await code(sharpImageProcessor.toWebp(new TextEncoder().encode("<script>"), preset))).toBe("invalid_image");
    // 8000 × 6000 = 48 MP of one colour compresses to a few KB: refused from the header, before decoding.
    const bomb = await solid(8000, 6000).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(4 * 1024 * 1024);
    expect(await code(sharpImageProcessor.toWebp(bomb, preset))).toBe("image_too_large");
  });

  it("strips metadata (EXIF, GPS) and turns the image upright", async () => {
    const tagged = await solid(40, 20).withExif({ IFD0: { Copyright: "secret-gps" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const out = await sharpImageProcessor.toWebp(tagged, preset);
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.exif]).toEqual([20, 40, undefined]);
  });
});
