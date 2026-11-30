import { CameraIcon, ImageSquareIcon, XIcon } from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useDictionary } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { outputSize, type Rect } from "@/shared/lib/crop";
import { decodeImage, renderCrop } from "@/shared/lib/crop-image";
import { downscaleImage } from "@/shared/lib/downscale-image";
import { cn } from "@/shared/lib/utils";
import { Spinner } from "@/shared/ui/spinner";

// Loaded once someone picks an image: most visits to an edit dialog never crop anything.
const ImageCropper = lazy(() => import("./image-cropper"));

/** `undefined` = unchanged, a File = new, `null` = remove. */
export type ImageChoice = File | null | undefined;

interface ImageSlot {
  label: string;
  current: string | null;
  value: ImageChoice;
  onChange: (value: ImageChoice) => void;
  /** Uploading right now (after the record was saved). */
  busy?: boolean;
}

/** The same formats the API accepts (it reads the real format from the bytes). */
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif";
/** The API's limit (under Vercel's 4.5 MB request cap). Bigger photos are shrunk first; what's still too big is refused here. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** How a slot's image is cropped: its shape on screen, and the largest width worth uploading (the server's size). */
interface CropSpec {
  aspect: number;
  maxWidth: number;
  shape: "circle" | "rounded" | "rect";
}

const COVER_CROP: CropSpec = { aspect: 3, maxWidth: 1600, shape: "rect" };
const photoCrop = (shape: "circle" | "rounded"): CropSpec => ({ aspect: 1, maxWidth: 1024, shape });

interface Picked {
  file: File;
  bitmap: ImageBitmap;
  url: string;
}

/**
 * What to show for one image slot, and a hidden file input to pick a new one. A picked image is cropped to the slot's
 * shape in the browser (which also makes it small enough for serverless request limits); one the browser can't read
 * goes as it is, shrunk if it can be, and the server decides. The server re-encodes and resizes every upload.
 */
function useImageSlot({ label, current, value, onChange }: ImageSlot, crop: CropSpec) {
  const tooBig = useDictionary().ui.images.tooBig;
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const preview = useMemo(() => (value ? URL.createObjectURL(value) : null), [value]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const shown = value === null ? null : (preview ?? current);
  const accept = (file: File) => {
    if (file.size > MAX_IMAGE_BYTES) toast.error(tooBig);
    else onChange(file);
  };
  const release = ({ bitmap, url }: Picked) => {
    bitmap.close();
    URL.revokeObjectURL(url);
  };
  const cancel = () => {
    if (picked) release(picked);
    setPicked(null);
  };
  const confirm = async (rect: Rect) => {
    if (!picked) return;
    const chosen = picked;
    setPicked(null); // closes the cropper at once (a second tap on "Use" finds nothing to do)
    try {
      accept(await renderCrop(chosen.bitmap, rect, outputSize(rect, crop.aspect, crop.maxWidth), chosen.file));
    } catch {
      accept(await downscaleImage(chosen.file)); // couldn't draw it here: the server fits it instead
    } finally {
      release(chosen);
    }
  };
  const picker = (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        aria-label={label}
        className="sr-only"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const bitmap = await decodeImage(file);
          if (bitmap) setPicked({ file, bitmap, url: URL.createObjectURL(file) });
          else accept(await downscaleImage(file));
        }}
      />
      {picked && (
        <Suspense fallback={null}>
          <ImageCropper
            src={picked.url}
            image={{ width: picked.bitmap.width, height: picked.bitmap.height }}
            aspect={crop.aspect}
            shape={crop.shape}
            title={label}
            onCancel={cancel}
            onConfirm={(rect) => void confirm(rect)}
          />
        </Suspense>
      )}
    </>
  );
  return { shown, pick: () => input.current?.click(), picker };
}

function BusyOverlay() {
  return (
    <span className="absolute inset-0 flex items-center justify-center bg-background/60">
      <Spinner className="size-6" />
    </span>
  );
}

/** After a save: one toast per image the API refused, in the person's language when we know the reason. */
export function useReportImageFailures() {
  const t = useDictionary().ui.images;
  return (failed: ReadonlyArray<{ field: string; error: Error }>, labelOf: (field: string) => string) => {
    for (const { field, error } of failed) {
      const code = (error as { code?: string }).code;
      const reason = (code && t.reasons[code as keyof typeof t.reasons]) || error.message;
      toast.error(fmt(t.failed, { image: labelOf(field), reason }));
    }
  };
}

function RemoveButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "tap-target flex size-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm ring-1 ring-border backdrop-blur",
        className,
      )}
    >
      <XIcon className="size-4" />
    </button>
  );
}

/**
 * The cover with the photo (or logo) on top of it, laid out like the profile header it edits: tap either to change it,
 * the × removes it. Reads well on a 360 px phone and in a desktop dialog alike.
 */
export function CoverAndPhotoField({
  cover,
  photo,
  removeLabel,
  photoShape = "circle",
  fallback,
}: {
  cover: ImageSlot;
  photo: ImageSlot;
  removeLabel: string;
  photoShape?: "circle" | "rounded";
  /** Shown in the photo spot when there is none (initials). */
  fallback?: string;
}) {
  const c = useImageSlot(cover, COVER_CROP);
  const p = useImageSlot(photo, photoCrop(photoShape));
  const round = photoShape === "circle" ? "rounded-full" : "rounded-2xl";
  return (
    <div className="pb-12">
      <div className="relative">
        <div className="relative aspect-[3/1] w-full overflow-hidden rounded-xl bg-gradient-to-br from-primary/80 to-primary">
          {c.shown ? (
            <img src={c.shown} alt="" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center gap-2 text-sm font-medium text-primary-foreground/90">
              <ImageSquareIcon className="size-5" /> {cover.label}
            </div>
          )}
          <button type="button" className="absolute inset-0" onClick={c.pick} aria-label={cover.label} disabled={cover.busy} />
          {cover.busy && <BusyOverlay />}
          {c.shown && !cover.busy && <RemoveButton label={`${removeLabel}: ${cover.label}`} onClick={() => cover.onChange(null)} className="absolute top-2 right-2" />}
        </div>
        <div className="absolute -bottom-10 left-4">
          <div className={cn("relative size-20 overflow-hidden bg-muted ring-4 ring-background", round)}>
            {p.shown ? (
              <img src={p.shown} alt="" className="size-full object-cover" />
            ) : (
              <span className="flex size-full items-center justify-center text-lg font-semibold text-muted-foreground">
                {fallback || <ImageSquareIcon className="size-6" />}
              </span>
            )}
            <button type="button" className="absolute inset-0" onClick={p.pick} aria-label={photo.label} disabled={photo.busy} />
            {photo.busy && <BusyOverlay />}
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-1 -bottom-1 flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background"
          >
            <CameraIcon className="size-3.5" />
          </span>
          {p.shown && !photo.busy && <RemoveButton label={`${removeLabel}: ${photo.label}`} onClick={() => photo.onChange(null)} className="absolute -top-2 -right-9 size-7" />}
        </div>
      </div>
      {c.picker}
      {p.picker}
    </div>
  );
}
