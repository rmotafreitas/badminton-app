/**
 * Puts a backup zip (Sistema → Download backup) back into the database in DATABASE_URL.
 *
 *   bun run db:push                                  # first: collections and indexes on the target
 *   bun run db:restore backup.zip --dry-run          # what would happen
 *   bun run db:restore backup.zip                    # into an empty database
 *   bun run db:restore backup.zip --drop             # replaces what the backed-up collections hold
 *
 * Without --drop it refuses to write into a collection that already has documents. Sessions, sign-in codes and
 * set-password links are never in a backup: everyone signs in again after a restore.
 */
import { readFileSync } from "node:fs";
import { BACKUP_COLLECTIONS, type BackupDocument } from "@bb/application";
import { loadConfig } from "@bb/config";
import { createDatabase, MongoBackupTarget } from "@bb/infrastructure";
import { strFromU8, unzipSync } from "fflate";

// biome-ignore lint/suspicious/noConsole: script output
const say = (line: string) => console.log(line);
const fail = (line: string): never => {
  // biome-ignore lint/suspicious/noConsole: script output
  console.error(line);
  process.exit(1);
};

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--")) ?? fail("Usage: bun run db:restore <backup.zip> [--dry-run] [--drop]");
const dryRun = args.includes("--dry-run");
const drop = args.includes("--drop");

const files = unzipSync(readFileSync(file));
const manifestFile = files["manifest.json"] ?? fail("Not a backup: manifest.json is missing.");
const manifest = JSON.parse(strFromU8(manifestFile)) as {
  format?: string;
  version?: number;
  createdAt?: string;
  collections?: { name: string; count: number }[];
};
if (manifest.format !== "badminton-buddy-backup" || manifest.version !== 1) fail("Not a backup this version can restore.");

const config = loadConfig();
const target = new URL(config.databaseUrl);
say(`Backup from ${manifest.createdAt} → ${target.hostname}${target.pathname}${dryRun ? " (dry run)" : ""}`);

const known = new Set<string>(BACKUP_COLLECTIONS);
const plan = (manifest.collections ?? []).map(({ name, count }) => {
  if (!known.has(name)) fail(`Unknown collection in the backup: ${name}.`);
  const text = strFromU8(files[`${name}.jsonl`] ?? fail(`${name}.jsonl is missing.`));
  const documents = text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as BackupDocument);
  if (documents.length !== count) fail(`${name}: the manifest says ${count} documents, the file has ${documents.length}.`);
  return { name, documents };
});

const db = createDatabase(config.databaseUrl);
const restore = new MongoBackupTarget(db);
const existing = await Promise.all(plan.map(async (c) => ({ ...c, existing: await restore.count(c.name) })));
const occupied = existing.filter((c) => c.existing > 0);
if (occupied.length > 0 && !drop) {
  fail(`The target isn't empty (${occupied.map((c) => `${c.name}: ${c.existing}`).join(", ")}). Use --drop to replace it.`);
}
for (const c of existing) {
  if (dryRun) {
    say(`  ${c.name}: would ${c.existing ? `delete ${c.existing} and ` : ""}insert ${c.documents.length}`);
    continue;
  }
  const removed = c.existing ? await restore.clear(c.name) : 0;
  const inserted = await restore.insert(c.name, c.documents);
  say(`  ${c.name}: ${removed ? `deleted ${removed}, ` : ""}inserted ${inserted}`);
}
say(dryRun ? "Nothing was written." : "Restored. Everyone signs in again.");
await db.$disconnect();
