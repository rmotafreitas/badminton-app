import type { Tone } from "./story-card";

/** Dark or light: how a cover photo reads, from its average luminance (like animu's share card). */
export async function coverTone(url: string | null): Promise<Tone> {
  if (!url) return "gradient";
  try {
    const bitmap = await createImageBitmap(await (await fetch(url, { credentials: "same-origin" })).blob());
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    const channel = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.2126 * channel(data[i]!) + 0.7152 * channel(data[i + 1]!) + 0.0722 * channel(data[i + 2]!);
    return sum / (data.length / 4) > 0.55 ? "light" : "dark";
  } catch {
    return "gradient";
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
