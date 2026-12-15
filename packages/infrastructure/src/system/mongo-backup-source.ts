import type { BackupDocument, BackupPage, BackupSource } from "@bb/application";
import type { PrismaClient } from "@prisma/client";

/** Documents read per round trip; a page stops early once its byte budget is used. */
const BATCH = 100;

type Cursor = { cursor: { firstBatch: BackupDocument[] } };

const idOf = (doc: BackupDocument | undefined): string => {
  const id = (doc?._id as { $oid?: unknown } | undefined)?.$oid;
  if (typeof id !== "string") throw new Error("Backup: a document without an ObjectId _id.");
  return id;
};

/**
 * Reads collections with raw `find` commands, which answer in Extended JSON: ids stay ObjectIds and dates stay dates,
 * and a restore can insert the documents back as they were.
 */
export class MongoBackupSource implements BackupSource {
  constructor(private readonly db: PrismaClient) {}

  async collections(): Promise<{ name: string; count: number }[]> {
    const listed = (await this.db.$runCommandRaw({ listCollections: 1, nameOnly: true })) as unknown as {
      cursor: { firstBatch: { name: string; type?: string }[] };
    };
    const names = listed.cursor.firstBatch.filter((c) => c.type !== "view" && !c.name.startsWith("system.")).map((c) => c.name);
    return Promise.all(
      names.map(async (name) => {
        const counted = (await this.db.$runCommandRaw({ count: name })) as unknown as { n: number };
        return { name, count: Number(counted.n) };
      }),
    );
  }

  async page(collection: string, after: string | null, maxBytes: number): Promise<BackupPage> {
    const documents: BackupDocument[] = [];
    let bytes = 0;
    let cursor = after;
    for (;;) {
      const found = (await this.db.$runCommandRaw({
        find: collection,
        filter: cursor ? { _id: { $gt: { $oid: cursor } } } : {},
        sort: { _id: 1 },
        limit: BATCH,
        batchSize: BATCH,
        singleBatch: true,
      })) as unknown as Cursor;
      const batch = found.cursor.firstBatch;
      if (batch.length === 0) return { documents, next: null };
      for (const doc of batch) {
        const size = JSON.stringify(doc).length;
        if (documents.length > 0 && bytes + size > maxBytes) return { documents, next: idOf(documents.at(-1)) };
        documents.push(doc);
        bytes += size;
      }
      cursor = idOf(batch.at(-1));
    }
  }
}

/** Writes backed-up documents back (scripts/restore.ts). Extended JSON in, so ids and dates keep their types. */
export class MongoBackupTarget {
  constructor(private readonly db: PrismaClient) {}

  async count(collection: string): Promise<number> {
    const counted = (await this.db.$runCommandRaw({ count: collection })) as unknown as { n: number };
    return Number(counted.n);
  }

  async clear(collection: string): Promise<number> {
    const deleted = (await this.db.$runCommandRaw({ delete: collection, deletes: [{ q: {}, limit: 0 }] })) as unknown as { n: number };
    return Number(deleted.n);
  }

  /** Inserts in chunks well under MongoDB's 16 MB command limit. Returns how many were inserted. */
  async insert(collection: string, documents: readonly BackupDocument[], maxBytes = 8_000_000): Promise<number> {
    let inserted = 0;
    let chunk: BackupDocument[] = [];
    let bytes = 0;
    const flush = async () => {
      if (chunk.length === 0) return;
      const result = (await this.db.$runCommandRaw({ insert: collection, documents: chunk as never, ordered: true })) as unknown as {
        n: number;
        writeErrors?: { errmsg: string }[];
      };
      if (result.writeErrors?.length) throw new Error(`Restore of ${collection} failed: ${result.writeErrors[0]?.errmsg}`);
      inserted += Number(result.n);
      chunk = [];
      bytes = 0;
    };
    for (const doc of documents) {
      const size = JSON.stringify(doc).length;
      if (chunk.length > 0 && bytes + size > maxBytes) await flush();
      chunk.push(doc);
      bytes += size;
    }
    await flush();
    return inserted;
  }
}
