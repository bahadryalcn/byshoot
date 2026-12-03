import type { Tool } from "./drawing";

/** Drawing choices the capture editor keeps between captures. */
export interface EditorPrefs {
  color: string;
  /** Last width per tool; "select" holds the width for tools not yet adjusted. */
  widths: Partial<Record<Tool, number>>;
}

export const EDITOR_PREFS_KEY = "byshoot.editor.prefs";
export const DEFAULT_COLOR = "#fa5f55";
export const DEFAULT_WIDTH = 4;
export const MIN_WIDTH = 1;
export const MAX_WIDTH = 12;

const TOOLS: readonly Tool[] = [
  "select",
  "pen",
  "highlight",
  "arrow",
  "rectangle",
  "ellipse",
  "text",
  "marker",
  "pixelate",
];

/** Turn stored (possibly stale or corrupt) data into valid preferences. */
export function resolveEditorPrefs(stored: unknown): EditorPrefs {
  const raw = (stored && typeof stored === "object" ? stored : {}) as Record<
    string,
    unknown
  >;
  const color =
    typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color)
      ? raw.color.toLowerCase()
      : DEFAULT_COLOR;
  const widths: EditorPrefs["widths"] = {};
  const rawWidths = (
    raw.widths && typeof raw.widths === "object" ? raw.widths : {}
  ) as Record<string, unknown>;
  for (const tool of TOOLS) {
    const value = rawWidths[tool];
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= MIN_WIDTH &&
      value <= MAX_WIDTH
    )
      widths[tool] = value;
  }
  return { color, widths };
}

/** Width to use for `tool`: its own last width, else the shared one, else the default. */
export function widthFor(prefs: EditorPrefs, tool: Tool): number {
  return prefs.widths[tool] ?? prefs.widths.select ?? DEFAULT_WIDTH;
}

export function loadEditorPrefs(): EditorPrefs {
  try {
    return resolveEditorPrefs(
      JSON.parse(localStorage.getItem(EDITOR_PREFS_KEY) ?? "null"),
    );
  } catch {
    return resolveEditorPrefs(null);
  }
}

export function saveEditorPrefs(prefs: EditorPrefs): void {
  try {
    localStorage.setItem(EDITOR_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable: choices are simply not remembered */
  }
}
