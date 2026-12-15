/** One stored document as MongoDB Extended JSON (`{"$oid": …}`, `{"$date": …}`), so a restore puts back the same types. */
export type BackupDocument = Record<string, unknown>;

export interface BackupPage {
  readonly documents: readonly BackupDocument[];
  /** The id to continue after; null on the last page. */
  readonly next: string | null;
}

/** Reads the database as it is stored, collection by collection, for backups. */
export interface BackupSource {
  /** Every collection the database holds, with how many documents each has. */
  collections(): Promise<{ name: string; count: number }[]>;
  /**
   * Documents of `collection` in id order, after `after` (null: from the start), stopping once the page holds about
   * `maxBytes` of JSON. A page always holds at least one document while any are left.
   */
  page(collection: string, after: string | null, maxBytes: number): Promise<BackupPage>;
}
