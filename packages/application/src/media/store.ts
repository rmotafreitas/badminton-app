import type { Logger, ObjectStorage } from "@/shared";
import type { ImageBackendKind, ImageOwner } from "./fields";
import type { OrphanedObjectRepository, StoredImage } from "./ports";

export interface DecodedImage {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

const OWNER_PREFIX: Record<ImageOwner, string> = { profile: "profiles", club: "clubs" };

/** `images/{profiles|clubs}/{field}/{uuid}.webp`: never a valid base64 image, so values tell their backend apart. */
const OBJECT_KEY = /^images\/[a-z]+\/[a-z]+\/[0-9a-f-]{36}\.webp$/;

/** Which backend holds a stored value, read from the value itself (a field may hold both while it is being moved). */
export const backendOf = (value: string): ImageBackendKind => (OBJECT_KEY.test(value) ? "object" : "inline");

const newVersion = () => crypto.randomUUID().replaceAll("-", "");

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

/**
 * Inline images are data URLs (some legacy rows: raw base64, or a doubled prefix). This turns any of them into bytes
 * so they can be served as a real, cacheable image instead of being inlined into every JSON response.
 */
export function decodeStoredImage(value: string): DecodedImage | null {
  const prefixed = /^(?:data:(image\/[\w.+-]+);base64,)+(.*)$/s.exec(value);
  const contentType = prefixed?.[1] ?? "image/webp";
  let base64 = (prefixed?.[2] ?? value).replace(/\s/g, "").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]+$/.test(base64)) return null;
  // Browsers decoded the old data URLs leniently; some stored ones have a stray trailing character or no padding.
  if (base64.length % 4 === 1) base64 = base64.slice(0, -1);
  base64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return bytes.length > 0 ? { bytes, contentType } : null;
  } catch {
    return null;
  }
}

/**
 * Saves, loads and discards image bytes in either backend. Callers never branch on the backend: a new image goes where
 * its field says, an existing one is read and deleted wherever its value says it lives.
 */
export class ImageStore {
  constructor(private readonly deps: { storage: ObjectStorage; orphans: OrphanedObjectRepository; logger: Logger }) {}

  /** Stores re-encoded WebP bytes; the result goes into the slot. Every save gets a new version. */
  async save(backend: ImageBackendKind, owner: ImageOwner, field: string, webp: Uint8Array): Promise<StoredImage> {
    const version = newVersion();
    if (backend === "inline") return { value: `data:image/webp;base64,${toBase64(webp)}`, version };
    const key = `images/${OWNER_PREFIX[owner]}/${field}/${crypto.randomUUID()}.webp`;
    await this.deps.storage.put(key, webp, "image/webp");
    return { value: key, version };
  }

  async load(value: string): Promise<DecodedImage | null> {
    if (backendOf(value) === "inline") return decodeStoredImage(value);
    const bytes = await this.deps.storage.get(value);
    return bytes && bytes.length > 0 ? { bytes, contentType: "image/webp" } : null;
  }

  /**
   * Drops a value no slot points at any more. Inline values vanished with the write; objects are deleted, and one that
   * can't be is recorded for the daily sweep instead of being forgotten.
   */
  async discard(value: string, reason: string): Promise<void> {
    if (backendOf(value) === "inline") return;
    try {
      await this.deps.storage.delete(value);
    } catch (error) {
      try {
        await this.deps.orphans.record(value, reason);
      } catch (recordError) {
        this.deps.logger.error("image object leaked", { key: value, reason, error: String(error), recordError: String(recordError) });
      }
    }
  }
}
