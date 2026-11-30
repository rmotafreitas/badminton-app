import { describe, expect, it } from "vitest";
import { clampView, fitFrame, initialView, MAX_ZOOM, outputSize, panBy, placement, sourceRect, zoomBy } from "./crop";

const portrait = { width: 3000, height: 4000 }; // a phone photo
const bannerFrame = { width: 300, height: 100 }; // 3:1
const squareFrame = { width: 300, height: 300 };

describe("fitFrame", () => {
  it("fits a 3:1 frame across a phone-wide view and a square one inside it", () => {
    expect(fitFrame({ width: 360, height: 500 }, 3)).toEqual({ width: 328, height: 328 / 3 });
    expect(fitFrame({ width: 360, height: 500 }, 1)).toEqual({ width: 328, height: 328 });
    expect(fitFrame({ width: 1000, height: 300 }, 1)).toEqual({ width: 268, height: 268 });
  });

  it("never goes negative in a tiny view", () => {
    expect(fitFrame({ width: 10, height: 10 }, 1)).toEqual({ width: 0, height: 0 });
  });
});

describe("the starting crop", () => {
  it("covers the frame with the middle of the image", () => {
    const view = initialView(portrait);
    // A portrait photo in a banner: full width, the middle third of the height.
    expect(sourceRect(view, bannerFrame, portrait)).toEqual({ x: 0, y: 1500, width: 3000, height: 1000 });
    // In a square: full width, the middle square.
    expect(sourceRect(view, squareFrame, portrait)).toEqual({ x: 0, y: 500, width: 3000, height: 3000 });
  });

  it("puts the image's centre on the frame's centre", () => {
    const { x, y, scale } = placement(initialView(portrait), bannerFrame, portrait);
    expect(scale).toBe(0.1);
    expect(x).toBe(0);
    expect(y).toBe(50 - 2000 * 0.1);
  });
});

describe("dragging", () => {
  it("moves the crop the opposite way of the drag, in image pixels", () => {
    // Dragging the photo up by 20 screen px (scale 0.1) shows 200 image px further down.
    const view = panBy(initialView(portrait), bannerFrame, portrait, 0, -20);
    expect(sourceRect(view, bannerFrame, portrait).y).toBe(1700);
  });

  it("stops at the image's edges", () => {
    const down = panBy(initialView(portrait), bannerFrame, portrait, 0, -100_000);
    expect(sourceRect(down, bannerFrame, portrait)).toEqual({ x: 0, y: 3000, width: 3000, height: 1000 });
    const up = panBy(initialView(portrait), bannerFrame, portrait, 0, 100_000);
    expect(sourceRect(up, bannerFrame, portrait).y).toBe(0);
    // At zoom 1 the width is all used: sideways drags do nothing.
    const side = panBy(initialView(portrait), bannerFrame, portrait, 500, 0);
    expect(sourceRect(side, bannerFrame, portrait).x).toBe(0);
  });
});

describe("zooming", () => {
  it("doubling the zoom halves the crop around the centre", () => {
    const view = zoomBy(initialView(portrait), squareFrame, portrait, 2);
    expect(view.zoom).toBe(2);
    expect(sourceRect(view, squareFrame, portrait)).toEqual({ x: 750, y: 1250, width: 1500, height: 1500 });
  });

  it("keeps the point under the fingers where it was", () => {
    const at = { x: 60, y: 240 };
    const before = initialView(portrait);
    const after = zoomBy(before, squareFrame, portrait, 1.5, at);
    const pixelUnder = (view: typeof before) => {
      const p = placement(view, squareFrame, portrait);
      return { x: (at.x - p.x) / p.scale, y: (at.y - p.y) / p.scale };
    };
    expect(pixelUnder(after).x).toBeCloseTo(pixelUnder(before).x, 6);
    expect(pixelUnder(after).y).toBeCloseTo(pixelUnder(before).y, 6);
  });

  it("never zooms out past covering the frame, nor in past the limit", () => {
    expect(zoomBy(initialView(portrait), squareFrame, portrait, 0.2).zoom).toBe(1);
    expect(zoomBy(initialView(portrait), squareFrame, portrait, 100).zoom).toBe(MAX_ZOOM);
  });

  it("zooming out near an edge pulls the crop back inside the image", () => {
    const zoomed = panBy(zoomBy(initialView(portrait), squareFrame, portrait, 4), squareFrame, portrait, 100_000, 100_000);
    const out = zoomBy(zoomed, squareFrame, portrait, 0.25);
    expect(sourceRect(out, squareFrame, portrait)).toEqual({ x: 0, y: 0, width: 3000, height: 3000 });
  });
});

describe("clampView", () => {
  it("keeps a crop valid when the frame changes size (the phone turned)", () => {
    const view = panBy(zoomBy(initialView(portrait), squareFrame, portrait, 3), squareFrame, portrait, -300, -300);
    const turned = clampView(view, { width: 600, height: 600 }, portrait);
    const rect = sourceRect(turned, { width: 600, height: 600 }, portrait);
    expect(rect.x + rect.width).toBeLessThanOrEqual(portrait.width);
    expect(rect.y + rect.height).toBeLessThanOrEqual(portrait.height);
  });
});

describe("outputSize", () => {
  it("never enlarges, caps the width and keeps the exact aspect", () => {
    expect(outputSize({ x: 0, y: 0, width: 3000, height: 1000 }, 3, 1600)).toEqual({ width: 1600, height: 533 });
    expect(outputSize({ x: 0, y: 0, width: 640, height: 640 }, 1, 1024)).toEqual({ width: 640, height: 640 });
    expect(outputSize({ x: 0, y: 0, width: 0.2, height: 0.2 }, 1, 1024)).toEqual({ width: 1, height: 1 });
  });
});
