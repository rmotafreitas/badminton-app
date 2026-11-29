import { createHash } from "node:crypto";
import type { ImageProcessor } from "@bb/application";
import { BusinessRuleViolation } from "@bb/domain";

/** Decoding anything bigger could take the function's memory: a 4 MB file can still hold a 30 000 × 30 000 image. */
const MAX_INPUT_PIXELS = 40_000_000;

/** What sharp reports for the formats we accept (AVIF is HEIF with AV1 inside). GIFs keep their first frame. */
const ACCEPTED = new Set(["jpeg", "png", "webp", "gif"]);

const unreadable = () => new BusinessRuleViolation("That file isn't an image we can read.", "invalid_image");

/**
 * Re-encodes every upload as WebP: reads the real format from the bytes (never the declared type), refuses
 * decompression bombs before decoding, turns it upright, strips metadata (GPS, camera) and bounds the size.
 */
export const sharpImageProcessor: ImageProcessor = {
  async toWebp(bytes, { maxWidth, maxHeight, quality }): Promise<Uint8Array> {
    // Loaded on the first upload, not at cold start: most requests never touch an image.
    const { default: sharp } = await import("sharp");
    let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      // Reads the header only; the pixel count is checked below, before anything is decoded.
      meta = await sharp(bytes, { limitInputPixels: false }).metadata();
    } catch {
      throw unreadable();
    }
    const avif = meta.format === "heif" && meta.compression === "av1";
    if (!meta.format || !(ACCEPTED.has(meta.format) || avif)) {
      throw new BusinessRuleViolation("Use a JPEG, PNG, WebP, AVIF or GIF image.", "image_unsupported");
    }
    if (!meta.width || !meta.height) throw unreadable();
    if (meta.width * meta.height > MAX_INPUT_PIXELS) {
      throw new BusinessRuleViolation("That image has too many pixels. Use a smaller one.", "image_too_large");
    }
    try {
      const output = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
        .rotate()
        .resize({ width: maxWidth, height: maxHeight, fit: sharp.fit.inside, withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      return new Uint8Array(output);
    } catch {
      throw unreadable();
    }
  },
};

/** Content hash, for the one-off backfill of image versions on old rows. */
export const imageVersion = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
