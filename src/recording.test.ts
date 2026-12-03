import { describe, it, expect } from "vitest";
import { elapsedLabel, formatBytes, resolveChoice } from "./recording";

describe("recording clock", () => {
  it("keeps elapsed recording duration readable across minute and hour boundaries", () => {
    expect(elapsedLabel(0)).toBe("00:00");
    expect(elapsedLabel(65)).toBe("01:05");
    expect(elapsedLabel(3601)).toBe("60:01");
  });
});

const mon = (id: number, primary = false) => ({ id, name: `M${id}`, width: 1920, height: 1080, primary });
const sources = {
  monitors: [mon(1), mon(2, true)],
  audioDevices: ["Mic A", "Mic B"],
};

describe("resolveChoice", () => {
  it("remembers a picked area only on the monitor it was picked on", () => {
    const region = { x: 10, y: 20, width: 300, height: 200 };
    expect(resolveChoice({ mode: "video", monitor: "1", area: "selected", region }, sources).region).toEqual(region);
    expect(resolveChoice({ mode: "video", monitor: "9", area: "selected", region }, sources).region).toBeNull();
    expect(resolveChoice({ mode: "video", monitor: "1", area: "full", region }, sources).region).toBeNull();
    expect(resolveChoice({ mode: "video", monitor: "1", area: "selected", region: { x: 0, y: 0, width: "a" } }, sources).region).toBeNull();
  });
  it("restores a valid stored choice", () => {
    expect(
      resolveChoice({ mode: "video", monitor: "1", audio: "Mic B", area: "selected" }, sources),
    ).toEqual({ mode: "video", monitor: "1", audio: "Mic B", area: "selected", region: null });
  });
  it("defaults to the primary monitor, no audio and full area", () => {
    expect(resolveChoice(null, sources)).toEqual({ mode: "video", monitor: "2", audio: "", area: "full", region: null });
  });
  it("falls back to the first monitor when none is primary", () => {
    expect(resolveChoice(undefined, { monitors: [mon(5), mon(6)], audioDevices: [] }).monitor).toBe("5");
  });
  it("drops a monitor or audio device that is no longer available", () => {
    const c = resolveChoice({ mode: "video", monitor: "9", audio: "Gone", area: "full" }, sources);
    expect(c.monitor).toBe("2");
    expect(c.audio).toBe("");
  });
  it("audio mode always gets a device when one exists", () => {
    expect(resolveChoice({ mode: "audio", audio: "" }, sources).audio).toBe("Mic A");
    expect(resolveChoice({ mode: "audio", audio: "Mic B" }, sources).audio).toBe("Mic B");
    expect(resolveChoice({ mode: "audio" }, { monitors: [], audioDevices: [] })).toMatchObject({
      mode: "audio",
      audio: "",
      monitor: "",
    });
  });
  it("area is only kept for video", () => {
    expect(resolveChoice({ mode: "audio", area: "selected" }, sources).area).toBe("full");
  });
  it("ignores corrupt stored data", () => {
    expect(resolveChoice("junk", sources)).toEqual({ mode: "video", monitor: "2", audio: "", area: "full", region: null });
    expect(resolveChoice({ mode: 5, monitor: 1, audio: {}, area: "x" }, sources).mode).toBe("video");
  });
});

describe("formatBytes", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(-1)).toBe("");
  });
});
