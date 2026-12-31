// The agents in the bar while the sidebar is closed: a mark for each session that works or waits for you, with a
// card beside it, and the number of the others. As in a folded row, a session has the most urgent state of it and
// its sub-agents, and a click shows the one with that state.
import { div } from "gpui-kit";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { placeName, sessionLabel } from "../list/model.js";
import { show } from "../host.js";
import { kidsDetail, liveKids, topStatus, urgency } from "../../../shared/sessions/live/agents.js";
import { stateDetail } from "../../../shared/sessions/live/status.js";
import { openView } from "../../../shared/window/layout/views.js";
import { EDGE_BUTTON, EDGE_ICON } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";
import { logo, number, stateIcon, symbol } from "../../../shared/ui/icons/status.js";
import { total } from "../../../shared/words.js";

/** @import { Element } from "gpui-kit" */
/** @import { Status } from "herdr" */
/** @import { Entry, Item, Place, Row } from "../list/model.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { RowFocus } from "../../../shared/ui/lists/focus.js" */
const TITLE_LINE = 18, TITLE_LETTERS = 60; // the height of a line in px, and what fits in two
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

/** The sub-agents of a session, or the session of a sub-agent. @param {Mark} mark */
const kin = ({ entry, row }) => row === entry ? kidsDetail(entry.kids) : `Sub-agent of ${entry.title}`;

/** What the card says. @param {Mark} mark @param {Theme} t */
function card(mark, t) {
  const { place, row, status } = mark, { ageText, reason } = row.session ?? {}, title = sessionLabel(row.title, place);
  /** @param {string} text */
  const line = (text) => div().truncate().text_color(t.muted).child(text);
  return surface(v_flex(), t).w(264).ml(8).p(10).gap(4)
    // The title can be the question that waits, so it has two lines.
    .child(h_flex().gap(6).items_start().child(div().h(TITLE_LINE).flex().items_center().child(logo(row.program, t.muted)))
      .child(div().flex_1().min_w(0).line_height(`${TITLE_LINE}px`).max_h(2 * TITLE_LINE).overflow_hidden().font_semibold().text_color(t.foreground).child(title.length > TITLE_LETTERS ? `${title.slice(0, TITLE_LETTERS - 1).trimEnd()}…` : title)))
    .child(h_flex().gap(6).items_center().child(stateIcon(status)).child(line(stateDetail(status, ageText, reason)).flex_1().min_w(0)))
    .children([row.session?.checkout ?? placeName(place), kin(mark)].filter(Boolean).map(line));
}

/** @param {RowFocus} focus @param {Mark} mark @param {Theme} t */
function markButton(focus, mark, t) {
  const { entry, row, status } = mark, id = `mark-${entry.id}`, on = entry.selected || entry.kids.some((kid) => kid.selected);
  const said = [row.detail ?? row.title, kin(mark)].filter(Boolean).join("\n");
  const open = () => { show(row); };
  const button = h_flex().id(id).relative().size(EDGE_BUTTON).flex_none().items_center().justify_center().rounded(4).cursor_pointer()
    .role("button").accessibility_label(said).when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(on ? t.selected : t.hover))
    .on_click(open)
    .child(row.program?.icon ? logo(row.program, t.foreground, EDGE_ICON) : symbol("square-terminal", EDGE_ICON).text_color(t.muted))
    // The shape of the icon tells the state also without its color.
    .child(div().absolute().right(0).bottom(0).p(1).rounded_full().bg(t.chrome).child(stateIcon(status)));
  // The card is for the pointer. The keyboard gets the same words beside the mark.
  return HoverCard.new(`card-${entry.id}`).anchor("left_center").open_delay(250).close_delay(100)
    .trigger(focus.focusable(button, id, { activate: open }, t, said)).content(card(mark, t));
}

/** The marks as a part of the bar, or nothing without agents. @param {RowFocus} focus @param {Item[]} items @param {Theme} t @returns {Element[]} */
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
        h_flex().id(id).size(EDGE_BUTTON).flex_none().gap(2).items_center().justify_center().rounded(4).cursor_pointer().role("button")
          .accessibility_label(rest).tooltip(rest).text_color(t.muted).hover((s) => s.bg(t.hover)).on_click(all)
          .child(symbol("moon")).child(number(idle)),
        id, { activate: all }, t, rest))),
  ];
}
