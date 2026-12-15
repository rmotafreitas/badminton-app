/** The backup file: one JSON Lines file per collection, a manifest and restore notes. Lazy-loaded (fflate). */
import { strToU8, zipSync } from "fflate";
import type { BackupCollection } from "./backup";

export const BACKUP_FORMAT = "badminton-buddy-backup";

const readme = (createdAt: string) => `Badminton Buddy backup, made ${createdAt}

One file per collection (<Collection>.jsonl): one document per line, as MongoDB Extended JSON.
manifest.json lists the collections and how many documents each has.

It holds personal data and password hashes: keep it somewhere private.

Restore, from the app's repository:
  1. Point DATABASE_URL in .env at the database to restore into.
  2. bun run db:push
  3. bun run db:restore <this zip> --dry-run
  4. bun run db:restore <this zip>            (add --drop to replace data already there)

Or with MongoDB's own tools, for each file:
  mongoimport --uri "<database url>" --collection <Collection> --file <Collection>.jsonl

Not included: sessions, sign-in codes, set-password links and rate limits (everyone signs in again after a
restore), and files kept in object storage (videos, signed forms, images stored in the bucket).
`;

export function zipBackup(collections: readonly BackupCollection[], meta: { createdAt: Date; release: string | null; environment: string }): Uint8Array {
  const createdAt = meta.createdAt.toISOString();
  const manifest = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt,
    release: meta.release,
    environment: meta.environment,
    collections: collections.map((c) => ({ name: c.name, count: c.documents.length })),
  };
  const files: Record<string, Uint8Array> = {
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    "README.txt": strToU8(readme(createdAt)),
  };
  for (const c of collections) {
    files[`${c.name}.jsonl`] = strToU8(c.documents.map((d) => JSON.stringify(d)).join("\n") + (c.documents.length ? "\n" : ""));
  }
  return zipSync(files, { level: 6 });
}
