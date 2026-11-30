/** Whether this device can hand a file to the share sheet (phones; WhatsApp, Instagram, Files…). */
export function canShareFile(file: File): boolean {
  const touch = window.matchMedia?.("(pointer: coarse)").matches;
  return !!touch && !!navigator.canShare?.({ files: [file] });
}

/**
 * Phones: the share sheet (print, save to Files, send by WhatsApp…). Elsewhere, or if sharing fails: a normal download.
 * A cancelled share is not an error.
 */
export async function saveOrShare(blob: Blob, name: string, options: { text?: string } = {}): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title: name, ...(options.text && { text: options.text }) });
      return;
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return;
      // Share failed for another reason: fall back to a download.
    }
  }
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
