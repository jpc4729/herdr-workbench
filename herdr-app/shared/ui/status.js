// SVG paths are relative to the Herdr home.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { spacesIcon } from "../paths.js";
import { stateWords } from "../sessions/live.js";
import { spinner } from "./icon.js";
import { SMALL } from "./look.js";

/** @import { Program, Status } from "herdr" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */

/** `failed` is a worker that ended with an error. @typedef {Status | "failed"} State */

const GLYPHS = { blocked: "message-square-warning", done: "circle-check", working: "activity", idle: "moon", failed: "circle-x" };
/** @type {Record<"dark" | "light", Record<State, import("gpui-kit").Color>>} */
const COLORS = {
  dark: { blocked: "#F48771", done: "#73C991", working: "#BD93F9", idle: "#A6A7AA", failed: "#F48771" },
  light: { blocked: "#AD0707", done: "#587C0C", working: "#7A3FC4", idle: "#606060", failed: "#AD0707" },
};
const colors = () => COLORS[settings().dark ? "dark" : "light"];

/** @param {string} name @param {number} [size] */
export const symbol = (name, size = 12) => svg(spacesIcon(name)).size(size).flex_none();

/** @param {State | null} status @param {string} [fallback] */
export const stateIcon = (status, fallback = "circle-help") =>
  symbol(GLYPHS[status] ?? fallback).text_color(colors()[status] ?? colors().idle);

// Herdr supplies either a tintable glyph or a full-color picture. Keep titles aligned without an icon.
/** @param {Program} program @param {import("gpui-kit").Color} tint @param {number} [size] */
export function logo(program, tint, size = 13) {
  if (!program?.icon) return div().w(size).flex_none();
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(tint) : image(program.icon).size(size).flex_none();
}

// A narrower sidebar keeps the name of a worker in place of its note.
export const NOTE_WIDTH = 250;

/** The state of an agent on its tab or in its pane, or null if it says nothing new. `ink` is for the background of a program, and with `words` an agent that waits says so. @param {string} id @param {Status | null} status @param {{ ink?: import("gpui-kit").Color, words?: boolean }} [more] */
export function stateMark(id, status, { ink = colors()[status], words = false } = {}) {
  if (!status || status === "idle") return null;
  const about = stateWords(status), mark = h_flex().id(id).role("image").accessibility_label(about).tooltip(about).flex_none().items_center();
  if (words && status === "blocked") return mark.h(18).px(6).rounded(4).bg(`${ink}26`).text_size(SMALL).font_semibold().text_color(ink).child(about);
  return mark.child(status === "working" ? spinner(ink) : symbol(GLYPHS[status]).text_color(ink));
}

/** @param {number} count */
export const number = (count) => div().flex_none().min_w(9).text_center().text_size(12)
  .text_color(/** @type {Palette} */ (theme()).foreground).child(count > 99 ? "99+" : String(count));

/** A number with commas. The engine of Herdr has no locales, so there toLocaleString() gives the bare digits. @param {number} n */
export const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** @param {number} n @param {string} noun */
export const total = (n, noun) => `${thousands(n)} ${noun}${n === 1 ? "" : "s"}`;
