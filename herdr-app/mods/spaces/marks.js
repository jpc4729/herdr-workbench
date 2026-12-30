// The agents in the bar while the sidebar is closed: a mark for each session that works or waits for you, with a
// card beside it, and the number of the others. As in a folded row, a session has the most urgent state of it and
// its sub-agents, and a click shows the one with that state.
import { div } from "gpui-kit";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { placeName, sessionLabel } from "./model.js";
import { show } from "./host.js";
import { kidsDetail, liveKids, stateDetail, topStatus, urgency } from "../../shared/live.js";
import { openView } from "../../shared/views.js";
import { logo, number, stateIcon, symbol, total } from "../../shared/status.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Status } from "herdr" */
/** @import { Entry, Item, Place, Row } from "./model.js" */
/** @import { Palette } from "./menus.js" */
/** @import { RowFocus } from "../../shared/focus.js" */
/** `row`: the session or sub-agent with `status`. @typedef {{ entry: Entry, place: Place, row: Row, status: Status }} Mark */

/** The marks, the most urgent first, and how many other sessions have an agent. @param {Item[]} items */
function marksOf(items) {
  /** @type {Mark[]} */
  const marks = [];
  let idle = 0;
  for (const { group, place } of items) for (const x of group ? group.places : [place]) for (const entry of x.entries) {
    const kids = liveKids(entry.kids), rows = [entry, ...kids], status = topStatus(kids, entry.status);
    if (status && status !== "idle") marks.push({ entry, place: x, status, row: rows.find((row) => row.status === status) });
    else if (rows.some((row) => row.session)) idle++;
  }
  marks.sort((a, b) => urgency(b.status) - urgency(a.status));
  return { marks, idle };
}

/** What the card says. @param {Mark} mark @param {Palette} t */
function card({ entry, place, row, status }, t) {
  const { ageText, reason, checkout } = row.session ?? {}, kids = kidsDetail(entry.kids);
  /** @param {string} text */
  const line = (text) => div().truncate().text_color(t.muted).child(text);
  return v_flex().w(264).ml(8).p(10).gap(4).rounded(10).bg(t.raised).border_1().border_color(t.border).shadow_lg().text_size(12)
    .child(h_flex().gap(6).items_center().child(logo(row.program, t.muted))
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(sessionLabel(row.title, place))))
    .child(h_flex().gap(6).items_center().child(stateIcon(status)).child(line(stateDetail(status, ageText, reason)).flex_1().min_w(0)))
    .child(line(checkout ?? placeName(place)))
    .when(row !== entry, (el) => el.child(line(`Sub-agent of ${entry.title}`)))
    .when(Boolean(kids), (el) => el.child(line(kids)));
}

/** @param {RowFocus} focus @param {Mark} mark @param {Palette} t */
function markButton(focus, mark, t) {
  const { entry, row, status } = mark, id = `mark-${entry.id}`, on = entry.selected || entry.kids.some((kid) => kid.selected);
  const said = [row.detail ?? row.title, kidsDetail(entry.kids)].filter(Boolean).join("\n");
  const open = () => { show(row); };
  const button = h_flex().id(id).relative().size(32).flex_none().items_center().justify_center().rounded(7).cursor_pointer()
    .role("button").accessibility_label(said).when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(on ? t.selected : t.hover))
    .on_click(open)
    .child(row.program?.icon ? logo(row.program, t.foreground, 17) : symbol("square-terminal", 17).text_color(t.muted))
    // The shape of the icon tells the state also without its color.
    .child(div().absolute().right(0).bottom(0).p(1).rounded_full().bg(t.chrome).child(stateIcon(status)));
  // The card is for the pointer. The keyboard gets the same words beside the mark.
  return HoverCard.new(`card-${entry.id}`).anchor("left_center").open_delay(250).close_delay(100)
    .trigger(focus.focusable(button, id, { activate: open }, t, said)).content(card(mark, t));
}

/** The marks as a part of the bar, or nothing without agents. @param {RowFocus} focus @param {Item[]} items @param {Palette} t @returns {Element[]} */
export function agentMarks(focus, items, t) {
  const { marks, idle } = marksOf(items);
  if (!marks.length && !idle) return [];
  const rest = `${total(idle, marks.length ? "other idle session" : "idle session")}. Show all sessions`, id = "mark-idle";
  const all = () => openView("sessions");
  return [
    div().w(20).h(1).flex_none().bg(t.border),
    v_flex().id("bar-marks").role("group").accessibility_label("Agents").w_full().flex_1().min_h(0).items_center().gap(4).pb(6).overflow_y_scroll()
      .children(marks.map((mark) => markButton(focus, mark, t)))
      .when(idle > 0, (el) => el.child(focus.focusable(
        h_flex().id(id).size(32).flex_none().gap(2).items_center().justify_center().rounded(7).cursor_pointer().role("button")
          .accessibility_label(rest).tooltip(rest).text_color(t.muted).hover((s) => s.bg(t.hover)).on_click(all)
          .child(symbol("moon")).child(number(idle)),
        id, { activate: all }, t, rest))),
  ];
}
