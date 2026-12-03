import { describe, expect, it } from "vitest";
import { regionBetween, regionPixelSize } from "./region-picker";

describe("regionBetween", () => {
  it("normalizes a drag in either direction", () => {
    expect(regionBetween({ x: 80, y: 70 }, { x: 20, y: 10 })).toEqual({ x: 20, y: 10, width: 60, height: 60 });
  });
});

describe("regionPixelSize", () => {
  const screen = { width: 1920, height: 1080 };

  it("matches the even-sized FFmpeg capture at fractional screen scale", () => {
    expect(regionPixelSize({ x: 10.5, y: 9, width: 101, height: 85 }, 1.5, screen))
      .toEqual({ width: 152, height: 128 });
  });

  it("clips to the monitor and rejects selections with less than two pixels", () => {
    expect(regionPixelSize({ x: 1909, y: 1050, width: 50, height: 32 }, 1, screen))
      .toEqual({ width: 10, height: 30 });
    expect(regionPixelSize({ x: 1919, y: 1050, width: 50, height: 32 }, 1, screen)).toBeNull();
  });
});
