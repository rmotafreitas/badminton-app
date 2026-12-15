import { ExportAborted, withRetries } from "@/shared/lib/export/collect";

export type BackupDocument = Record<string, unknown>;
export type FetchBackupPage = (collection: string, after: string | null, signal: AbortSignal) => Promise<{ documents: BackupDocument[]; next: string | null }>;

export interface BackupCollection {
  readonly name: string;
  readonly documents: BackupDocument[];
}

/**
 * Every document of each collection, one collection after the other and each page after the last (a page says where the
 * next starts). Pages are retried; one that keeps failing rejects the whole run, so a backup is never missing a piece.
 * `expected` is the overview's count, for progress only: documents added meanwhile are still included.
 */
export async function collectBackup({
  collections,
  fetchPage,
  signal,
  onProgress,
  retries = 2,
}: {
  collections: readonly { name: string; count: number }[];
  fetchPage: FetchBackupPage;
  signal: AbortSignal;
  onProgress?: (progress: { done: number; total: number }) => void;
  retries?: number;
}): Promise<BackupCollection[]> {
  const total = collections.reduce((n, c) => n + c.count, 0);
  let done = 0;
  const result: BackupCollection[] = [];
  for (const { name } of collections) {
    const documents: BackupDocument[] = [];
    let after: string | null = null;
    do {
      if (signal.aborted) throw new ExportAborted();
      const cursor: string | null = after;
      const page: { documents: BackupDocument[]; next: string | null } = await withRetries(() => fetchPage(name, cursor, signal), signal, retries);
      documents.push(...page.documents);
      done += page.documents.length;
      onProgress?.({ done: Math.min(done, total), total: Math.max(total, done) });
      after = page.next;
    } while (after);
    result.push({ name, documents });
  }
  return result;
}

/** `badminton-buddy-backup-2026-12-15-1430.zip`, in the device's time. */
export function backupFileName(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `badminton-buddy-backup-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}.zip`;
}
