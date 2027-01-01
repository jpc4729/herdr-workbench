// The virtual list of the branch step, and the actions that stay below a long list.
import { div } from "gpui-kit";
import { Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { DIALOG_ROW, zoom } from "../../../shared/ui/look.js";
import { SECTION_HEIGHT, hasActions, lineAt, listLines, rowKey } from "../model/rows.js";
import { ACTIONS_LANE, ROW_PAD, sectionHeader } from "./rows.js";

/** @import { Context, Element, MouseButtonEvent, MouseMoveEvent } from "gpui-kit" */
/** @import { ListLine, Row } from "../model/rows.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */

// Window px of an event position or bounds in the px a script writes, as
// sizes and scroll offsets are.
/** @param {number} px */
const scriptPx = (px) => px / zoom();

/** In px: between a list and its actions, with the line. */
const DIVIDER = 9;
/** In px: the actions below a list. @param {number} count */
export const actionsHeight = (count) => DIVIDER + count * DIALOG_ROW;
/** Whether they stay in view and leave a full row above them. @param {number} count @param {number} height */
export const pinsActions = (count, height) => height >= actionsHeight(count) + DIALOG_ROW;
/** @param {Element[]} rows @param {Theme} t */
export const pinnedActions = (rows, t) => v_flex().flex_none().mt(4).pt(4).border_t_1().border_color(t.border).role("list_box").accessibility_label("Actions").children(rows);

// Keep line numbers for the cursor until the rows or the pinning change.
/** @param {Row[]} rows @param {boolean} pin @param {boolean} scrollWarning */
function branchLayout(rows, pin, scrollWarning) {
  const lines = listLines(rows);
  if (scrollWarning) lines.unshift({ warning: true });
  if (!pin) rows.forEach((row, at) => { if (row.action) lines.push({ at }); });
  /** @type {number[]} */
  const positions = [];
  const sizes = lines.map((line, i) => {
    if (line.header) return SECTION_HEIGHT;
    if (line.warning) return DIALOG_ROW;
    positions[line.at] = i;
    return DIALOG_ROW;
  });
  const height = Math.min(11 * DIALOG_ROW, sizes.reduce((sum, size) => sum + size, 0));
  const pinned = [];
  for (let i = positions.length; i < rows.length; i++) pinned.push(i);
  return { rows, lines, sizes, height, positions, pinned, pin, scrollWarning };
}

// The virtual list of the branch step: where its lines are, its scroll, and the row whose "…" shows.
export class BranchList {
  scroll = VirtualListScrollHandle.new();
  /** @type {ReturnType<typeof branchLayout> | null} */
  layout = null;
  /** @type {number | null} */
  hovered = null; // the row under the pointer, in every step, for its button
  laneHit = false; // the last press was on a row's "…"

  // Lays `rows` out for a list of `height` px, with or without a `note` above them.
  /** @param {Row[]} rows @param {number} height @param {boolean} note */
  arrange(rows, height, note) {
    // Leave a full row above the divider and the one or two actions.
    const actions = rows[rows.length - 2]?.action ? 2 : 1;
    const pin = pinsActions(actions, height - (note ? DIALOG_ROW : 0));
    const scrollWarning = note && height < 2 * DIALOG_ROW;
    if (this.layout?.rows !== rows || this.layout.pin !== pin || this.layout.scrollWarning !== scrollWarning) this.layout = branchLayout(rows, pin, scrollWarning);
    return this.layout;
  }

  // Draws the lines that `arrange` laid out, with `note` above them. `row(id, i)` draws the row `i`,
  // `rows()` gives the popup's rows now, and `choose(i, cx)` and `openActions(i, cx)` run one.
  // Repos can have thousands of remote branches. Only build the visible
  // lines of the list. Shrink the list before its pinned actions.
  /**
   * @param {{
   *   rows: () => Row[], label: string, row: (id: string, i: number) => Element,
   *   choose: (i: number, cx: Context) => void, openActions: (i: number, cx: Context) => void,
   * }} popup
   * @param {Element} note @param {Theme} t
   */
  draw({ rows: current, label, row, choose, openActions }, note, t) {
    const rows = current();
    const { lines, sizes, height, pinned, scrollWarning } = this.layout;
    // A popup sizes to its content. The virtual list needs a definite height.
    const listHeight = height + (note && !scrollWarning ? DIALOG_ROW : 0);
    /** @param {ListLine} l */
    const key = (l) => l.warning ? "warning" : l.header ? `h:${l.header}` : rowKey(rows[l.at]);
    /** @param {string} id */
    const at = (id) => (current() === rows ? rows.findIndex((r) => rowKey(r) === id) : -1);
    const list = v_virtual_list("rs-branches", lines.length, sizes, (i) => key(lines[i]),
      ({ start, end }) => lines.slice(start, end).map((l) => {
        if (l.warning) return note;
        return l.header ? sectionHeader(key(l), l.header, t) : row(key(l), l.at);
      }))
      .size_full().track_scroll(this.scroll)
      .on_item_click((id, cx) => {
        const i = at(id);
        if (i < 0) return;
        if (this.laneHit && hasActions(rows[i])) openActions(i, cx);
        else choose(i, cx);
      })
      .on_item_secondary_click((id, _e, cx) => {
        const i = at(id);
        if (i >= 0) openActions(i, cx);
      });
    const actions = pinned.map((i) => {
      const r = rows[i];
      return row(`rs-${rowKey(r)}`, i)
        .on_click((_e, cx) => { if (current()[i] === r) choose(i, cx); });
    });
    return v_flex().flex_initial().min_h(0)
      .child(v_flex().h(listHeight).min_h(0)
        .when(Boolean(note) && !scrollWarning, (el) => el.child(note))
        .child(div().id("rs-branch-area").relative().flex_1().min_h(0).role("list_box").accessibility_label(label)
          .on_mouse_move((e, cx) => this.trackHover(e, sizes, lines, cx))
          .on_hover((inside, cx) => { if (!inside) this.trackHover(null, sizes, lines, cx); })
          .on_mouse_down("left", (e) => { this.laneHit = this.onActionsLane(e); })
          .child(list).child(Scrollbar.vertical("rs-branches").absolute().inset_0().mode("always"))))
      .when(actions.length > 0, (el) => el.child(pinnedActions(actions, t)));
  }

  // Whether the press `e` in the branch list is on a row's actions lane.
  /** @param {MouseButtonEvent} e */
  onActionsLane(e) {
    return e.local_position != null && e.bounds != null && scriptPx(e.local_position.x) >= scriptPx(e.bounds.width) - ROW_PAD - ACTIONS_LANE;
  }

  // Keeps the branch row under the pointer `e` (null when it left the list),
  // whose "…" shows, from the list's `lines` of `sizes` and its scroll.
  /** @param {MouseMoveEvent | null} e @param {number[]} sizes @param {ListLine[]} lines @param {Context} cx */
  trackHover(e, sizes, lines, cx) {
    const line = e?.local_position ? lines[lineAt(sizes, scriptPx(e.local_position.y) + this.scroll.offset().y)] : null;
    this.hover(line?.at ?? null, cx);
  }

  /** The pointer is on no row of a new list, until it moves. */
  leave() {
    this.hovered = null;
  }

  /** @param {number | null} row @param {Context} cx */
  hover(row, cx) {
    if (row === this.hovered) return;
    this.hovered = row;
    cx.notify();
  }
}
