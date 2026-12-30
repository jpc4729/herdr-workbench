// SVG paths are relative to the Herdr home.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { ROW_HEIGHT } from "./layout.js";
import { spacesIcon } from "./paths.js";

/** @import { Program, Status } from "herdr" */
/** @import { Machine } from "./live.js" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */

const GLYPHS = { blocked: "message-square-warning", done: "circle-check", working: "activity", idle: "moon" };
/** @type {Record<"dark" | "light", Record<Status, import("gpui-kit").Color>>} */
const COLORS = {
  dark: { blocked: "#F48771", done: "#73C991", working: "#BD93F9", idle: "#A6A7AA" },
  light: { blocked: "#AD0707", done: "#587C0C", working: "#7A3FC4", idle: "#606060" },
};
const colors = () => COLORS[settings().dark ? "dark" : "light"];

/** @param {string} name @param {number} [size] */
export const symbol = (name, size = 12) => svg(spacesIcon(name)).size(size).flex_none();

/** @param {Status | null} status @param {string} [fallback] */
export const stateIcon = (status, fallback = "circle-help") =>
  symbol(GLYPHS[status] ?? fallback).text_color(colors()[status] ?? colors().idle);

// Herdr supplies either a tintable glyph or a full-color picture. Keep titles aligned without an icon.
/** @param {Program} program @param {import("gpui-kit").Color} tint @param {number} [size] */
export function logo(program, tint, size = 13) {
  if (!program?.icon) return div().w(size).flex_none();
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(tint) : image(program.icon).size(size).flex_none();
}

/** @param {Status | null} status */
export const dot = (status) => symbol(`dot-${status ?? "unreported"}`, 12)
  .text_color(status && status !== "idle" ? colors()[status] : settings().dark ? "#8C8C8C" : colors().idle);

// A narrower sidebar keeps the name of a worker in place of its note.
export const NOTE_WIDTH = 250;

// What a worker's row says before its dot, such as "Not checked".
/** @param {string} text @param {import("gpui-kit").Color} tint */
export const note = (text, tint) => div().flex_none().text_size(11).text_color(tint).child(text);

/** @param {number} count */
export const number = (count) => div().flex_none().min_w(9).text_center().text_size(11)
  .text_color(/** @type {Palette} */ (theme()).foreground).child(count > 99 ? "99+" : String(count));

/** @param {number} n @param {string} noun */
export const total = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** @param {Machine[]} offline @param {boolean} rail @param {Palette} t @param {(index: number) => boolean} [visible] */
export function machineRows(offline, rail, t, visible) {
  return offline.map(({ name, layout }, index) => {
    const loading = layout === "loading";
    const state = loading ? "Loading" : "Unavailable";
    const tip = `${name} · ${state}`;
    const row = h_flex().id(`machine-${name}`).h(ROW_HEIGHT).flex_none().role("group").accessibility_label(tip);
    if (visible && !visible(index)) return row;
    return row.items_center().gap(5).text_size(12).tooltip(tip)
      .when(rail, (el) => el.justify_center())
      .when(!rail, (el) => el.px(6))
      .child(symbol("server").text_color(t.muted))
      .when(!rail, (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name)))
      .child(symbol(loading ? "loader" : "cloud-off").text_color(t.muted))
      .when(!rail, (el) => el.child(div().flex_none().text_color(t.muted).child(state)));
  });
}
