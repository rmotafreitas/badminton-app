/**
 * One-off after deploying set-password links: accounts whose password was set before `passwordSetAt` existed get it
 * (their last update), so the Data view "No password" lists only people who really can't sign in yet. Idempotent.
 *
 *   bun run db:backfill-passwords [--dry-run]
 */
import { loadConfig } from "@bb/config";
import { createDatabase } from "@bb/infrastructure";

const dryRun = process.argv.includes("--dry-run");
const db = createDatabase(loadConfig().databaseUrl);

const rows = await db.user.findMany({
  where: { passwordHash: { not: null }, OR: [{ passwordSetAt: null }, { passwordSetAt: { isSet: false } }] },
  select: { id: true, updatedAt: true },
});
if (!dryRun) {
  for (const row of rows) await db.user.update({ where: { id: row.id }, data: { passwordSetAt: row.updatedAt } });
}
// biome-ignore lint/suspicious/noConsole: script output
console.log(`${dryRun ? "Would backfill" : "Backfilled"} passwordSetAt on ${rows.length} account(s).`);
await db.$disconnect();
