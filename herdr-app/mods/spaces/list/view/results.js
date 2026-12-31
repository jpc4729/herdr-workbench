// The view Sessions: one flat list of all sessions and sub-agents in groups, its filter, and what it says when it is empty.
import { div } from "gpui-kit";
import { Popup, h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { sessionGroups } from "./menus.js";
import { hiddenTitle } from "../model.js";
import { groupSummary } from "./outline.js";
import { pickBox, pickOf } from "../sessions/picked.js";
import { childMark, lastColumn, marks, offscreen } from "./rows.js";
import { HIT_STATES, countWords, stateWords } from "../../../../shared/sessions/live/agents.js";
import { textButton } from "../../../../shared/ui/controls/button.js";
import { RING } from "../../../../shared/ui/lists/focus.js";
import { chromeIcon, icon } from "../../../../shared/ui/icon.js";
import { PANEL_ROW, SMALL, TEXT, TWO_LINES, faint } from "../../../../shared/ui/look.js";
import { GROUP_GAP, SIDE, groupRow, openedMenu, stateCount, titleInk, hoverRow } from "../../../../shared/ui/lists/session-row.js";
import { stateNote } from "../../../../shared/ui/layout/state.js";
import { stateIcon, symbol } from "../../../../shared/ui/icons/status.js";
import { viewTabs } from "../../../../shared/ui/controls/tabs.js";
import { total } from "../../../../shared/words.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { SessionItem, sessionCounts } from "../model.js" */
/** @import { Heading, LiveResult } from "./outline.js" */
/** @import { RowAction, RowMenu, View } from "./rows.js" */
/** @import { RowKeys } from "../../../../shared/ui/lists/focus.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @typedef {ReturnType<typeof sessionCounts>} SessionCounts */
/** @typedef {keyof SessionCounts} SessionFilter */

/** In px: a row with two lines, and a heading with the space above it. @param {{ kind: string }} line */
export const lineHeight = ({ kind }) => kind === "group" ? PANEL_ROW + GROUP_GAP : TWO_LINES;
/** In px: the column of the state, so that text starts at one edge. */
const MARK = 16, GAP = 8;

/** @type {SessionFilter[]} */
const FILTERS = ["all", "blocked", "running", "completed", "idle"];
/** @param {SessionFilter} key */
const filterWords = (key) => key === "all" ? "All" : stateWords(HIT_STATES[key]);
/** The ID of the button that opens the menu of the filters. */
export const PICKER = "session-picker";

/** The filter in a wide sidebar. @param {View} view @param {SessionCounts} counts @param {Theme} t */
export const filterTabs = (view, counts, t) => viewTabs({
  id: "session-filter", label: "Filter sessions by state", options: FILTERS.map((key) => [key, `${filterWords(key)} ${counts[key]}`]),
  current: view.search.filter(), choose: view.chooseFilter, handle: view.filterFocus,
}, t);

/** The same in a narrow one, as a button with a menu. @param {View} view @param {SessionCounts} counts @param {Theme} t */
export function filterPicker(view, counts, t) {
  const current = view.search.filter(), open = view.menu?.id === PICKER;
  /** @type {RowMenu} */
  const menu = {
    title: "Filter sessions by state", width: 213,
    groups: () => [FILTERS.map((key) => ({
      id: key, label: filterWords(key), icon: key === "all" ? symbol("list", 14) : stateIcon(HIT_STATES[key]).size(14), hint: String(counts[key]), chosen: key === current,
      run: (/** @type {Context} */ cx) => view.chooseFilter(key, cx),
    }))],
  };
  /** @type {RowAction} */
  const toggle = (cx) => {
    if (view.menu?.id === PICKER) return view.closeMenu(cx);
    view.openMenu(PICKER, cx, menu, () => view.filterFocus.focus());
    view.rowMenu.on = current;
  };
  const button = textButton({ id: PICKER, text: `${filterWords(current)} ${counts[current]}`, about: `Filter sessions: ${filterWords(current)}, ${total(counts[current], "session")}`, press: toggle }, t)
    .track_focus(view.filterFocus).child(icon(chromeIcon("chevron-down")).text_color(t.muted))
    .on_key_down((e, cx) => {
      if (e.keystroke !== "down" && e.keystroke !== "up") return;
      cx.stop_propagation();
      if (!open) toggle(cx);
    });
  return Popup.new("filter-popup", button).anchor("top_left").when(open, (el) => el.content(openedMenu(view, PICKER, menu, t)));
}

/** The row above a group, which folds it. @param {View} view @param {Heading} heading @param {Theme} t @param {boolean} visible */
export function groupHeading(view, { id, group, open, selected }, t, visible) {
  const { label, members } = group, { status, count } = groupSummary(members), about = `${label}, ${total(members.length, "session")}\nClick to ${open ? "fold" : "unfold"}`;
  /** @type {RowAction} */
  const toggle = (cx) => view.setGroupFolded(id, open, cx);
  /** @type {RowKeys} */
  const keys = { activate: toggle, fold: (shut, cx) => view.setGroupFolded(id, shut, cx) };
  if (!visible) return offscreen(view.focus, id, about, keys).mt(GROUP_GAP);
  const row = groupRow({ id, label, open, selected, about, summary: stateCount(status, count), toggle: (cx) => { if (!view.drag.endsHold(id)) toggle(cx); } }, t);
  return view.focus.focusable(row, id, keys, t);
}

/** The words of a row: its state, then why it waits or what its coordinator has to do. @param {SessionItem} item */
function stateText({ row, reason }) {
  const words = stateWords(row.status), more = reason ?? row.mark?.text ?? "";
  return { more, all: more ? `${words} · ${more}` : words };
}

/** @param {SessionItem} item */
function resultTip(item) {
  const { row, checkout, tool, account, ageText, path, place } = item;
  return [
    row.title, hiddenTitle(row), [tool, account, stateText(item).all, ageText].filter(Boolean).join(" · "), checkout,
    row.cwd || (row.place ?? place).path, !row.kids && `Sub-agent · ${path}`,
  ].filter(Boolean).join("\n");
}

/** The two lines of a session: what it is, then where it runs, in which account and its state. @param {View} view @param {SessionItem} item @param {Element | null} tool @param {Theme} t */
function resultText(view, item, tool, t) {
  const { row, state, checkout, account, ageText } = item, { more, all } = stateText(item), soft = faint(row.selected, t);
  return v_flex().flex_1().min_w(0).gap(1).text_color(soft)
    .child(h_flex().items_center().gap(4).line_height("18px").children(tool ? [tool] : [])
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT).text_color(titleInk(row.status, row.selected, t)).child(row.title))
      .when(Boolean(ageText), (el) => el.child(div().flex_none().text_size(SMALL).child(ageText))))
    .child(h_flex().items_center().gap(4).text_size(SMALL).line_height("16px")
      .child(div().flex_1().min_w(0).truncate().child(checkout))
      .when(Boolean(account) && !view.tight, (el) => el.child(div().flex_none().max_w(96).truncate().child(account)).child("·"))
      .child(div().flex_none().text_color(state === "blocked" || state === "completed" ? t.foreground : soft).child(view.wide || !more ? all : more)));
}

/** A session or a sub-agent. @param {View} view @param {LiveResult} result @param {boolean} peeked a jump shows it without its pane @param {Theme} t @param {boolean} visible */
export function sessionResult(view, { id, item }, peeked, t, visible) {
  const { row, place } = item, tip = resultTip(item), pick = pickOf(view, id, row, place), said = pick?.on ? `${tip}\nSelected` : tip;
  /** @type {RowMenu} */
  const menu = { title: row.title, groups: () => sessionGroups(view, row) };
  /** @type {RowKeys} */
  const keys = { activate: (cx) => view.pickSession(item, cx), menu: (cx) => view.openMenu(id, cx, menu), pick: pick?.toggle };
  /** @param {unknown} _e @param {Context} cx */
  const click = (_e, cx) => { if (!view.focus.endsPick(id)) keys.activate(cx); };
  if (!visible) return offscreen(view.focus, id, said, keys, TWO_LINES).on_click(click);
  const { state, tool } = marks(row, t);
  const result = h_flex().id(id).h(TWO_LINES).flex_none().pl(SIDE - RING).pr(2 - RING).gap(GAP).items_center().rounded(4).cursor_pointer()
    .role("button").tooltip(tip).accessibility_label(said).on_click(click).on_mouse_down("right", (_e, cx) => view.openMenu(id, cx, menu)).on_hover((on, cx) => hoverRow(view, id, on, cx))
    .when(row.selected, (el) => el.bg(t.selected)).when(!row.selected, (el) => el.hover((s) => s.bg(t.hover))).when(peeked && !row.selected, (el) => el.bg(t.hover))
    .child(v_flex().w(MARK).h(34).pt(2).flex_none().gap(5).items_center().child(pick?.shown ? pickBox(pick, id, row.title, t).mt(-4).mb(-4) : state).when(!row.kids, (el) => el.child(childMark(t))))
    .child(resultText(view, item, tool, t))
    .child(div().h(34).ml(-GAP / 2).flex_none().child(lastColumn(view, id, menu, pick, state, t)));
  return view.focus.focusable(result, id, keys, t, tip);
}

/** What the list says when the filter leaves nothing. @param {View} view @param {SessionCounts} counts @param {Theme} t */
export function emptySessions(view, counts, t) {
  const current = view.sessionFilter, others = FILTERS.filter((key) => key !== "all" && counts[key]).map((key) => `${counts[key]} ${countWords(HIT_STATES[key], counts[key])}`).join(" · ");
  const title = !counts.all ? "No sessions" : current === "blocked" ? "No sessions need you" : `No ${filterWords(current).toLowerCase()} sessions`;
  return div().id("sessions-empty").flex_none().py(14).px(SIDE).child(stateNote(counts.all
    ? { title, text: others, action: { id: "show-all", text: "Show all sessions", press: (cx) => view.chooseFilter("all", cx) } }
    : { title, text: "Start a session in a repo or a folder.", action: { id: "first-session", text: "New session…", press: () => run("workbench-spaces.new") } }, t));
}

/** Says where a session went that started to work and so left the filter. @param {View} view @param {SessionItem} item @param {Theme} t */
export function resumedNotice(view, item, t) {
  const text = `Resumed: ${item.row.title}`;
  return h_flex().id("session-resumed").mx(8).flex_none().items_start().border_t(1).border_color(t.border).py(10).px(SIDE).gap(GAP).tooltip(`${text}\n${item.checkout}`).text_size(TEXT).text_color(t.foreground)
    .child(div().w(MARK).pt(3).flex_none().flex().justify_center().child(stateIcon("working")))
    .child(v_flex().flex_1().min_w(0).items_start().gap(2)
      .child(div().w_full().truncate().child(text)).child(div().w_full().truncate().text_size(SMALL).text_color(t.muted).child(item.checkout))
      .child(div().pt(4).child(textButton({ id: "show-running", text: "Show working sessions", press: (cx) => view.chooseFilter("running", cx) }, t))));
}
