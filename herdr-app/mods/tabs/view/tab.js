// One tab of the row: its icon, its name, what it says about its state, and its ×.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { PREVIEW_WORD, viewIcon } from "../../../shared/sessions/live/label.js";
import { fileGlyph } from "../../../shared/ui/icons/file-icons.js";
import { RING } from "../../../shared/ui/lists/focus.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { MARK, SMALL, TEXT, inkOn, mix } from "../../../shared/ui/look.js";
import { logo, stateMark } from "../../../shared/ui/icons/status.js";
import { TAB } from "../../../shared/window/layout/tabs.js";
import { TAB_HEIGHT } from "./sizes.js";

/** @import { Color } from "gpui-kit" */
/** @import { RowFocus } from "../../../shared/ui/lists/focus.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Facts } from "../facts.js" */
/** @import { TabPointer } from "./pointer.js" */
/** @import { RowSizes } from "./sizes.js" */
/** What the row gives each of its tabs. `sheet` is the color that a program paints below the shown tab. `openMenu` opens the menu of a tab, at the pointer or below the tab.
 * @typedef {{ t: Theme, sizes: RowSizes, sheet: Color | null, pointer: TabPointer, focus: RowFocus, openMenu(id: string, at?: "pointer"): void, select(id: string): void }} Row */

const CLOSE = 12; // px of the × and of what has its place

/** The icon of what it shows, or null. @param {Pick<Facts, "file" | "lead">} facts @param {Color} ink */
export function tabIcon({ file, lead }, ink) {
  if (file) return fileGlyph(file.name);
  const view = viewIcon(lead);
  return lead?.program?.icon ? logo(lead.program, ink, MARK) : view ? icon(view, MARK).text_color(ink) : null;
}

/** Larger than the mark of a state, and in the color of an error only after a failed save. @param {Facts} facts @param {Color} ink @param {Theme} t */
const dot = ({ failed }, ink, t) => div().size(8).rounded(4).flex_none().bg(failed ? t.blocked : ink);

/** Edits that are not on disk. @param {Facts} facts @param {Color} ink @param {Theme} t */
export function unsavedMark(facts, ink, t) {
  const about = facts.failed ? "Not saved" : "Unsaved edits";
  return dot(facts, ink, t).id(`unsaved-${facts.id}`).accessibility_label(about).tooltip(about);
}

/** The full-screen program that paints its own background (black, say) fills the sheet under the shown tab: the tab takes that color too, so it still reads as part of the sheet. @param {Facts | undefined} shown @returns {Color | null} */
export function sheetColor(shown) {
  const { inside = [] } = shown ?? {};
  return /** @type {Color | null} */ ((inside.find((p) => p.zoomed) ?? (inside.length === 1 ? inside[0] : null))?.program_background ?? null);
}

// VS Code's way: the dot, the pin or the mark of all spaces has the place of the ×, which comes back under the pointer. Each tab keeps that place, so that no tab moves.
/** @param {Facts} facts @param {Row} row @param {Color} ink */
function closeButton(facts, { t, sheet, pointer }, ink) {
  const { id, tab, pin, unsaved, everywhere } = facts, mark = pin ? ICON.pin : everywhere ? ICON.spaces : null, over = pointer.overClose === id, dim = sheet && tab.active ? mix(sheet, inkOn(sheet), 0.78) : t.dim;
  const place = () => div().size(CLOSE).flex_none().flex().items_center().justify_center();
  if (!tab.active && pointer.over !== id) return place().when(unsaved, (el) => el.child(unsavedMark(facts, ink, t))).when(Boolean(mark) && !unsaved, (el) => el.child(icon(mark).text_color(dim)));
  const about = pin ? "Unpin tab" : "Close tab";
  return div().id(`close-${id}`).flex_none().text_color(dim).hover((s) => s.text_color(ink))
    .accessibility_label(!pin && unsaved ? `${about}, unsaved edits` : about).tooltip(!pin && unsaved ? `${about} (unsaved edits)` : about)
    .on_hover((over, cx) => { pointer.overClose = over ? id : null; if (unsaved) cx.notify(); })
    .on_mouse_down("left", (_e, cx) => { pointer.closing = true; cx.stop_propagation(); })
    .on_click((_e, cx) => pointer.close(facts, cx))
    .child(unsaved && !over ? place().child(dot(facts, ink, t)) : icon(pin ? ICON.pin : ICON.close));
}

/** What a size adds here, tabsWidth in shared/window/layout/tabs.js counts too. @param {Facts} facts @param {Row} row @param {boolean} stop whether Tab reaches it */
export function drawTab(facts, row, stop) {
  const { id, tab, name, note, preview, unsaved, tip, spoken } = facts, { t, sizes, pointer, focus } = row;
  const { active } = tab, sheet = active ? row.sheet : null, plain = !sheet, ink = sheet ? inkOn(sheet) : active ? t.strong ?? t.foreground : t.muted;
  const squeeze = active && sizes.narrow, tight = active && sizes.tight, gray = sheet ? ink : t.muted, feet = active && !sizes.compact;
  const picture = tabIcon(facts, ink), state = stateMark(`tab-state-${id}`, tab.status, { ink: sheet ? ink : undefined });
  const box = h_flex().id(`tab-${id}`).h(TAB_HEIGHT).px((squeeze ? TAB.narrow : TAB.side) - RING).gap(squeeze ? TAB.narrow : TAB.gap).rounded_t(7).items_center().flex_none().text_size(TEXT)
    .when(active, (el) => el.bg(sheet ?? t.background).when(Number.isFinite(sizes.widest), (el) => el.max_w(Math.max(0, sizes.widest))))
    .role("tab").aria_selected(active).accessibility_label(spoken).tooltip(tip)
    .when(plain, (el) => el.when(pointer.marked.has(id), (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)))
    .text_color(ink)
    .on_hover((over, cx) => pointer.hover(id, over, cx))
    .on_mouse_down("left", (e, cx) => pointer.down(facts, e, cx)).on_mouse_up("left", (e, cx) => pointer.up(id, e, cx))
    .on_mouse_down("middle", (_e, cx) => pointer.middleButton(id, true, cx)).on_mouse_up("middle", (_e, cx) => pointer.middleButton(id, false, cx));
  return h_flex().id(`tab-slot-${id}`).relative().h(TAB_HEIGHT).items_start().flex_none().when(feet, (el) => el.px(TAB.foot))
    .child(focus.focusable(box, id, { activate: () => row.select(id), menu: () => row.openMenu(id), pointerMenu: (cx) => { cx.stop_propagation(); row.openMenu(id, "pointer"); } }, t).tab_stop(stop)
      .when(Boolean(picture), (el) => el.child(div().flex_none().opacity(active ? 1 : 0.6).child(picture)))
      .child(div().min_w(0).max_w(TAB.name).truncate().when(preview, (el) => el.italic()).when(facts.deleted, (el) => el.line_through()).child(name))
      .when(Boolean(note) && !tight, (el) => el.child(div().min_w(0).max_w(TAB.note).truncate().text_size(SMALL).text_color(gray).child(note)))
      .when(preview && !tight, (el) => el.child(div().flex_none().text_size(SMALL).text_color(gray).child(PREVIEW_WORD)))
      .when(!squeeze && tab.zoomed, (el) => el.child(icon(ICON.unzoom).text_color(t.accent)))
      .when(!squeeze && Boolean(state), (el) => el.child(state))
      .when(squeeze && unsaved, (el) => el.child(unsavedMark(facts, ink, t)))
      .when(!squeeze, (el) => el.child(closeButton(facts, row, ink))))
    .when(feet, (el) => el.children(["left", "right"].map((side) => {
      const foot = svg(`mods/sheet-tabs/foot-${side}.svg`).size(TAB.foot).absolute().bottom(0).text_color(sheet ?? t.background);
      return side === "left" ? foot.left(0) : foot.right(0);
    })));
}
