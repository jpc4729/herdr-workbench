// The sizes, colors and states that all views share. Text of the interface has the font of the window at TEXT px. The
// font of the terminal is only for what comes from it: code, commands, output, prompts and results.
import { settings } from "herdr";

/** @import { Color, NativeElement } from "gpui-kit" */
/** @typedef {Record<string, Color>} Theme */

export const CLEAR = "#00000000";
/** In px: the text, and the second text of a row, a badge or a hint. */
export const TEXT = 13, SMALL = 12;
/** In px: from the edge, of the mark, and between it and the text. */
export const PAD = 14, MARK = 14, GAP = 8;
/** In px: a button of the bars at the two edges of the window, its icon, and the space to the next one. */
export const EDGE_BUTTON = 32, EDGE_ICON = 18, EDGE_GAP = 6;
/** In px: a line of a panel, a line of a popup or a dialog, one with a 24 px button, and one with two lines of text. */
export const PANEL_ROW = 22, DIALOG_ROW = 26, BUTTON_ROW = 28, TWO_LINES = 44;

export const font = () => String(settings().font_family ?? "JetBrains Mono");
/** How many px of the window one px of ours is. What Herdr measures is in px of the window. */
export const zoom = () => Number(settings().zoom) || 1;
/** The size of the text of the terminal. */
export const textSize = () => Number(settings().font_size) || 13;
/** Between two lines of text of the terminal, in px. */
export const lineSize = () => Math.round(textSize() * 1.5);
/** A button does not take it from what is around it. @returns {`${number}px`} */
export const lineHeight = () => `${lineSize()}px`;

/** A warning. The yellow of a terminal is too bright, and the one of VS Code reads as a green on white. @returns {Color} */
export const amber = () => settings().dark ? "#E5BA7D" : "#8A5A00";

/** The border that shows the keyboard. `rest` is the border without it. @template {NativeElement} E @param {E} el @param {Theme} t @param {Color} [rest] */
export const focusRing = (el, t, rest = CLEAR) => el.border_1().border_color(rest).focus((s) => s.border_color(t.accent));

/** The second text of a row. The gray is hard to read on the color of a selected one. @param {boolean} selected @param {Theme} t */
export const faint = (selected, t) => selected ? t.foreground : t.muted;

/** Black or white text, whichever reads better on a color that has no text color of its own. @param {Color} fill as #rgb or #rrggbb @returns {Color} */
export function inkOn(fill) {
  const hex = String(fill), wide = hex.length < 7 ? hex.replace(/[\da-f]/gi, "$&$&") : hex;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(wide.slice(at, at + 2), 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

/** A color between two of #rrggbb, with `weight` of the second. @param {Color} from @param {Color} to @param {number} weight @returns {Color} */
export const mix = (from, to, weight) => `#${[1, 3, 5].map((at) => {
  const [a, b] = [from, to].map((color) => parseInt(color.slice(at, at + 2), 16));
  return Math.round(a + (b - a) * weight).toString(16).padStart(2, "0");
}).join("")}`;

/** Each part as a sentence. @param {(string | null)[]} parts */
export const spoken = (...parts) => parts.filter(Boolean).map((part) => part.replace(/[.:]?$/, ".")).join(" ");
