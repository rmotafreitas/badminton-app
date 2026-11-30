/** Whether this device can hand a file to the share sheet (phones; WhatsApp, Instagram, Files…). */
export function canShareFile(file: File): boolean {
  const touch = window.matchMedia?.("(pointer: coarse)").matches;
  return !!touch && !!navigator.canShare?.({ files: [file] });
}

/** A plain browser download. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Hands a file to the share sheet wherever the browser can share files (not only phones). "cancelled" when the
 * person closed the sheet; "unsupported" when this browser can't share files at all.
 */
export async function shareFile(blob: Blob, name: string, text?: string): Promise<"shared" | "cancelled" | "unsupported"> {
  const file = new File([blob], name, { type: blob.type });
  if (!navigator.canShare?.({ files: [file] })) return "unsupported";
  try {
    await navigator.share({ files: [file], title: name, ...(text && { text }) });
    return "shared";
  } catch (e) {
    return (e as DOMException).name === "AbortError" ? "cancelled" : "unsupported";
  }
}

/** Puts an image on the clipboard (desktop's way to "share" it: paste into WhatsApp Web and the like). */
export async function copyImage(blob: Blob): Promise<boolean> {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Phones: the share sheet (print, save to Files, send by WhatsApp…). Elsewhere, or if sharing fails: a normal download.
 * A cancelled share is not an error.
 */
export async function saveOrShare(blob: Blob, name: string, options: { text?: string } = {}): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  if (canShareFile(file)) {
    const result = await shareFile(blob, name, options.text);
    if (result !== "unsupported") return;
  }
  downloadBlob(blob, name);
}
