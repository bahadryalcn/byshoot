import "./region-picker.css";
import { invoke } from "@tauri-apps/api/core";
import { api } from "./bridge";
import { setLanguage, t } from "./i18n";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Rect = Point & Size;

export function regionBetween(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function regionPixelSize(region: Rect, scale: number, bounds: Size): Size | null {
  const pixels = (start: number, length: number, limit: number) => {
    const clamp = (value: number) => Math.max(0, Math.min(limit, value));
    const span = clamp(Math.ceil((start + length) * scale)) - clamp(Math.floor(start * scale));
    return Math.floor(span / 2) * 2;
  };
  const width = pixels(region.x, region.width, bounds.width);
  const height = pixels(region.y, region.height, bounds.height);
  return width >= 2 && height >= 2 ? { width, height } : null;
}

export function mountRegionPicker(root: HTMLElement) {
  document.documentElement.classList.add("region-picker-mode");
  document.body.classList.add("region-picker-mode");
  root.innerHTML = `<div class="region-picker" role="dialog" aria-labelledby="region-picker-title" aria-describedby="region-picker-help">
    <div class="region-selection" aria-hidden="true" hidden></div>
    <div class="region-picker-tools">
      <div class="region-picker-copy">
        <strong id="region-picker-title"></strong>
        <p id="region-picker-help"></p>
        <p class="region-picker-error" role="alert" hidden></p>
      </div>
      <output class="region-picker-size" aria-live="off" hidden></output>
      <div class="region-picker-actions">
        <button type="button" data-cancel></button>
        <button type="button" data-confirm disabled></button>
      </div>
    </div>
  </div>`;
  const overlay = root.querySelector<HTMLElement>(".region-picker")!;
  const tools = root.querySelector<HTMLElement>(".region-picker-tools")!;
  const selection = root.querySelector<HTMLElement>(".region-selection")!;
  const size = root.querySelector<HTMLOutputElement>(".region-picker-size")!;
  const errorText = root.querySelector<HTMLElement>(".region-picker-error")!;
  const cancel = root.querySelector<HTMLButtonElement>("[data-cancel]")!;
  const confirm = root.querySelector<HTMLButtonElement>("[data-confirm]")!;
  let drag: { id: number; start: Point; region: Rect } | null = null;
  let selected: Rect | null = null;
  let closing = false;

  function updateLabels() {
    root.querySelector("#region-picker-title")!.textContent = t("region.title");
    root.querySelector("#region-picker-help")!.textContent = t("region.help");
    cancel.textContent = t("region.cancel");
    confirm.textContent = t("region.confirm");
  }
  updateLabels();
  void api.getSettings().then(({ language }) => {
    setLanguage(language);
    updateLabels();
  }, () => {});

  function pixelSize(region: Rect) {
    const scale = window.devicePixelRatio;
    return regionPixelSize(region, scale, {
      width: Math.round(overlay.clientWidth * scale),
      height: Math.round(overlay.clientHeight * scale),
    });
  }

  function render() {
    const region = drag?.region ?? selected;
    const dimensions = region ? pixelSize(region) : null;
    selection.hidden = !region;
    if (region) {
      selection.style.insetInlineStart = `${region.x}px`;
      selection.style.insetBlockStart = `${region.y}px`;
      selection.style.inlineSize = `${region.width}px`;
      selection.style.blockSize = `${region.height}px`;
    }
    size.hidden = !dimensions;
    size.textContent = dimensions ? `${dimensions.width} × ${dimensions.height} px` : "";
    cancel.disabled = closing;
    confirm.disabled = closing || !!drag || !dimensions;
  }

  async function finish(region: Rect | null) {
    if (closing || (region && (drag || !pixelSize(region)))) return;
    closing = true;
    errorText.hidden = true;
    render();
    try {
      await invoke("finish_recording_region", { region });
    } catch (error) {
      closing = false;
      errorText.textContent = t("region.closeFailed", { error: String(error) });
      errorText.hidden = false;
      render();
    }
  }

  function point(event: PointerEvent): Point {
    return {
      x: Math.max(0, Math.min(event.clientX, overlay.clientWidth)),
      y: Math.max(0, Math.min(event.clientY, overlay.clientHeight)),
    };
  }

  overlay.onpointerdown = (event) => {
    if (closing || drag || event.button !== 0 || !event.isPrimary || tools.contains(event.target as Node)) return;
    const start = point(event);
    drag = { id: event.pointerId, start, region: regionBetween(start, start) };
    overlay.setPointerCapture(event.pointerId);
    render();
  };
  overlay.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag.region = regionBetween(drag.start, point(event));
    render();
  };
  overlay.onpointerup = (event) => {
    if (drag?.id !== event.pointerId) return;
    const region = regionBetween(drag.start, point(event));
    drag = null;
    if (pixelSize(region)) selected = region;
    render();
  };
  overlay.onlostpointercapture = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    render();
  };
  cancel.onclick = () => void finish(null);
  confirm.onclick = () => void finish(selected);
  overlay.ondblclick = (event) => {
    if (!tools.contains(event.target as Node) && !confirm.disabled) void finish(selected);
  };
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void finish(null);
    else if (event.key === "Enter" && event.target !== cancel && !confirm.disabled) {
      event.preventDefault();
      void finish(selected);
    }
  });
}
