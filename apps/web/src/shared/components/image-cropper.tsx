import { MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon } from "@phosphor-icons/react";
import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState, type WheelEvent } from "react";
import { useDictionary } from "@/shared/i18n";
import {
  clampView,
  type CropView,
  fitFrame,
  initialView,
  MAX_ZOOM,
  panBy,
  placement,
  type Point,
  type Rect,
  type Size,
  sourceRect,
  zoomBy,
} from "@/shared/lib/crop";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";

export interface ImageCropperProps {
  /** Shown while cropping (an object URL of the picked file). */
  src: string;
  /** The image's upright size in pixels. */
  image: Size;
  /** Width / height of the result: 1 for photos, 3 for banners. */
  aspect: number;
  /** How the result is shown (the frame is drawn the same way). */
  shape: "circle" | "rounded" | "rect";
  title: string;
  onCancel: () => void;
  onConfirm: (crop: Rect) => void;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Full screen on phones (buttons at the bottom, in thumb reach), a dialog on desktop. Drag to move, pinch or scroll to
 * zoom; the slider and the keyboard do the same. Loaded only once someone picks an image.
 */
export default function ImageCropper({ src, image, aspect, shape, title, onCancel, onConfirm }: ImageCropperProps) {
  const dict = useDictionary().ui;
  const t = dict.images.crop;
  const viewport = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [rawView, setView] = useState<CropView>(() => initialView(image));
  const pointers = useRef(new Map<number, Point>());

  // A callback ref: the dialog's portal mounts its content after the first render.
  const measureViewport = useCallback((el: HTMLDivElement | null) => {
    viewport.current = el;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const frame = fitFrame(box, aspect, 20);
  const ready = frame.width > 0 && frame.height > 0;
  const view = ready ? clampView(rawView, frame, image) : rawView;
  const left = (box.width - frame.width) / 2;
  const top = (box.height - frame.height) / 2;
  const place = ready ? placement(view, frame, image) : { x: 0, y: 0, scale: 0 };

  /** A pointer's position relative to the frame's top-left. */
  const inFrame = (e: { clientX: number; clientY: number }): Point => {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left - left, y: e.clientY - rect.top - top };
  };
  const update = (next: (current: CropView) => CropView) => ready && setView((current) => next(clampView(current, frame, image)));

  const onPointerDown = (e: PointerEvent) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId); // keeps a drag going when the finger leaves the frame
    } catch {
      // not a live pointer (a synthetic event): nothing to capture
    }
    pointers.current.set(e.pointerId, inFrame(e));
  };
  const onPointerMove = (e: PointerEvent) => {
    const previous = pointers.current.get(e.pointerId);
    if (!previous) return;
    const point = inFrame(e);
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    pointers.current.set(e.pointerId, point);
    if (others.length === 0) {
      update((v) => panBy(v, frame, image, point.x - previous.x, point.y - previous.y));
      return;
    }
    // Two fingers: zoom by how much they spread, around where they are, and follow them as they move.
    const other = others[0]!;
    const before = distance(previous, other);
    const ratio = before > 0 ? distance(point, other) / before : 1;
    const from = midpoint(previous, other);
    const to = midpoint(point, other);
    update((v) => panBy(zoomBy(v, frame, image, ratio, from), frame, image, to.x - from.x, to.y - from.y));
  };
  const onPointerUp = (e: PointerEvent) => void pointers.current.delete(e.pointerId);
  const onWheel = (e: WheelEvent) => update((v) => zoomBy(v, frame, image, Math.exp(-e.deltaY * 0.0015), inFrame(e)));
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 50 : 10;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const move = moves[e.key];
    if (move) update((v) => panBy(v, frame, image, move[0], move[1]));
    else if (e.key === "+" || e.key === "=") update((v) => zoomBy(v, frame, image, 1.15));
    else if (e.key === "-" || e.key === "_") update((v) => zoomBy(v, frame, image, 1 / 1.15));
    else return;
    e.preventDefault();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        showCloseButton={false}
        // Opened from a bottom sheet: dragging the photo must not drag the sheet (vaul checks this attribute, and React
        // events bubble to it through the portal).
        data-vaul-no-drag=""
        onPointerDown={(e) => e.stopPropagation()}
        className="flex h-svh w-screen max-w-none flex-col gap-0 rounded-none border-0 p-0 sm:h-[min(640px,90svh)] sm:max-w-2xl sm:rounded-lg sm:border"
      >
        <div className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:px-6 sm:pt-5">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t.hint}</DialogDescription>
        </div>
        <div
          ref={measureViewport}
          role="group"
          aria-label={t.area}
          tabIndex={0}
          data-testid="crop-area"
          className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-black outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          onKeyDown={onKeyDown}
        >
          {ready && (
            <img
              src={src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left"
              style={{
                width: image.width,
                height: image.height,
                transform: `translate(${left + place.x}px, ${top + place.y}px) scale(${place.scale})`,
              }}
            />
          )}
          {/* Dims everything outside the frame; the frame has the shape the image will be shown in. */}
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute ring-2 ring-white/90 shadow-[0_0_0_9999px_rgb(0_0_0/0.6)]",
              shape === "circle" ? "rounded-full" : shape === "rounded" ? "rounded-2xl" : "rounded-md",
            )}
            style={{ left, top, width: frame.width, height: frame.height }}
          />
        </div>
        <div className="space-y-3 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4">
          <label className="flex items-center gap-3">
            <MagnifyingGlassMinusIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={view.zoom}
              aria-label={t.zoom}
              onChange={(e) => update((v) => zoomBy(v, frame, image, Number(e.target.value) / v.zoom))}
              className="h-10 w-full accent-primary"
            />
            <MagnifyingGlassPlusIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="outline" className="h-12 text-base" onClick={onCancel}>
              {dict.common.cancel}
            </Button>
            <Button type="button" className="h-12 text-base" disabled={!ready} onClick={() => onConfirm(sourceRect(view, frame, image))}>
              {t.use}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
