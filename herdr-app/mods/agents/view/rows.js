// The rows of the list. They look and work as those of Spaces and Sessions, see shared/ui/lists/session-row.js.
import { div } from "gpui-kit";
import { run } from "herdr";
import { sessionMenu } from "../../../shared/sessions/menu.js";
import { SMALL, faint } from "../../../shared/ui/look.js";
import { SIDE, groupRow, kidsChip, more, noMore, rowNote, sessionLine, stateCount, hoverRow, reaches } from "../../../shared/ui/lists/session-row.js";
import { logo, stateIcon } from "../../../shared/ui/icons/status.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { AgentLine, Heading, KidLine, Line } from "./outline.js" */
/** @import { RowKeys } from "../../../shared/ui/lists/focus.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { RowMenu, SessionLine } from "../../../shared/ui/lists/session-row.js" */
/** @typedef {import("../main.js").default} View */
/** `show` is what a click does. @typedef {Pick<SessionLine, "left" | "lines" | "state" | "notes" | "chip"> & { show: () => void, toggle?: ((cx: Context) => void) | null }} Parts */

/** In px: the lines of a sub-agent start below the state of its session. */
const KID = SIDE + 3;

/** An agent or a sub-agent. `toggle` hides or shows its sub-agents. @param {View} view @param {AgentLine | KidLine} line @param {Parts} parts @param {Theme} t */
function leafRow(view, line, { show, toggle = null, ...parts }, t) {
  const { id, address, title, about, selected, status } = line, ended = line.kind === "kid" && line.exited, open = line.kind === "agent" && line.open;
  /** @type {RowMenu} */
  const menu = { title, groups: () => sessionMenu(address, { opening: () => view.focus.overlayOpening(), kids: toggle && { shown: open, toggle } }) };
  const openMenu = (/** @type {Context} */ cx) => view.openMenu(id, cx);
  /** @type {RowKeys} */
  const keys = ended ? { activate() {} } : { activate: show, menu: openMenu, fold: toggle ? (folded, cx) => { if (folded === open) toggle(cx); } : undefined };
  const row = sessionLine({
    ...parts, id, title, about, selected, status, tight: view.tight, tool: logo(line.program, faint(selected, t)),
    last: !ended && reaches(view, id) ? more(view, id, menu, t) : noMore(), press: ended ? null : show, menu: ended ? null : openMenu,
  }, t).on_hover((on, cx) => hoverRow(view, id, on, cx));
  return view.focus.focusable(row, id, keys, t, about);
}

/** The place takes at most half of the room of the title, and shows its two ends, because a branch is at the end. @param {string} place @param {boolean} selected @param {Theme} t */
const placeNote = (place, selected, t) => div().flex_initial().min_w(0).max_w("50%").truncate().text_ellipsis_middle().text_size(SMALL).text_color(faint(selected, t)).child(place);

/** @param {View} view @param {AgentLine} line @param {Theme} t */
function agentRow(view, line, t) {
  const { id, address, kids, open, fixed, selected, status, failed, mark, place } = line;
  const toggle = kids.length && !fixed ? (/** @type {Context} */ cx) => view.foldKids(address, open, cx) : null;
  /** @type {Element[]} */
  const notes = mark ? [rowNote(id, mark, view.wide, t)] : place && !view.tight ? [placeNote(place, selected, t)] : [];
  // A press on the state does the same as one on the chip.
  const state = div().id(`agent-icon-${address}`).flex_none().child(stateIcon(failed ? "failed" : status))
    .when(Boolean(toggle), (el) => el.on_click((_e, cx) => { cx.stop_propagation(); toggle(cx); }));
  return leafRow(view, line, {
    left: SIDE, state, notes, toggle, chip: kids.length ? kidsChip({ id: address, kids, open, selected, toggle }, t) : null, show: () => run("pane.focus", { pane: line.pane }),
  }, t);
}

/** @param {View} view @param {KidLine} line @param {Theme} t */
const kidRow = (view, line, t) => leafRow(view, line, {
  left: KID, lines: line.lines, state: stateIcon(line.failed ? "failed" : line.status), notes: line.mark ? [rowNote(line.id, line.mark, view.wide, t)] : [],
  show: () => run(line.hasPane ? "pane.focus" : "terminal.peek", { terminal: line.address }),
}, t);

/** @param {View} view @param {Heading} line @param {Theme} t */
function headingRow(view, { id, group, label, open, selected, about, status, count }, t) {
  /** @param {Context} cx */
  const toggle = (cx) => view.foldGroup(group, open, cx);
  const row = groupRow({ id, label, open, selected, about, summary: stateCount(status, count), toggle }, t);
  return view.focus.focusable(row, id, { activate: toggle, fold: (folded, cx) => { if (folded === open) toggle(cx); } }, t, about);
}

/** @param {View} view @param {Line} line @param {Theme} t @returns {Element} */
export function drawLine(view, line, t) {
  if (line.kind === "group") return headingRow(view, line, t);
  return line.kind === "agent" ? agentRow(view, line, t) : kidRow(view, line, t);
}
