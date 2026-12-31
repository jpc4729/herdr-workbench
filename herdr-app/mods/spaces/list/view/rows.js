// What the rows of Spaces and Sessions share: their first and last column, their buttons and their menu.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { countParts } from "./checkout.js";
import { countTip } from "../../git/actions.js";
import { iconButton } from "../../../../shared/ui/controls/button.js";
import { ICON, chevron } from "../../../../shared/ui/icon.js";
import { PANEL_ROW, SMALL, amber, faint } from "../../../../shared/ui/look.js";
import { LAST, more, noMore, rowStop, reaches } from "../../../../shared/ui/lists/session-row.js";
import { logo, stateIcon, symbol } from "../../../../shared/ui/icons/status.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Git } from "../../git/checkout/commands.js" */
/** @import { Row } from "../model.js" */
/** @import { Pick } from "../sessions/picked.js" */
/** @import { HistoryScope } from "../sessions/sessions.js" */
/** @import { RowFocus, RowKeys } from "../../../../shared/ui/lists/focus.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { RowMenu as Menu } from "../../../../shared/ui/lists/session-row.js" */
/** @typedef {import("../../main.js").default} View */
/** @typedef {(cx: Context) => void} RowAction */
/** `path` is the checkout whose stash the menu needs, and `history` says which closed sessions it lists. @typedef {Menu & { path?: string | null, history?: HistoryScope | null }} RowMenu */

/** In px: a chevron and its gap, so that the text of a row starts below that of its parent. */
const LEVEL = 17, ARROW = 11;
/** @param {number} depth */
export const pad = (depth) => 6 + LEVEL * depth;

// Native lazy lists forbid handlers. Leave one cheap keyboard target for each row off the screen, so that native Tab
// order and scroll_to_item indices never change.
/** @param {RowFocus} focus @param {string} id @param {string} label @param {RowKeys} keys */
export function offscreen(focus, id, label, keys, height = PANEL_ROW) {
  const row = div().id(id).h(height).flex_none().role("button").accessibility_label(label);
  return focus.tabStop(row, focus.handle(id), focus.picks(id, keys));
}

/** Folds or unfolds a row. Its 19 px target takes 4 px of what is at each side of the icon. @param {string} id @param {boolean} folded @param {RowAction} fold @param {Theme} t */
export function foldButton(id, folded, fold, t) {
  const about = folded ? "Unfold" : "Fold";
  return div().id(`fold-${id}`).w(ARROW + 8).h(LAST).mx(-4).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(t.dim).hover((s) => s.text_color(t.foreground)).role("button").tooltip(about).accessibility_label(about)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); fold(cx); })
    .child(chevron(!folded, ARROW));
}
/** The column of the arrow, for a row that has nothing to fold. */
export const noFold = () => div().w(ARROW).flex_none();

/** Says that tracked files have changes. @param {string} id @param {boolean} selected @param {Theme} t */
export const changesDot = (id, selected, t) => h_flex().id(`changes-${id}`).size(12).flex_none().items_center().justify_center()
  .tooltip("Uncommitted changes to tracked files").child(div().size(6).rounded_full().bg(faint(selected, t)));

/** The commits to push and to pull. @param {string} id @param {Git} git @param {boolean} selected @param {Theme} t */
export const countChip = (id, git, selected, t) => h_flex().id(`git-${id}`).h(LAST).flex_initial().min_w(0).overflow_hidden().gap(3).items_center().text_size(SMALL)
  .tooltip(countTip(git)).text_color(faint(selected, t)).children(countParts(git).map((part) => div().child(part)));

/** @param {string} id @param {string} about @param {RowAction} press @param {Theme} t */
export const alertButton = (id, about, press, t) => iconButton({ id, icon: ICON.warning, about, size: LAST, glyph: 12, inRow: true, press }, t).text_color(amber());

/** The icon of a row without a state. @param {Row} row */
export function unreported(row) {
  if (!row.kids || row.program?.agent) return "circle-help";
  return row.terminal ? "square-terminal" : "panels-top-left";
}

/** The first columns of a session: its state and its logo. A shell reports no state, so it has only its logo. @param {Row} x @param {Theme} t @returns {{ state: Element, tool: Element | null }} */
export function marks(x, t) {
  const fallback = unreported(x), tint = faint(x.selected, t);
  if (!x.status && fallback === "square-terminal" && x.program?.icon) return { state: logo(x.program, tint), tool: null };
  return { state: stateIcon(x.failed ? "failed" : x.status, fallback), tool: logo(x.program, tint) };
}

/** A sub-agent below its parent. @param {Theme} t */
export const childMark = (t) => symbol("corner-down-right", 13).text_color(t.muted);

/** @param {View} view @param {string} id @param {{ about: string, press: RowAction }} button @param {Theme} t */
export const addButton = (view, id, { about, press }, t) =>
  rowStop(view, "new", id, iconButton({ id: `new-${id}`, icon: ICON.add, about, size: LAST, glyph: 12, inRow: true, press }, t));

/**
 * The last column of a session: “…” while the pointer, the keyboard or the open menu is on the row. While the checkboxes of all rows show, a row that nobody
 * points at has its state there.
 * @param {View} view @param {string} id @param {RowMenu | null} menu @param {Pick | null} pick @param {Element | null} state @param {Theme} t
 */
export function lastColumn(view, id, menu, pick, state, t) {
  if (menu && reaches(view, id)) return more(view, id, menu, t);
  return pick?.shown ? h_flex().size(LAST).flex_none().items_center().justify_center().child(state) : noMore();
}
