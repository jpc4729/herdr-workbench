// The checkboxes of the sessions, and the bar below the list with what it does with all that are checked: start a new
// session from them, copy their IDs and close them.
import { h_flex, v_flex, Button } from "gpui-base";
import { div } from "gpui-kit";
import { ICON, chromeIcon, icon as drawIcon } from "../../../../shared/ui/icon.js";
import { SMALL, TEXT, focusRing } from "../../../../shared/ui/look.js";
import { reaches } from "../../../../shared/sessions/live/session-row.js";
import { LAST } from "../../../../shared/ui/controls/button.js";
import { total } from "../../../../shared/words.js";
import { pickable, pickableIn } from "../../model/places.js";
import { askToClose } from "../../state/closing.js";
import { sidebar } from "../../state/sidebar.js";
import { combine, copyIds } from "../state/picked.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Entry, Place, Row } from "../../model/sidebar.js" */
/** @import { List } from "./list.js" */
/** @import { RowAction } from "./rows.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** The checkbox of a row. It takes the place of the state icon while it is `shown`. @typedef {{ on: boolean, shown: boolean, toggle: (cx: Context, through?: boolean) => void }} Pick */

/** The checkbox of the row `id`, or null for one that has none. All rows show theirs while a session is checked. @param {List} view @param {string} id @param {Row} x @param {Place} place @returns {Pick | null} */
export function pickOf(view, id, x, place) {
  if (!pickable(x, place)) return null;
  const { terminals } = view.picked;
  return {
    on: terminals.has(x.terminal),
    shown: terminals.size > 0 || reaches(view, id),
    toggle: (cx, through = false) => {
      if (!terminals.size) view.chosen.cover(id);
      view.picked.toggle(x.terminal, through);
      cx.notify();
    },
  };
}

/** @param {List} view @param {Context} cx */
export function clearPicked({ picked }, cx) {
  picked.clear();
  cx.notify();
}

// What the bar does with the checked sessions, as they are at the click. They stay checked, so that a new session can
// start from them before they close.
/** @param {List} view */
export function pickedActions(view) {
  /** @param {(picked: Entry[], cx: Context) => void} act @returns {RowAction} */
  const each = (act) => (cx) => {
    const picked = view.picked.among(pickableIn(sidebar(view.startData.pins).items));
    if (picked.length) act(picked, cx);
    cx.notify();
  };
  return {
    start: each((picked, cx) => { cx.spawn(() => combine(picked, (props) => view.openStart(props))); }),
    copy: each((picked, cx) => { cx.spawn((cx) => copyIds(picked, cx)); }),
    close: each((picked) => { view.focus.overlayOpening(); askToClose(picked); }),
    clear: (/** @type {Context} */ cx) => clearPicked(view, cx),
    // The bar goes away with the keyboard in it, so the list takes that.
    leave: (/** @type {Context} */ cx) => { clearPicked(view, cx); view.focusCommand(); },
  };
}

/** @param {Pick} pick @param {string} id @param {string} title @param {Theme} t */
export function pickBox({ on, toggle }, id, title, t) {
  return h_flex().id(`pick-${id}`).size(LAST).flex_none().items_center().justify_center().cursor_pointer()
    .role("check_box").aria_selected(on).tooltip(on ? "Clear" : "Select. Shift-click selects all up to here")
    .accessibility_label(`${title}, ${on ? "selected" : "not selected"}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); toggle(cx, Boolean(e?.modifiers?.shift)); })
    .child(h_flex().size(14).flex_none().items_center().justify_center().rounded(3).border_1().border_color(on ? t.accent : t.muted)
      .when(on, (el) => el.bg(t.accent).child(drawIcon(chromeIcon("check"), 10).text_color(t.background))));
}

// The bar has the columns of a row in Sessions: a 16 px lane for the checkbox or an icon, 8 px, then the text.
/** @param {Element} child */
const lane = (child) => h_flex().w(16).flex_none().justify_center().child(child);

/** The bar below the list while sessions are checked. `leave` clears them too, and gives the keyboard to the list, as the bar goes away with it.
 * @param {number} count @param {Theme} t @param {{ start: RowAction, copy: RowAction, close: RowAction, clear: RowAction, leave: RowAction }} actions @returns {Element} */
export function pickedBar(count, t, actions) {
  const one = count === 1, sessions = total(count, "session");
  /** @param {string} id @param {string} label @param {string} tip @param {RowAction} run */
  const button = (id, label, tip, run) => focusRing(Button.new(id), t).accessibility_label(label).tooltip(tip).flex().h(24).flex_none().px(7).items_center().rounded(4)
    .text_size(TEXT).line_height("18px").cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => run(cx));
  // A Button centers what is in it, so a row says that it starts at the left.
  /** @param {string} id @param {string} icon @param {string} label @param {string} tip @param {RowAction} run @param {boolean} [main] */
  const row = (id, icon, label, tip, run, main = false) => button(id, label, tip, run).w_full().justify_start().gap(8).text_color(t.foreground)
    .when(main, (el) => el.bg(t.raised).border_color(t.input)).hover((s) => s.bg(main ? t.selected : t.hover))
    .child(lane(drawIcon(icon, 14).text_color(main ? t.foreground : t.muted)))
    .child(div().flex_1().min_w(0).truncate().child(label));
  return v_flex().id("picked").role("toolbar").accessibility_label(`${sessions} selected`).mx(8).py(6).gap(2).flex_none().border_t(1).border_color(t.border)
    .on_key_down((e, cx) => {
      if (e.keystroke !== "escape") return;
      cx.stop_propagation();
      actions.leave(cx);
    })
    .child(h_flex().h(24).flex_none().pl(8).gap(8).items_center().text_size(TEXT).text_color(t.foreground)
      .child(lane(h_flex().h(16).min_w(16).px(2).flex_none().items_center().justify_center().rounded(3).bg(t.accent)
        .text_size(SMALL).font_semibold().text_color(t.background).child(count > 99 ? "99+" : String(count))))
      .child(div().flex_1().min_w(0).truncate().child("selected"))
      .child(button("picked-clear", "Clear", "Clear the selection (Esc)", actions.clear).text_color(t.accent).hover((s) => s.bg(t.hover).text_color(t.foreground)).child("Clear")))
    .child(row("picked-start", ICON.add, one ? "New session from this…" : "New session from these…", `Start one session that reads ${one ? "this one" : `these ${count}`}`, actions.start, true))
    .child(row("picked-copy", ICON.copy, one ? "Copy session ID" : "Copy session IDs", one ? "Copy its session ID" : "Copy one ID per line", actions.copy))
    .child(row("picked-close", ICON.close, "Close…", `Close ${sessions}. Asks first`, actions.close));
}
