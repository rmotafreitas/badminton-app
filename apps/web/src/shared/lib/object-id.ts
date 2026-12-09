/**
 * A new MongoDB ObjectId made in the browser: 4 bytes of time, 8 random. A form picks one before its first save, so
 * the server can tell "the same save again" (a lost answer, a second tap) from "another game".
 */
export function newObjectId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  new DataView(bytes.buffer).setUint32(0, Math.floor(Date.now() / 1000));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
