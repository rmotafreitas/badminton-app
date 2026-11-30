import { CARD_HEIGHT, CARD_WIDTH, type Tone } from "./story-card";

/**
 * The cover photo, ready to be the image's background: cropped to 9:16 and blurred, and whether it reads dark or light
 * (like animu's share card). The blur is baked into pixels here: CSS filters don't survive every browser's capture.
 */
export async function prepareCover(url: string | null): Promise<{ tone: Tone; src: string | null }> {
  if (!url) return { tone: "gradient", src: null };
  try {
    const bitmap = await createImageBitmap(await (await fetch(url, { credentials: "same-origin" })).blob());
    // Crop to the card's shape, as object-fit: cover would.
    const target = CARD_WIDTH / CARD_HEIGHT;
    const sw = Math.min(bitmap.width, bitmap.height * target);
    const sh = sw / target;
    const sx = (bitmap.width - sw) / 2;
    const sy = (bitmap.height - sh) / 2;
    // Blur by shrinking hard and growing back in steps (smooth, and works where ctx.filter doesn't), plus a real
    // blur where the browser has one.
    const step = (w: number, h: number, from: CanvasImageSource, crop?: [number, number, number, number]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (crop) ctx.drawImage(from, ...crop, 0, 0, w, h);
      else ctx.drawImage(from, 0, 0, w, h);
      return canvas;
    };
    const tiny = step(27, 48, bitmap, [sx, sy, sw, sh]);
    const small = step(108, 192, tiny);
    const out = document.createElement("canvas");
    out.width = CARD_WIDTH;
    out.height = CARD_HEIGHT;
    const ctx = out.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    if ("filter" in ctx) ctx.filter = "blur(12px)";
    // A little larger than the card, so the blur's soft edges fall outside it.
    ctx.drawImage(small, -60, -100, CARD_WIDTH + 120, CARD_HEIGHT + 200);

    const sample = tiny.getContext("2d")!.getImageData(0, 0, 27, 48).data;
    const channel = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    let sum = 0;
    for (let i = 0; i < sample.length; i += 4) sum += 0.2126 * channel(sample[i]!) + 0.7152 * channel(sample[i + 1]!) + 0.0722 * channel(sample[i + 2]!);
    const tone: Tone = sum / (sample.length / 4) > 0.55 ? "light" : "dark";
    return { tone, src: out.toDataURL("image/jpeg", 0.88) };
  } catch {
    return { tone: "gradient", src: null };
  }
}

/** The display font must be in before a capture, or the image falls back to Inter. */
export const loadRecapFont = () => import("@fontsource-variable/bricolage-grotesque");

/** The card as a PNG at its full 1080×1920 (the library loads only now). */
export async function captureCard(node: HTMLElement): Promise<Blob> {
  const [{ domToBlob }] = await Promise.all([import("modern-screenshot"), loadRecapFont()]);
  await document.fonts?.ready;
  const blob = await domToBlob(node, { width: node.offsetWidth, height: node.offsetHeight, scale: 1, type: "image/png" });
  if (!blob) throw new Error("No image");
  return blob;
}
