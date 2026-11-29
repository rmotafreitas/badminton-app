/** Image URLs carry the content version, so the browser can cache them forever (see `immutableImage`). */
export const profileImageUrl = (userId: string, kind: "photo" | "banner", version: string | null): string | null =>
  version ? `/api/media/profiles/${userId}/${kind}/${version}` : null;

export const clubImageUrl = (clubId: string, kind: "picture" | "banner", version: string | null): string | null =>
  version ? `/api/media/clubs/${clubId}/${kind}/${version}` : null;

/** The `file` part of an image upload, as bytes. The declared type is ignored: the format is read from the bytes. */
export const uploadBytes = async (file: File): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());
