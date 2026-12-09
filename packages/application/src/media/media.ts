import { type Actor, BusinessRuleViolation, Conflict, canChangeProfileImages, canManageClub, canViewClub, Forbidden, isObjectId, NotFound } from "@bb/domain";
import { enforceRateLimit, type ImageProcessor, type ObjectStorage, type RateLimiter } from "@/shared";
import { type ImageBackendKind, type ImageFieldKey, type ImageFieldTable, type ImageOwner, type ImageTarget, fieldKey, parseFieldKey } from "./fields";
import type { ImageSlotRepository, OrphanedObjectRepository, StoredImage } from "./ports";
import { backendOf, type DecodedImage, ImageStore } from "./store";

/** Uploads per person per hour, across every image field (re-encoding is the most expensive thing the API does). */
export const IMAGE_UPLOAD_LIMIT = { windowSeconds: 3600, max: 20 } as const;

export interface MediaDeps {
  readonly slots: ImageSlotRepository;
  readonly store: ImageStore;
  readonly images: ImageProcessor;
  readonly limiter: RateLimiter;
  readonly fields: ImageFieldTable;
}

/**
 * Profile images: the person, their club's admins, system admins. Club images: the club's admins, system admins.
 * Someone outside the owner's club learns nothing about whether it exists.
 */
async function authorize(slots: ImageSlotRepository, actor: Actor, target: ImageTarget): Promise<void> {
  if (!isObjectId(target.id)) throw new NotFound();
  const clubId = await slots.clubOf(target.owner, target.id);
  if (target.owner === "profile") {
    if (clubId === undefined) throw new NotFound();
    if (!canChangeProfileImages(actor, { userId: target.id, clubId })) throw clubId !== null && canViewClub(actor, clubId) ? new Forbidden() : new NotFound();
    return;
  }
  if (clubId === undefined || !canManageClub(actor, target.id)) {
    throw clubId !== undefined && canViewClub(actor, target.id) ? new Forbidden() : new NotFound("Club not found.", "club_not_found");
  }
}

async function currentImage(slots: ImageSlotRepository, target: ImageTarget): Promise<StoredImage | null> {
  const current = await slots.get(target.owner, target.id, target.field as never);
  if (current === undefined) throw new NotFound();
  return current;
}

/**
 * Points the slot at `next` and drops what it held. The order never leaves a broken image: the new bytes are stored
 * first, then the slot changes (compare-and-set, retried if another upload won), then the old bytes go. Anything that
 * can't be deleted is recorded for the daily sweep.
 */
async function swap(deps: Pick<MediaDeps, "slots" | "store">, target: ImageTarget, current: StoredImage | null, next: StoredImage | null) {
  let expected = current;
  for (let attempt = 0; attempt < 5; attempt++) {
    let written: boolean;
    try {
      written = await deps.slots.replace(target.owner, target.id, target.field as never, expected, next);
    } catch (error) {
      if (next) await deps.store.discard(next.value, "write_failed");
      throw error;
    }
    if (written) {
      if (expected) await deps.store.discard(expected.value, "replaced");
      return;
    }
    const latest = await deps.slots.get(target.owner, target.id, target.field as never);
    if (latest === undefined) {
      if (next) await deps.store.discard(next.value, "owner_deleted");
      throw new NotFound();
    }
    expected = latest;
  }
  if (next) await deps.store.discard(next.value, "write_conflict");
  throw new Conflict("The image changed while uploading. Try again.", "image_changed");
}

/** `PUT .../images/:field`: re-encodes the upload and stores it where its field says (MongoDB or the bucket). */
export class SetImage {
  constructor(private readonly deps: MediaDeps) {}

  async execute({ actor, target, bytes }: { actor: Actor; target: ImageTarget; bytes: Uint8Array }): Promise<void> {
    await authorize(this.deps.slots, actor, target);
    const def = this.deps.fields[fieldKey(target)];
    const current = await currentImage(this.deps.slots, target);
    await enforceRateLimit(this.deps.limiter, `image-upload:${actor.userId}`, IMAGE_UPLOAD_LIMIT.windowSeconds, IMAGE_UPLOAD_LIMIT.max);
    if (bytes.length === 0) throw new BusinessRuleViolation("That file is empty.", "invalid_image");
    if (bytes.length > def.maxBytes) {
      throw new BusinessRuleViolation(`Images can be at most ${Math.floor(def.maxBytes / 1024 / 1024)} MB.`, "file_too_large");
    }
    const webp = await this.deps.images.toWebp(bytes, def.preset);
    const next = await this.deps.store.save(def.backend, target.owner, target.field, webp);
    await swap(this.deps, target, current, next);
  }
}

/** `DELETE .../images/:field`. Removing what isn't there is fine. */
export class RemoveImage {
  constructor(private readonly deps: Pick<MediaDeps, "slots" | "store">) {}

  async execute({ actor, target }: { actor: Actor; target: ImageTarget }): Promise<void> {
    await authorize(this.deps.slots, actor, target);
    const current = await currentImage(this.deps.slots, target);
    if (current) await swap(this.deps, target, current, null);
  }
}

/** Profile photos/banners and club pictures/banners, for any signed-in user (they appear in rosters and games). */
/** Avatars are drawn at 28–40 px: a list of thirty faces is 100 kB at this size instead of 1 MB at 512 px. */
export const THUMBNAIL = { maxWidth: 128, maxHeight: 128, quality: 72 } as const;

export class GetImage {
  constructor(private readonly deps: Pick<MediaDeps, "slots" | "store" | "images">) {}

  async execute({ id, thumbnail = false, ...slot }: { owner: ImageOwner; id: string; field: string; thumbnail?: boolean }): Promise<DecodedImage> {
    const key = parseFieldKey(`${slot.owner}.${slot.field}`);
    if (!key || !isObjectId(id)) throw new NotFound();
    const stored = await this.deps.slots.get(key.owner, id, key.field as never);
    const image = stored ? await this.deps.store.load(stored.value) : null;
    if (!image) throw new NotFound();
    if (!thumbnail) return image;
    try {
      return { bytes: await this.deps.images.toWebp(image.bytes, THUMBNAIL), contentType: "image/webp" };
    } catch {
      // An old image the encoder can't read is still a picture the browser may draw: send it whole.
      return image;
    }
  }
}

/** Deletes an owner's stored objects once the owner itself is gone (account or club deletion). */
export class ImageCleanup {
  constructor(private readonly deps: Pick<MediaDeps, "slots" | "store">) {}

  /** Read before deleting the owner; call `discard` after. */
  collect(owner: ImageOwner, id: string): Promise<string[]> {
    return this.deps.slots.values(owner, id);
  }

  async discard(values: readonly string[], reason: string): Promise<void> {
    await Promise.all(values.map((value) => this.deps.store.discard(value, reason)));
  }
}

/** Daily cron: retries deleting objects that failed to delete before. */
export class SweepOrphanedObjects {
  constructor(private readonly deps: { orphans: OrphanedObjectRepository; storage: ObjectStorage }) {}

  async execute(limit = 500): Promise<{ deleted: number; failed: number }> {
    if (!this.deps.storage.configured) return { deleted: 0, failed: 0 };
    let deleted = 0;
    let failed = 0;
    for (const key of await this.deps.orphans.oldest(limit)) {
      try {
        await this.deps.storage.delete(key);
        await this.deps.orphans.remove(key);
        deleted++;
      } catch {
        failed++; // stays recorded for tomorrow
      }
    }
    return { deleted, failed };
  }
}

export interface MoveReport {
  readonly field: ImageFieldKey;
  readonly to: ImageBackendKind;
  readonly dryRun: boolean;
  readonly examined: number;
  readonly moved: number;
  readonly alreadyThere: number;
  /** Changed by someone while it was being moved: left as it is (run again to move it). */
  readonly changed: number;
  readonly unreadable: number;
}

/**
 * Moves one field's existing images to another backend (after changing the field's backend in the table and
 * deploying). Idempotent and resumable: images already in the target backend are skipped. The new copy is written
 * before the slot changes and the old one is deleted only after.
 */
export class MoveImages {
  constructor(private readonly deps: Pick<MediaDeps, "slots" | "store" | "images" | "fields"> & { storage: ObjectStorage }) {}

  async execute({ field, to, dryRun, onImage }: { field: string; to: ImageBackendKind; dryRun: boolean; onImage?: (id: string, outcome: string) => void }): Promise<MoveReport> {
    const key = parseFieldKey(field);
    if (!key) throw new BusinessRuleViolation(`Unknown image field "${field}".`, "unknown_field");
    if (to === "object" && !this.deps.storage.configured) throw new BusinessRuleViolation("Object storage (S3_*) is not configured.", "storage_unavailable");
    const def = this.deps.fields[fieldKey(key)];
    const report = { field: fieldKey(key), to, dryRun, examined: 0, moved: 0, alreadyThere: 0, changed: 0, unreadable: 0 };
    const note = (id: string, outcome: keyof typeof report) => {
      (report[outcome] as number)++;
      onImage?.(id, outcome);
    };
    let afterId: string | null = null;
    for (;;) {
      const page: { id: string; image: StoredImage }[] = await this.deps.slots.page(key.owner, key.field as never, afterId, 50);
      if (page.length === 0) break;
      for (const { id, image } of page) {
        report.examined++;
        if (backendOf(image.value) === to) {
          note(id, "alreadyThere");
          continue;
        }
        if (dryRun) {
          note(id, "moved");
          continue;
        }
        const loaded = await this.deps.store.load(image.value);
        if (!loaded) {
          note(id, "unreadable");
          continue;
        }
        // Legacy inline images may not be WebP yet: re-encode those, copy the rest byte for byte.
        const webp = loaded.contentType === "image/webp" ? loaded.bytes : await this.deps.images.toWebp(loaded.bytes, def.preset);
        const next = await this.deps.store.save(to, key.owner, key.field, webp);
        const target = { owner: key.owner, id, field: key.field } as ImageTarget;
        const written = await this.deps.slots.replace(target.owner, id, target.field as never, image, next).catch(async (error) => {
          await this.deps.store.discard(next.value, "write_failed");
          throw error;
        });
        if (!written) {
          await this.deps.store.discard(next.value, "write_conflict");
          note(id, "changed");
          continue;
        }
        await this.deps.store.discard(image.value, "moved");
        note(id, "moved");
      }
      afterId = page[page.length - 1]!.id;
    }
    return report;
  }
}
