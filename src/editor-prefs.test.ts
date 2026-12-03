import { describe, it, expect } from "vitest";
import {
  resolveEditorPrefs,
  widthFor,
  DEFAULT_COLOR,
  DEFAULT_WIDTH,
} from "./editor-prefs";

describe("resolveEditorPrefs", () => {
  it("restores a valid stored colour and per-tool widths", () => {
    const prefs = resolveEditorPrefs({
      color: "#FF9F1A",
      widths: { pen: 2, highlight: 12 },
    });
    expect(prefs.color).toBe("#ff9f1a");
    expect(widthFor(prefs, "pen")).toBe(2);
    expect(widthFor(prefs, "highlight")).toBe(12);
  });
  it("falls back to defaults for missing or corrupt data", () => {
    for (const stored of [null, "x", 5, { color: "red", widths: "wide" }]) {
      const prefs = resolveEditorPrefs(stored);
      expect(prefs.color).toBe(DEFAULT_COLOR);
      expect(widthFor(prefs, "arrow")).toBe(DEFAULT_WIDTH);
    }
  });
  it("drops widths outside the slider range and unknown tools", () => {
    const prefs = resolveEditorPrefs({
      widths: { pen: 0, arrow: 13, rectangle: 2.5, laser: 5, ellipse: 7 },
    });
    expect(prefs.widths).toEqual({ ellipse: 7 });
  });
  it("uses the shared width for a tool that was never adjusted", () => {
    const prefs = resolveEditorPrefs({ widths: { select: 6, pen: 2 } });
    expect(widthFor(prefs, "arrow")).toBe(6);
    expect(widthFor(prefs, "pen")).toBe(2);
  });
});
