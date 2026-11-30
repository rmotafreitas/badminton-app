/**
 * The geometry behind the image cropper, kept free of the DOM so it can be tested on its own.
 *
 * The crop is stored in image pixels (the point at the frame's centre, and a zoom where 1 = the image just covers the
 * frame), so it survives the frame changing size (a phone turned sideways).
 */

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface CropView {
  /** The image pixel shown at the centre of the frame. */
  readonly cx: number;
  readonly cy: number;
  /** 1 = the image just covers the frame; up to `MAX_ZOOM`. */
  readonly zoom: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const MAX_ZOOM = 5;

/** The largest frame of `aspect` (width / height) that fits in `view` with `padding` around it. */
export function fitFrame(view: Size, aspect: number, padding = 16): Size {
  const width = Math.max(0, view.width - padding * 2);
  const height = Math.max(0, view.height - padding * 2);
  return width / height > aspect ? { width: height * aspect, height } : { width, height: width / aspect };
}

/** Screen pixels per image pixel at zoom 1: the smallest scale at which the image covers the frame. */
export function coverScale(frame: Size, image: Size): number {
  return Math.max(frame.width / image.width, frame.height / image.height);
}

export function scaleOf(view: CropView, frame: Size, image: Size): number {
  return coverScale(frame, image) * view.zoom;
}

/** The image centred, just covering the frame. */
export function initialView(image: Size): CropView {
  return { cx: image.width / 2, cy: image.height / 2, zoom: 1 };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Keeps the zoom in range and the frame entirely over the image (never an empty edge in the crop). */
export function clampView(view: CropView, frame: Size, image: Size): CropView {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const scale = coverScale(frame, image) * zoom;
  const halfW = frame.width / scale / 2;
  const halfH = frame.height / scale / 2;
  return {
    zoom,
    cx: clamp(view.cx, Math.min(halfW, image.width / 2), Math.max(image.width - halfW, image.width / 2)),
    cy: clamp(view.cy, Math.min(halfH, image.height / 2), Math.max(image.height - halfH, image.height / 2)),
  };
}

/** Moves the image by a drag of (dx, dy) screen pixels. */
export function panBy(view: CropView, frame: Size, image: Size, dx: number, dy: number): CropView {
  const scale = scaleOf(view, frame, image);
  return clampView({ ...view, cx: view.cx - dx / scale, cy: view.cy - dy / scale }, frame, image);
}

/**
 * Zooms by `factor` keeping the image pixel under `at` where it is (a pinch's midpoint, the mouse pointer). `at` is in
 * screen pixels from the frame's top-left; omitted, the frame's centre.
 */
export function zoomBy(view: CropView, frame: Size, image: Size, factor: number, at?: Point): CropView {
  const before = scaleOf(view, frame, image);
  const zoom = clamp(view.zoom * factor, 1, MAX_ZOOM);
  const after = coverScale(frame, image) * zoom;
  const dx = (at?.x ?? frame.width / 2) - frame.width / 2;
  const dy = (at?.y ?? frame.height / 2) - frame.height / 2;
  // The image pixel under `at` before the zoom; after it, the centre moves so that pixel is under `at` again.
  const px = view.cx + dx / before;
  const py = view.cy + dy / before;
  return clampView({ zoom, cx: px - dx / after, cy: py - dy / after }, frame, image);
}

/** Where the image's top-left sits relative to the frame's top-left, and its scale: for drawing it on screen. */
export function placement(view: CropView, frame: Size, image: Size): { x: number; y: number; scale: number } {
  const scale = scaleOf(view, frame, image);
  return { x: frame.width / 2 - view.cx * scale, y: frame.height / 2 - view.cy * scale, scale };
}

/** The part of the image inside the frame, in image pixels. */
export function sourceRect(view: CropView, frame: Size, image: Size): Rect {
  const scale = scaleOf(view, frame, image);
  const width = Math.min(image.width, frame.width / scale);
  const height = Math.min(image.height, frame.height / scale);
  return {
    x: clamp(view.cx - width / 2, 0, image.width - width),
    y: clamp(view.cy - height / 2, 0, image.height - height),
    width,
    height,
  };
}

/** The crop's output size: its own pixels, never enlarged, at most `maxWidth` wide, and exactly `aspect`. */
export function outputSize(source: Rect, aspect: number, maxWidth: number): Size {
  const width = Math.max(1, Math.round(Math.min(source.width, maxWidth)));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}
