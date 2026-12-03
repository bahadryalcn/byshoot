import "./recording.css";
import { dateLocale, t } from "./i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { regionPixelSize, type Rect } from "./region-picker";
import {
  createElement,
  Video,
  Mic,
  Monitor,
  RefreshCw,
  Crop,
  Pause,
  Play,
  Square,
  Download,
  Trash2,
  TriangleAlert,
} from "lucide";

export interface Sources {
  monitors: { id: number; name: string; width: number; height: number; primary?: boolean; scaleFactor?: number }[];
  audioDevices: string[];
  audioMessage?: string | null;
  available: boolean;
  message: string | null;
}
export type RecordingTransition = "starting" | "pausing" | "resuming" | "stopping";

interface Status {
  recording: boolean;
  paused: boolean;
  transition?: RecordingTransition | null;
  pendingPath: string | null;
  pendingName?: string | null;
  pendingBytes?: number | null;
  pendingModified?: string | null;
  elapsedSeconds: number;
  error: string | null;
}
type Operation = RecordingTransition | "saving" | "deleting" | "picking";
type Feedback = { text: string; tone: "neutral" | "success" | "error" };
export type Mode = "video" | "audio";
export type Area = "full" | "selected";
export interface Choice {
  mode: Mode;
  monitor: string;
  audio: string;
  area: Area;
  /** Last picked area (logical pixels of `monitor`), remembered with "Alan seç". */
  region?: Rect | null;
}
function storedRect(value: unknown): Rect | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  const n = [r.x, r.y, r.width, r.height];
  if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  if ((r.width as number) < 2 || (r.height as number) < 2) return null;
  return { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number };
}
const STORAGE_KEY = "byshoot.recording.choice";

export function elapsedLabel(seconds: number) {
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

/** Turn a stored (possibly stale or corrupt) choice into a valid one for the sources now available. */
export function resolveChoice(
  stored: unknown,
  sources: Pick<Sources, "monitors" | "audioDevices">,
): Choice {
  const raw = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const mode: Mode = raw.mode === "audio" ? "audio" : "video";
  const storedMonitor = typeof raw.monitor === "string" ? raw.monitor : "";
  const monitor = sources.monitors.some((m) => String(m.id) === storedMonitor)
    ? storedMonitor
    : String((sources.monitors.find((m) => m.primary) ?? sources.monitors[0])?.id ?? "");
  const storedAudio = typeof raw.audio === "string" ? raw.audio : "";
  let audio = sources.audioDevices.includes(storedAudio) ? storedAudio : "";
  if (mode === "audio" && !audio) audio = sources.audioDevices[0] ?? "";
  const area: Area = raw.area === "selected" && mode === "video" ? "selected" : "full";
  // A remembered area only applies to the monitor it was picked on.
  const region = area === "selected" && monitor === storedMonitor ? storedRect(raw.region) : null;
  return { mode, monitor, audio, area, region };
}

export function loadStoredChoice(): unknown {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    return null;
  }
}
function storeChoice(choice: Choice) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choice));
  } catch {
    /* storage unavailable: choices are simply not remembered */
  }
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024,
    i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}

function pendingMeta(status: Status) {
  const parts: string[] = [];
  if (status.pendingBytes != null) parts.push(formatBytes(status.pendingBytes));
  if (status.pendingModified) {
    const d = new Date(status.pendingModified);
    if (!Number.isNaN(d.getTime()))
      parts.push(d.toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" }));
  }
  return parts.join(", ");
}

const FFMPEG_COMMANDS = ["winget install Gyan.FFmpeg", "scoop install ffmpeg"];

export function mountRecording(container: HTMLElement): () => void {
  container.innerHTML = `<section class="recording-view" aria-labelledby="recording-heading">
  <header class="recording-heading"><div><h1 id="recording-heading">${t("rec.title")}</h1><p>${t("rec.subtitle")}</p></div><button type="button" class="recording-refresh" data-refresh aria-label="${t("rec.refreshAria")}" title="${t("rec.refreshAria")}"><span data-icon="refresh"></span><span data-refresh-label>${t("rec.refresh")}</span></button></header>
  <div class="recording-card" data-card>
   <div class="recording-state"><span class="recording-indicator" aria-hidden="true"></span><span data-state></span><output class="recording-clock" role="timer" aria-live="off" aria-label="${t("rec.clockLabel")}">00:00</output></div>
   <div class="recording-pending" data-pending hidden>
    <strong data-pending-name></strong><span data-pending-meta></span>
    <p>${t("rec.pendingNote")}</p>
    <div class="recording-actions">
     <button type="button" class="recording-primary" data-save><span data-icon="download"></span><span data-save-label>${t("rec.saveFile")}</span></button>
     <button type="button" class="recording-danger" data-delete><span data-icon="trash"></span><span data-delete-label>${t("rec.delete")}</span></button>
    </div>
   </div>
   <div class="recording-actions" data-live hidden>
    <button type="button" class="recording-stop" data-stop><span data-icon="square"></span><span data-stop-label>${t("rec.stop")}</span></button>
    <button type="button" class="recording-pause" data-pause><span data-icon="pause"></span><span data-icon="play"></span><span data-pause-label></span></button>
   </div>
  </div>
  <div class="recording-error" data-error role="alert" hidden>
   <div class="recording-error-head"><span data-icon="alert"></span><strong data-error-title></strong></div>
   <pre data-error-text></pre>
   <button type="button" data-retry>${t("rec.retry")}</button>
  </div>
  <div class="recording-error recording-ffmpeg" data-ffmpeg hidden>
   <div class="recording-error-head"><span data-icon="alert"></span><strong data-ffmpeg-title></strong></div>
   <p data-ffmpeg-body></p>
   <div data-ffmpeg-commands>${FFMPEG_COMMANDS.map((c) => `<code>${c}</code>`).join(`<span>${t("rec.ffmpegOr")}</span>`)}</div>
   <button type="button" data-recheck>${t("rec.recheck")}</button>
  </div>
  <div class="recording-controls" data-controls>
   <div class="recording-segment" role="group" aria-label="${t("rec.modeLabel")}">
    <button type="button" data-mode="video" aria-pressed="true"><span data-icon="video"></span>${t("rec.modeVideo")}<small>MP4</small></button>
    <button type="button" data-mode="audio" aria-pressed="false"><span data-icon="mic"></span>${t("rec.modeAudio")}<small>WAV</small></button>
   </div>
   <div class="recording-fields">
    <label class="recording-row" data-screen-label><span class="recording-field-label"><span data-icon="monitor"></span>${t("rec.screen")}</span><select data-screen aria-label="${t("rec.screenAria")}" disabled><option value="">${t("rec.screensLoading")}</option></select></label>
    <div data-region-label class="recording-row recording-field"><span class="recording-field-label"><span data-icon="crop"></span>${t("rec.area")}</span>
     <div class="recording-area">
      <div class="recording-segment recording-segment-small" role="group" aria-label="${t("rec.area")}">
       <button type="button" data-area="full" aria-pressed="true">${t("rec.areaFull")}</button>
       <button type="button" data-area="selected" aria-pressed="false">${t("rec.areaSelected")}</button>
      </div>
      <div class="recording-region-line" data-region-tools hidden><button type="button" data-pick>${t("rec.pickArea")}</button><span data-region-size role="status"></span></div>
     </div>
    </div>
    <label class="recording-row"><span class="recording-field-label"><span data-icon="mic"></span>${t("rec.audioInput")}</span><select data-audio aria-describedby="recording-audio-hint" disabled><option value="">${t("rec.noAudio")}</option></select></label>
   </div>
   <p id="recording-audio-hint" class="recording-input-hint"></p>
   <details class="recording-help"><summary>${t("rec.helpSummary")}</summary><p>${t("rec.helpBody")}</p></details>
   <div class="recording-go"><button type="button" class="recording-start" data-start disabled><span class="recording-spinner" aria-hidden="true"></span><span class="recording-button-dot" aria-hidden="true"></span><span data-start-label>${t("rec.start")}</span></button></div>
  </div>
  <p class="recording-status" role="status" aria-live="polite" aria-atomic="true"></p>
 </section>`;
  const root = container.querySelector<HTMLElement>(".recording-view")!;
  const icons = {
    video: Video,
    mic: Mic,
    monitor: Monitor,
    refresh: RefreshCw,
    crop: Crop,
    pause: Pause,
    play: Play,
    square: Square,
    download: Download,
    trash: Trash2,
    alert: TriangleAlert,
  };
  root.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
    const svg = createElement(icons[el.dataset.icon as keyof typeof icons]);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("data-glyph", el.dataset.icon!);
    el.replaceWith(svg);
  });
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const modeButtons = [...root.querySelectorAll<HTMLButtonElement>("[data-mode]")];
  const areaButtons = [...root.querySelectorAll<HTMLButtonElement>("[data-area]")];
  const screen = $<HTMLSelectElement>("[data-screen]");
  const audio = $<HTMLSelectElement>("[data-audio]");
  const pick = $<HTMLButtonElement>("[data-pick]");
  const regionSize = $("[data-region-size]");
  const start = $<HTMLButtonElement>("[data-start]");
  const stop = $<HTMLButtonElement>("[data-stop]");
  const pause = $<HTMLButtonElement>("[data-pause]");
  const save = $<HTMLButtonElement>("[data-save]");
  const del = $<HTMLButtonElement>("[data-delete]");
  const refresh = $<HTMLButtonElement>("[data-refresh]");
  const retry = $<HTMLButtonElement>("[data-retry]");
  const recheck = $<HTMLButtonElement>("[data-recheck]");
  const message = $(".recording-status");
  const clock = $<HTMLOutputElement>(".recording-clock");
  const inputHint = $(".recording-input-hint");
  const stateLabel = $("[data-state]");
  let region: Rect | null = null;
  let choice: Choice = { mode: "video", monitor: "", audio: "", area: "full" };
  let disposed = false,
    loadingSources = false,
    statusReady = false,
    polling = false,
    lastFailed: "start" | "other" = "other";
  let operation: Operation | null = null,
    sources: Sources | null = null,
    feedback: Feedback | null = null,
    actionError: string | null = null;
  let status: Status = {
    recording: false,
    paused: false,
    pendingPath: null,
    elapsedSeconds: 0,
    error: null,
  };
  const native = isTauri();
  const say = (text: string, tone: Feedback["tone"] = "neutral") => {
    feedback = { text, tone };
  };
  const fail = (e: unknown, kind: "start" | "other" = "other") => {
    actionError = String(e);
    lastFailed = kind;
  };

  function readChoice() {
    choice = { mode: choice.mode, monitor: screen.value, audio: audio.value, area: choice.area, region };
  }
  function fillSources() {
    if (!sources) return;
    screen.replaceChildren(
      ...sources.monitors.map(
        (m) => new Option(`${m.name} (${m.width} × ${m.height})`, String(m.id)),
      ),
    );
    if (!sources.monitors.length) screen.add(new Option(t("rec.noScreens"), ""));
    audio.replaceChildren(
      ...(choice.mode === "video"
        ? [new Option(t("rec.noAudio"), "")]
        : sources.audioDevices.length ? [] : [new Option(t("rec.noAudioInputs"), "")]),
      ...sources.audioDevices.map((d) => new Option(d, d)),
    );
    screen.value = choice.monitor;
    audio.value = choice.audio;
  }
  function applyChoice(next: Choice) {
    choice = next;
    fillSources();
    region = choice.area === "selected" ? (choice.region ?? null) : null;
    storeChoice(choice);
  }

  function render() {
    if (disposed) return;
    const pending = !!status.pendingPath;
    const activeOperation = operation ?? status.transition;
    const starting = activeOperation === "starting";
    const busy = !!activeOperation;
    const locked = busy || status.recording || pending;
    const audioOnly = choice.mode === "audio";
    const unavailable = !!sources && !sources.available;
    const monitor = sources?.monitors.find((item) => String(item.id) === screen.value);
    const size = region && monitor ? regionPixelSize(region, monitor.scaleFactor ?? 1, monitor) : null;
    root.dataset.mode = choice.mode;
    root.dataset.paused = String(status.recording && status.paused);
    root.dataset.state = activeOperation ?? (status.recording ? "recording" : pending ? "pending" : "idle");
    root.setAttribute("aria-busy", String(busy || loadingSources));
    for (const b of modeButtons) {
      b.setAttribute("aria-pressed", String(b.dataset.mode === choice.mode));
      b.disabled = locked || loadingSources;
    }
    for (const b of areaButtons) {
      b.setAttribute("aria-pressed", String(b.dataset.area === choice.area));
      b.disabled = locked || loadingSources || !sources?.available || !monitor;
    }
    screen.disabled = locked || loadingSources || !sources?.available || !monitor;
    audio.disabled = locked || loadingSources || !sources?.available || !sources.audioDevices.length;
    $("[data-screen-label]").hidden = audioOnly;
    $("[data-region-label]").hidden = audioOnly;
    $("[data-region-tools]").hidden = choice.area !== "selected";
    pick.disabled = locked || loadingSources || !sources?.available || !monitor;
    pick.textContent = operation === "picking" ? t("rec.pickingArea") : size ? t("rec.changeArea") : t("rec.pickArea");
    regionSize.textContent = size ? `${size.width} × ${size.height} px` : "";
    const needArea = !audioOnly && choice.area === "selected" && !size;
    const missingAudio = audioOnly && !audio.value;
    start.disabled =
      locked ||
      loadingSources ||
      !statusReady ||
      !sources?.available ||
      (audioOnly ? missingAudio : !screen.value || needArea);
    start.classList.toggle("is-starting", starting);
    $("[data-start-label]").textContent = starting ? t("rec.starting") : t("rec.start");
    $("[data-controls]").hidden = pending || status.recording;
    $("[data-live]").hidden = !status.recording;
    stop.disabled = busy;
    pause.disabled = busy;
    $("[data-pause-label]").textContent =
      activeOperation === "pausing"
        ? t("rec.pausing")
        : activeOperation === "resuming"
          ? t("rec.resuming")
          : status.paused
            ? t("rec.resume")
            : t("rec.pause");
    $("[data-stop-label]").textContent = activeOperation === "stopping" ? t("rec.stopping") : t("rec.stop");
    $("[data-pending]").hidden = !pending;
    $("[data-pending-name]").textContent =
      status.pendingName ?? status.pendingPath?.split(/[\\/]/).pop() ?? "";
    $("[data-pending-meta]").textContent = pendingMeta(status);
    save.disabled = !!operation;
    del.disabled = !!operation;
    $("[data-save-label]").textContent =
      operation === "saving" ? t("rec.savingFile") : t("rec.saveFile");
    $("[data-delete-label]").textContent =
      operation === "deleting" ? t("rec.deleting") : t("rec.delete");
    refresh.disabled = !native || locked || loadingSources;
    refresh.hidden = pending || status.recording;
    $("[data-refresh-label]").textContent = loadingSources ? t("rec.refreshing") : t("rec.refresh");
    const operationLabels = {
      starting: "rec.state.starting",
      stopping: "rec.state.stopping",
      pausing: "rec.pausing",
      resuming: "rec.resuming",
      saving: "rec.state.saving",
      deleting: "rec.deleting",
      picking: "rec.pickingArea",
    } as const;
    if (activeOperation) stateLabel.textContent = t(operationLabels[activeOperation]);
    else if (status.recording) stateLabel.textContent = t(status.paused ? "rec.state.paused" : "rec.state.recording");
    else if (pending) stateLabel.textContent = t("rec.pendingTitle");
    else if (!native) stateLabel.textContent = t("rec.state.desktopOnly");
    else if (!statusReady || loadingSources) stateLabel.textContent = t("rec.state.preparing");
    else if (unavailable) stateLabel.textContent = t("rec.state.unavailable");
    else stateLabel.textContent = t("rec.state.ready");
    clock.textContent = elapsedLabel(status.elapsedSeconds);
    clock.hidden = !status.recording;
    // Errors persist until the next action; unavailable sources get their own help box.
    const shownError = actionError ?? status.error;
    const ffmpegMissing = unavailable && /ffmpeg/i.test(sources?.message ?? "");
    $("[data-error]").hidden = !shownError;
    $("[data-error-title]").textContent = t("rec.errorTitle");
    $("[data-error-text]").textContent = shownError ?? "";
    retry.disabled = busy || loadingSources;
    $("[data-ffmpeg]").hidden = !unavailable || pending || status.recording;
    $("[data-ffmpeg-title]").textContent = ffmpegMissing
      ? t("rec.ffmpegTitle")
      : t("rec.sourcesTitle");
    $("[data-ffmpeg-body]").textContent = ffmpegMissing
      ? t("rec.ffmpegBody")
      : (sources?.message ?? "");
    $("[data-ffmpeg-commands]").hidden = !ffmpegMissing;
    recheck.disabled = loadingSources;
    recheck.textContent = loadingSources ? t("rec.rechecking") : t("rec.recheck");
    const noInputs = !!sources && !sources.audioDevices.length;
    inputHint.textContent = loadingSources
      ? t("rec.hint.checking")
      : needArea
        ? t("rec.hint.pickArea")
        : sources?.audioMessage
          ? t("rec.hint.audioRefresh", { error: sources.audioMessage })
          : audioOnly && !audio.value
          ? noInputs
            ? t("rec.hint.noInputs")
            : t("rec.hint.pickInput")
          : !audioOnly && !audio.value
            ? t("rec.hint.silent")
            : "";
    inputHint.hidden = !inputHint.textContent || unavailable;
    audio.setAttribute("aria-invalid", String(missingAudio && !loadingSources));
    $(".recording-help").hidden = !!sources && !sources.audioDevices.length;
    message.textContent = feedback?.text ?? "";
    message.dataset.tone = feedback?.tone ?? "neutral";
    message.hidden = !feedback?.text;
  }

  async function sync() {
    if (polling || disposed) return;
    polling = true;
    try {
      const next = await invoke<Status>("recording_status");
      if (disposed) return;
      status = next;
      statusReady = true;
      if (next.pendingPath) {
        const recordedMode: Mode = /\.wav$/i.test(next.pendingPath) ? "audio" : "video";
        if (choice.mode !== recordedMode) choice = { ...choice, mode: recordedMode };
      }
      render();
    } catch (e) {
      if (!disposed) {
        fail(e);
        render();
      }
    } finally {
      polling = false;
    }
  }

  async function load() {
    if (loadingSources || operation || status.recording || status.transition) return;
    loadingSources = true;
    render();
    try {
      const next = await invoke<Sources>("recording_sources");
      if (disposed) return;
      // First load restores from storage; later loads keep what is currently chosen.
      const basis = sources ? choice : loadStoredChoice();
      sources = next;
      applyChoice(resolveChoice(basis, next));
      if (next.available) actionError = null;
      if (next.available && !next.monitors.length && choice.mode === "video")
        say(t("rec.noScreensRefresh"), "error");
      else feedback = null;
    } catch (e) {
      if (!disposed) fail(e);
    } finally {
      loadingSources = false;
      render();
    }
  }

  async function action(kind: Operation, work: () => Promise<void>) {
    if (operation || status.transition) return;
    const focusWasInside = root.contains(document.activeElement);
    operation = kind;
    feedback = null;
    actionError = null;
    render();
    try {
      await work();
    } catch (e) {
      if (!disposed) fail(e, kind === "starting" ? "start" : "other");
    } finally {
      await sync();
      operation = null;
      render();
      if (!disposed) {
        const target = status.recording ? stop : status.pendingPath ? save : start;
        if (
          focusWasInside &&
          (root.contains(document.activeElement) || document.activeElement === document.body) &&
          !target.disabled
        )
          target.focus({ preventScroll: true });
      }
    }
  }

  start.onclick = () =>
    void action("starting", async () => {
      readChoice();
      storeChoice(choice);
      await invoke("start_recording", {
        options: {
          mode: choice.mode,
          monitorId: screen.value ? Number(screen.value) : null,
          audioDevice: audio.value || null,
          region: choice.mode === "video" && choice.area === "selected" ? region : null,
        },
      });
      if (!disposed) say(t("rec.started"));
    });
  stop.onclick = () =>
    void action("stopping", async () => {
      await invoke("stop_recording");
      if (!disposed) say(t("rec.stoppedSave"), "success");
    });
  pause.onclick = () =>
    void action(status.paused ? "resuming" : "pausing", async () => {
      await invoke(status.paused ? "resume_recording" : "pause_recording");
    });
  save.onclick = () =>
    void action("saving", async () => {
      const path = await invoke<string | null>("save_recording");
      if (!disposed)
        say(
          path ? t("rec.savedTo", { path }) : t("rec.saveCancelled"),
          path ? "success" : "neutral",
        );
    });
  del.onclick = () => {
    if (!confirm(t("rec.deleteConfirm"))) return;
    void action("deleting", async () => {
      await invoke("discard_recording");
      if (!disposed) say(t("rec.deleted"), "success");
    });
  };
  refresh.onclick = () => void load();
  recheck.onclick = () => void load();
  retry.onclick = () => {
    const again = lastFailed === "start" && !!actionError;
    actionError = null;
    render();
    if (again && !start.disabled) start.click();
    else void load();
  };
  for (const b of modeButtons)
    b.onclick = () => {
      if (b.disabled || choice.mode === b.dataset.mode) return;
      feedback = null;
      readChoice();
      choice = { ...choice, mode: b.dataset.mode as Mode };
      if (sources) applyChoice(resolveChoice(choice, sources));
      else storeChoice(choice);
      render();
    };
  for (const b of areaButtons)
    b.onclick = () => {
      if (b.disabled || choice.area === b.dataset.area) return;
      region = null;
      choice = { ...choice, area: b.dataset.area as Area, region: null };
      storeChoice(choice);
      render();
      if (choice.area === "selected") pick.click();
    };
  audio.onchange = () => {
    readChoice();
    storeChoice(choice);
    render();
  };
  screen.onchange = () => {
    region = null;
    readChoice();
    storeChoice(choice);
    render();
  };
  pick.onclick = async () => {
    if (pick.disabled || !screen.value) return;
    operation = "picking";
    actionError = null;
    feedback = null;
    render();
    let picked = false;
    try {
      const selected = await invoke<Rect | null>("open_recording_region", {
        monitorId: Number(screen.value),
      });
      if (selected && !disposed) {
        region = selected;
        readChoice();
        storeChoice(choice);
        picked = true;
      }
    } catch (error) {
      if (!disposed) fail(error);
    } finally {
      operation = null;
      render();
      if (!disposed && (document.activeElement === document.body || root.contains(document.activeElement))) {
        (picked && !start.disabled ? start : pick).focus({ preventScroll: true });
      }
    }
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  if (native) {
    void sync();
    void load();
    timer = setInterval(() => void sync(), 1000);
  } else {
    screen.replaceChildren(new Option(t("rec.screenDesktopOnly"), ""));
    say(t("rec.desktopOnlyNote"));
  }
  render();
  return () => {
    disposed = true;
    if (timer) clearInterval(timer);
  };
}
