import type { Rect, Size } from "./crop";

/** Decodes a picked file upright (EXIF orientation applied), or `null` when this browser can't (HEIC on Chrome). */
export async function decodeImage(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
}

/** Formats that may be transparent (a club logo): never flattened to JPEG. */
const MAY_HAVE_ALPHA = /^image\/(png|webp|gif|avif)$/;

const EXTENSIONS: Record<string, string> = { "image/webp": ".webp", "image/png": ".png", "image/jpeg": ".jpg" };

/**
 * Draws the crop at `size` and encodes it: WebP where the browser can (what the server stores anyway), otherwise PNG
 * for images that may be transparent and JPEG for photos. The result is small enough to upload as it is.
 */
export async function renderCrop(source: ImageBitmap, rect: Rect, size: Size, original: File): Promise<File> {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is not available.");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, size.width, size.height);
  let blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  // Browsers that can't encode WebP hand back a PNG instead.
  if (blob.type !== "image/webp" && !MAY_HAVE_ALPHA.test(original.type)) {
    blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  }
  const name = original.name.replace(/\.\w+$/, "") + (EXTENSIONS[blob.type] ?? "");
  return new File([blob], name, { type: blob.type });
}
