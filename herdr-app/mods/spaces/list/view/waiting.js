// What waits for the user: the line above Spaces, the count of a folded row, and the popup of that count with one row for
// each session that waits in it.
import { div } from "gpui-kit";
import { Button, Popup, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { show, sidebar } from "../../state/sidebar.js";
import { placeName } from "../../model/places.js";
import { waitingIn } from "../../model/waiting.js";
import { unreported } from "./rows.js";
import { liveKids, statusOrder } from "../../../../shared/sessions/live/agents.js";
import { countWords, stateDetail, stateWords } from "../../../../shared/status.js";
import { LAST, iconButton } from "../../../../shared/ui/controls/button.js";
import { ICON, chromeIcon, icon, spacesIcon } from "../../../../shared/ui/icon.js";
import { stateCount } from "../../../../shared/sessions/live/session-row.js";
import { SMALL, TEXT, faint, focusRing } from "../../../../shared/ui/look.js";
import { scrollList } from "../../../../shared/ui/layout/menu.js";
import { popupSize, surface } from "../../../../shared/ui/layout/popup.js";
import { logo, stateIcon, symbol } from "../../../../shared/ui/icons/status.js";
import { total } from "../../../../shared/words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Status } from "herdr" */
/** @import { Group, Place, Row } from "../../model/sidebar.js" */
/** @import { WaitingItem } from "../../model/waiting.js" */
/** @import { List, OpenMenu } from "./list.js" */
/** @import { RowAction } from "./rows.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** How many of the app wait, by state, with only the states that some have. @typedef {[string, number][]} Waiting */

/** @param {Waiting} waiting */
const nextLabel = (waiting) => `Go to next waiting (${waiting.map(([status, n]) => `${n} ${countWords(/** @type {Status} */ (status), n)}`).join(", ")})`;

/** How many sessions and sub-agents need the user or have a result that nobody read. A press shows the next one. @param {List} view @param {Waiting} waiting @param {Theme} t */
export function waitingLine(view, waiting, t) {
  const about = nextLabel(waiting);
  return focusRing(Button.new("waiting"), t).mx(8).h(26).px(5).gap(10).flex().flex_none().items_center().justify_start().rounded(4).cursor_pointer().text_size(TEXT).text_color(t.foreground)
    .tooltip(about).accessibility_label(about).hover((s) => s.bg(t.hover)).on_click((_e, cx) => view.showNextWaiting(cx))
    .children(waiting.map(([status, n]) => h_flex().gap(5).items_center().child(stateIcon(/** @type {Status} */ (status))).child(`${n > 99 ? "99+" : n} ${countWords(/** @type {Status} */ (status), n)}`)))
    .child(div().flex_1().min_w(0)).child(symbol("arrow-right").text_color(t.muted));
}

/** The same in Sessions, whose filter has the counts. @param {List} view @param {Waiting} waiting @param {Theme} t */
export const nextButton = (view, waiting, t) =>
  iconButton({ id: "waiting", icon: spacesIcon("arrow-right"), about: nextLabel(waiting), size: 26, glyph: 14, press: (cx) => view.showNextWaiting(cx) }, t);

/** The icon of a folded row without a state. A shell with sub-agents has no icon of its own here. @param {Row[]} rows */
function unreportedIn(rows) {
  const kinds = new Set(rows.map((x) => x.kids && liveKids(x.kids).length ? "circle-help" : unreported(x)));
  return kinds.size === 1 ? kinds.values().next().value : "circle-help";
}

/** @param {Group | Place} row */
function summaryTitle(row) {
  const parts = ["places" in row && total(row.places.length, "checkout"), total(row.count, "session"), row.subagents > 0 && total(row.subagents, "sub-agent")];
  return parts.filter(Boolean).join(" · ");
}

/** All that a folded row hides, in words. @param {Group | Place} row */
export function summaryDetail(row) {
  const states = statusOrder.filter((status) => row.totals[status ?? "unreported"]).map((status) => `${stateDetail(status)} ${row.totals[status ?? "unreported"]}`);
  return [summaryTitle(row), states.join(" · ")].join("\n");
}

/** The most urgent state in a folded row and how many have it. A press shows what waits there. @param {List} view @param {Group | Place} row @param {string} about @param {Theme} t @param {boolean} visible */
export function summary(view, row, about, t, visible) {
  const id = `summary-${row.id}`, label = `Show waiting in ${row.label}\n${about}`;
  /** @type {RowAction} */
  const activate = (cx) => openWaiting(view, row, cx);
  if (!visible) return view.focus.far(id, label, { activate });
  const entries = "places" in row ? row.places.flatMap((x) => x.entries) : row.entries;
  // Stop the press inside the key target so releasing focus cannot cancel the click.
  const button = h_flex().id(id).flex_none().h(LAST).items_center().rounded(4).cursor_pointer().hover((s) => s.bg(t.selected)).role("button").tooltip(about).accessibility_label(label)
    .child(h_flex().id(`click-${id}`).h_full().px(3).items_center()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); activate(cx); })
      .child(stateCount(row.status, row.totals[row.status ?? "unreported"], unreportedIn(entries))));
  return view.focus.focusable(button, id, { activate }, t, about);
}

/** Opens the popup of a folded row, whose count takes the keyboard back after it. @param {List} view @param {Group | Place} row @param {Context} cx */
function openWaiting(view, row, cx) {
  view.openMenu(`summary-${row.id}`, cx);
  Object.assign(view.menu, { scope: row.key, key: waitingIn(row)[0]?.key ?? null });
}

// The app can change between paint and click. Look up the exact route again before unfolding anything, even if another
// item now has the same title.
/** @param {List} view @param {OpenMenu} menu @param {string | null | undefined} key @param {Context} cx */
function pickWaiting(view, menu, key, cx) {
  if (view.menu !== menu || !key) return;
  const { items, shown } = sidebar(view.startData.pins);
  const scope = items.flatMap(({ group, place }) => group ? [group, ...group.places] : [place]).find((row) => row.key === menu.scope && `summary-${row.id}` === menu.id);
  const item = scope && waitingIn(scope).find((x) => x.key === key);
  if (!item) {
    menu.key = null;
    return cx.notify();
  }
  view.closeMenu(cx, false);
  view.folds.set(scope.key, false, cx);
  view.folds.set(item.place.key, false, cx);
  view.folds.reveal(null);
  view.viewport.revealAgain();
  view.chosen.jump.to(item.row, shown);
  show(item.row);
}

/** In px: a row, the title with the totals, the title alone, and the footer. */
const ROW = 60, HEADER = 60, TITLE = 34, FOOTER = 37, WIDTH = 312, SHOWN = 5;

/** @param {WaitingItem} item @param {boolean} on @param {RowAction} pick @param {Theme} t */
function waitingRow({ key, row, path }, on, pick, t) {
  const about = `${row.detail}\n${path}`, soft = faint(on, t);
  return v_flex().id(`waiting-${key}`).h(ROW).flex_none().px(12).py(10).gap(4).cursor_pointer().role("menu_item").tooltip(about).accessibility_label(about)
    .when(on, (el) => el.bg(t.selected).aria_active_descendant()).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => { cx.stop_propagation(); pick(cx); })
    .child(h_flex().items_center().gap(8).child(stateIcon(row.status)).child(logo(row.program, soft))
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(row.title))
      .child(div().flex_none().text_size(SMALL).child(stateWords(row.status))))
    .child(h_flex().items_center().gap(5).pl(41).text_color(soft).child(icon(ICON.checkout)).child(div().flex_1().min_w(0).truncate().child(path)).child(icon(chromeIcon("chevron-right"))));
}

/** @param {List} view @param {OpenMenu} menu @param {Group | Place} row @param {WaitingItem[]} items */
function waitingList(view, menu, row, items) {
  const t = /** @type {Theme} */ (theme()), { width, height } = popupSize(WIDTH);
  // A low window keeps a full row before the title, the totals and the footer.
  const spare = height - 2 - ROW, full = spare >= HEADER + FOOTER, header = full ? HEADER : spare >= TITLE ? TITLE : 0;
  const listHeight = Math.min(SHOWN * ROW, height - 2 - header - (full ? FOOTER : 0));
  const group = "places" in row, name = group ? row.label : placeName(row), { working, idle } = row.totals;
  const body = items.length ? items.map((item) => waitingRow(item, item.key === menu.key, (cx) => pickWaiting(view, menu, item.key, cx), t))
    : [h_flex().h(ROW).px(12).items_center().text_color(t.muted).child("Nothing waits here")];
  return surface(v_flex(), t).id("waiting-menu").w(width).overflow_hidden().line_height("18px").role("menu").accessibility_label(`Waiting in ${name}\n${summaryDetail(row)}`)
    .when(header > 0, (el) => el.child(v_flex().id("waiting-header").h(header).flex_none().px(12).pt(full ? 11 : 7).gap(2).border_b(1).border_color(t.border)
      .child(h_flex().h(18).items_center().gap(7).child(icon(group || !row.branch ? ICON.reveal : ICON.checkout))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
        .child(iconButton({ id: "close-waiting", icon: ICON.close, about: "Close (Esc)", size: LAST, inRow: true, press: (cx) => view.closeMenu(cx) }, t)))
      .when(full, (one) => one.child(div().truncate().text_color(t.muted).child(summaryTitle(row))))))
    .child(scrollList("waiting-list", listHeight, view.rowMenu.scroll, body))
    .when(full, (el) => el.child(h_flex().id("waiting-footer").h(FOOTER).flex_none().px(12).gap(7).items_center().border_t(1).border_color(t.border)
      .when(working > 0, (one) => one.child(stateIcon("working")).child(`${working} working`)).when(idle > 0, (one) => one.child(stateIcon("idle")).child(`${idle} idle`))
      .child(div().flex_1()).child(div().flex_none().text_size(SMALL).text_color(t.muted).child("Esc close"))));
}

/** The popup beside a folded row. @param {List} view @param {Group | Place} row */
export function waitingMenu(view, row) {
  const { menu } = view, items = waitingIn(row), at = items.findIndex((item) => item.key === menu.key);
  // Losing the selection requires a new arrow press or an explicit click.
  if (at < 0) menu.key = null;
  else if (at !== menu.at) view.rowMenu.scroll.scroll_to_item(at);
  menu.at = at;
  const list = waitingList(view, menu, row, items).on_mouse_down_out((_e, cx) => view.closeMenu(cx, false))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation());
  // Popup content paints outside the sidebar's focus tree. Its anchor can hold the keyboard while the popup handles
  // pointer events.
  return div().id("waiting-anchor").absolute().right(-6).top(8).track_focus(view.focus.menuFocus)
    .child(Popup.new("waiting-popup", div().size(1)).anchor("top_left").content(list))
    .on_key_down((e, cx) => {
      if (view.menu !== menu) return;
      if (e.key === "escape") view.closeMenu(cx);
      else if (e.key === "enter") { if (!e.is_held) pickWaiting(view, menu, menu.key, cx); }
      else if (e.key === "down" || e.key === "up") {
        const now = items.findIndex((item) => item.key === menu.key);
        if (items.length) {
          menu.key = items[(e.key === "down" ? now + 1 : (now <= 0 ? items.length : now) - 1) % items.length].key;
          cx.notify();
        }
      } else return;
      cx.stop_propagation();
    });
}
