/**
 * Seeds the scratch database the production-bundle smoke test runs against: a club and two players with a password,
 * one with a photo. The database is always `bb_smoke` (dropped first) on a LOCAL MongoDB: never the one in
 * DATABASE_URL.
 *
 *   bun scripts/smoke-seed.ts        # prints the connection string for scripts/smoke-bundle.mjs
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import sharp from "sharp";

export const SMOKE = {
  password: "smoke-password",
  ana: { email: "ana@smoke.test", phone: "+351911000101", name: "Ana Smoke" },
  bea: { email: "bea@smoke.test", phone: "+351911000102", name: "Bea Smoke" },
  photoVersion: "smoke0001",
} as const;

export function smokeDatabaseUrl(): string {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "mongodb://localhost:27017/?replicaSet=rs0&directConnection=true");
  if (!["localhost", "127.0.0.1", "mongo"].includes(url.hostname)) throw new Error("The smoke test only runs against a local MongoDB.");
  url.pathname = "/bb_smoke";
  return url.toString();
}

if (import.meta.main) {
  const databaseUrl = smokeDatabaseUrl();
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  await db.$runCommandRaw({ dropDatabase: 1 });
  execFileSync("bunx", ["prisma", "db", "push", "--skip-generate", "--schema", path.resolve(import.meta.dir, "../packages/infrastructure/prisma/schema.prisma")], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "ignore",
  });
  const passwordHash = await bcrypt.hash(SMOKE.password, 4);
  const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#16a34a" } }).webp().toBuffer();
  const club = await db.club.create({ data: { name: "Smoke Club" } });
  const person = (p: { email: string; phone: string; name: string }, withPhoto: boolean) =>
    db.user.create({
      data: {
        email: p.email,
        phone: p.phone,
        passwordHash,
        passwordSetAt: new Date(),
        roles: ["PLAYER"],
        clubId: club.id,
        authMethods: { create: { provider: "password", providerId: p.email } },
        profile: {
          create: { name: p.name, ...(withPhoto && { photo: `data:image/webp;base64,${photo.toString("base64")}`, photoVersion: SMOKE.photoVersion }) },
        },
      },
    });
  const ana = await person(SMOKE.ana, true);
  const bea = await person(SMOKE.bea, false);
  await db.$disconnect();
  // The Node half reads this: one line of JSON on stdout.
  console.log(JSON.stringify({ databaseUrl, clubId: club.id, anaId: ana.id, beaId: bea.id, ...SMOKE }));
}
