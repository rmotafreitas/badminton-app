/**
 * Where each image field is stored, how it is resized, and how big an upload may be. Changing a field's `backend` is a
 * deploy: edit this table, deploy, then move the existing images with `bun run images:move` (see CHEATSHEET.md).
 *
 * - `inline`: the WebP as a `data:` URL in the owner's MongoDB document. No bucket needed; fine for small images.
 * - `object`: the WebP in the S3/R2 bucket under `images/…`, the document keeps only its key.
 */
export type ImageBackendKind = "inline" | "object";
export type ImageOwner = "profile" | "club";

export interface ImageFieldsOf {
  readonly profile: "photo" | "banner";
  readonly club: "picture" | "banner";
}

/** One image slot: whose it is, and which of their image fields. */
export type ImageTarget = { [O in ImageOwner]: { readonly owner: O; readonly id: string; readonly field: ImageFieldsOf[O] } }[ImageOwner];

export type ImageFieldKey = { [O in ImageOwner]: `${O}.${ImageFieldsOf[O]}` }[ImageOwner];

export interface ImagePreset {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly quality: number;
}

export interface ImageFieldDef {
  readonly backend: ImageBackendKind;
  readonly preset: ImagePreset;
  /** Largest upload accepted, before re-encoding. Vercel refuses request bodies over 4.5 MB anyway. */
  readonly maxBytes: number;
}

export type ImageFieldTable = Readonly<Record<ImageFieldKey, ImageFieldDef>>;

/** Profile photos and club logos are small squares; covers are wide 3:1 banners. */
export const SQUARE: ImagePreset = { maxWidth: 512, maxHeight: 512, quality: 70 };
export const BANNER: ImagePreset = { maxWidth: 1600, maxHeight: 534, quality: 60 };
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export const IMAGE_FIELDS: ImageFieldTable = {
  "profile.photo": { backend: "inline", preset: SQUARE, maxBytes: MAX_IMAGE_BYTES },
  "profile.banner": { backend: "inline", preset: BANNER, maxBytes: MAX_IMAGE_BYTES },
  "club.picture": { backend: "inline", preset: SQUARE, maxBytes: MAX_IMAGE_BYTES },
  "club.banner": { backend: "inline", preset: BANNER, maxBytes: MAX_IMAGE_BYTES },
};

export const IMAGE_FIELD_KEYS = Object.keys(IMAGE_FIELDS) as ImageFieldKey[];

export const fieldKey = (target: Pick<ImageTarget, "owner" | "field">) => `${target.owner}.${target.field}` as ImageFieldKey;

/** `"club.banner"` → `{ owner: "club", field: "banner" }`; null for anything else. */
export function parseFieldKey(key: string): Omit<ImageTarget, "id"> | null {
  if (!(IMAGE_FIELD_KEYS as string[]).includes(key)) return null;
  const [owner, field] = key.split(".") as [ImageOwner, string];
  return { owner, field } as Omit<ImageTarget, "id">;
}

/** A field set to `object` can't work without a bucket: refuse to start rather than fail on the first upload. */
export function assertImageStorage(fields: ImageFieldTable, storageConfigured: boolean): void {
  if (storageConfigured) return;
  const needy = IMAGE_FIELD_KEYS.filter((key) => fields[key].backend === "object");
  if (needy.length > 0) {
    throw new Error(`Image fields ${needy.join(", ")} are stored in object storage, but S3_* is not configured.`);
  }
}
