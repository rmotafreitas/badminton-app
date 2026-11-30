import type { ImageFieldsOf, ImageOwner } from "./fields";

/** What an image slot holds: a `data:` URL (inline) or an `images/…` key (object), and the version in its URL. */
export interface StoredImage {
  readonly value: string;
  /** Random per write: part of the image URL, so browsers cache each version forever. */
  readonly version: string | null;
}

/** The image columns of profiles and clubs, independent of where the bytes live. */
export interface ImageSlotRepository {
  /** `undefined`: the owner doesn't exist. `null`: no image. */
  get<O extends ImageOwner>(owner: O, id: string, field: ImageFieldsOf[O]): Promise<StoredImage | null | undefined>;
  /**
   * Compare-and-set: writes `next` only while the slot still holds `expected` (same version, or still empty).
   * False when someone else changed it first, so two uploads at once never both delete the same old image.
   */
  replace<O extends ImageOwner>(owner: O, id: string, field: ImageFieldsOf[O], expected: StoredImage | null, next: StoredImage | null): Promise<boolean>;
  /** The filled slots of one field, by id, `limit` at a time after `afterId` (moving a field between backends). */
  page<O extends ImageOwner>(owner: O, field: ImageFieldsOf[O], afterId: string | null, limit: number): Promise<{ id: string; image: StoredImage }[]>;
  /** The owner's club (a club is its own), for who may change its images. `undefined`: the owner doesn't exist. */
  clubOf(owner: ImageOwner, id: string): Promise<string | null | undefined>;
  /** Every image value an owner holds (to clean up storage when it is deleted). */
  values(owner: ImageOwner, id: string): Promise<string[]>;
}

/** Objects that couldn't be deleted (or were written but never recorded): the daily sweep retries them. */
export interface OrphanedObjectRepository {
  record(key: string, reason: string): Promise<void>;
  oldest(limit: number): Promise<string[]>;
  remove(key: string): Promise<void>;
}
