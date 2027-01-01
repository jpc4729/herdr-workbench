// The list of the Accounts dialog: for each tool a heading, its accounts with their usage, the line that connects
// another one, and its kept history. The last two rows are for the folders that the user already has.
import { h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { home } from "herdr";
import { nearLimit, percentText, resetText } from "../../../shared/sessions/accounts.js";
import { tilde } from "../../../shared/paths.js";
import { accountName } from "../../../shared/tools.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { DIALOG_ROW, GAP, MARK, SMALL, TWO_LINES, faint } from "../../../shared/ui/look.js";
import { sectionTitle } from "../../../shared/ui/layout/panel.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { sentence } from "../../../shared/words.js";
import { WAYS } from "../model/folders.js";
import { ACTIONS, STATUS_TEXT, actionOf, emptyNote, keyOf, needsAction, optional, removable } from "../model/rows.js";
import { ageText, due, failTip, missingTip, refreshTip } from "../model/usage.js";
import { detailLine, historyLine, noteOf, rowLabel } from "../model/words.js";
import { toolLogo } from "./parts.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Account, Usage } from "../../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { CursorRow, Section, ToolRow } from "../model/rows.js" */
/** @import { Dialog } from "./parts.js" */
/** What each part of the list draws with. `now` is in seconds. @typedef {{ dialog: Dialog, t: Theme, now: number }} Frame */

// The widths of the usage columns, which the headings share.
const WIDTHS = { "5h": 58, week: 74, updated: 54 };
const SIDE = 10;
// Where the text below the name of an account starts.
const INSET = MARK + GAP;

/** A second line that is empty keeps its height, so both lines of every cell stay in line. @param {string} text */
const line2 = (text) => text || "\u00a0";

/** One item of the list, which a click selects. Its color covers all that belongs to it. @param {CursorRow} row @param {number} i its place among the rows @param {string} label @param {Element[]} parts @param {Frame} frame */
function item(row, i, label, parts, { dialog, t }) {
  const on = i === dialog.cursor.at;
  // A shrunk item would make the scroll range too short and cut the last one off.
  return v_flex().id(`acc-${keyOf(row)}`).flex_none().px(SIDE).rounded(4).cursor_pointer()
    .role("list_box_option").aria_selected(on).accessibility_label(label)
    .when(on, (el) => el.bg(t.selected).aria_active_descendant()).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => dialog.select(row, cx))
    .children(parts);
}

/** A button of an account, which does not select its item. One that opens a removal gets the keyboard back after it. @param {Account} a @param {{id: string, text: string, about: string, removes: boolean, press: (cx: Context) => void}} button @param {Frame} frame */
const itemButton = (a, { id, text, about, removes, press }, { dialog, t }) => textButton({ id: `${id}-${keyOf(a)}`, text, about, press: (cx) => { cx.stop_propagation(); press(cx); } }, t)
  .when(removes && dialog.cursor.row === a, (el) => el.track_focus(dialog.button));

/** @param {Account} a @param {Frame} frame */
function actionButton(a, frame) {
  const { dialog } = frame, { text, about } = ACTIONS[actionOf(a, dialog.logins.of(a))];
  return itemButton(a, { id: "acc-login", text, about: `${about(accountName(a.tool, a.id))} (Enter)`, removes: a.status === "removing", press: (cx) => dialog.activate(a, cx) }, frame);
}

/** @param {Account} a @param {Frame} frame */
function removeButton(a, frame) {
  const [text, does] = a.status === "removed" ? ["Delete history…", "deletes the history of"] : ["Remove…", "removes"];
  return itemButton(a, { id: "acc-remove", text, about: `Asks before it ${does} ${accountName(a.tool, a.id)} (Delete)`, removes: true, press: (cx) => frame.dialog.openRemove(a, cx) }, frame);
}

/** A line below the name of an account. */
const below = () => h_flex().flex_none().pl(INSET).gap(10).items_center();

/** @param {string} text @param {Theme} t */
const progress = (text, t) => h_flex().flex_none().role("status").accessibility_label(text).gap(6).items_center().text_color(t.muted).child(spinner(t.muted, 13)).child(text);

/** A usage cell: the percent used, in the blocked color from 90%, over when the window resets. @param {string} id @param {Usage} w @param {"5h" | "week"} period @param {boolean} on @param {Frame} frame @param {string | null} [tip] */
function usageCell(id, w, period, on, { dialog, t, now }, tip = null) {
  return v_flex().id(id).w(WIDTHS[period]).flex_none().items_end().gap(2).when(Boolean(tip), (el) => el.tooltip(tip)).text_color(faint(on, t))
    .child(div().when(nearLimit(w.used), (el) => el.text_color(t.blocked)).child((dialog.narrow ? `${period} ` : "") + percentText(w.used)))
    .child(div().text_size(SMALL).child(line2(resetText(w.resets, now))));
}

/** A cell with nothing in it, as the usage of agy's account, whose pools have it. @param {keyof typeof WIDTHS} column */
const blank = (column) => div().w(WIDTHS[column]).flex_none();

/** How old the usage is: a spinner while a refresh probes it, an x when the last try saved nothing, a clock past 15 minutes. @param {Account} a @param {boolean} on @param {Frame} frame */
function ageCell(a, on, { dialog, t, now }) {
  const state = dialog.accounts.refreshState(a, now), age = ageText(a.saved, now);
  const cell = h_flex().id(`acc-age-${keyOf(a)}`).gap(3).items_center().text_size(SMALL).text_color(faint(on, t));
  const mark = state === "refreshing" ? cell.accessibility_label("Refreshing").child(spinner(t.muted))
    : state === "failed" ? cell.text_color(t.blocked).tooltip(failTip(a, now, dialog.accounts.failReason(a))).child(icon(chromeIcon("x"), 11)).child(age)
      : cell.when(state === "stale", (el) => el.child(icon(chromeIcon("clock"), 11))).child(age);
  return v_flex().w(WIDTHS.updated).flex_none().items_end().gap(2).child(mark).child(line2(""));
}

/** The logo, the name and the second line of an account, with `end` at the right of them. @param {Account} a @param {string} detail @param {boolean} on @param {Element[]} end @param {Frame} frame */
function identity(a, detail, on, end, { dialog, t }) {
  const key = keyOf(a), tip = a.status === "removed" ? detail : needsAction(a) ? null : a.account || null;
  return h_flex().h(TWO_LINES).flex_none().gap(GAP).items_center().child(toolLogo(dialog.accounts.agents, a.tool, t))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().id(`acc-name-${key}`).truncate().tooltip([a.id, a.home && tilde(a.home, home())].filter(Boolean).join("\n")).child(accountName(a.tool, a.id)))
      .child(div().id(`acc-detail-${key}`).truncate().text_size(SMALL).text_color(a.state === "unreadable" ? t.blocked : faint(on, t)).when(Boolean(tip), (el) => el.tooltip(tip)).child(detail)))
    .children(end);
}

/** The name, the usage and its age. In a narrow dialog, the usage is below the name. @param {Account} a @param {boolean} on @param {Frame} frame */
function accountLine(a, on, frame) {
  const { dialog } = frame, key = keyOf(a), login = dialog.logins.of(a), pooled = a.pools.length > 0;
  const near = (on || key === dialog.hovered) && !dialog.removal.runs(a);
  const name = identity(a, detailLine(a, dialog.logins.result(a)), on, [
    ...(near && optional(a, login) ? [actionButton(a, frame)] : []), ...(near && removable(a) ? [removeButton(a, frame)] : []),
  ], frame);
  const usage = h_flex().flex_none().gap(10)
    .child(pooled ? blank("5h") : usageCell(`acc-5h-${key}`, a.fiveHour, "5h", on, frame, missingTip(a, a.fiveHour)))
    .child(pooled ? blank("week") : usageCell(`acc-week-${key}`, a.week, "week", on, frame, missingTip(a, a.week)));
  const age = ageCell(a, on, frame);
  if (dialog.narrow) return v_flex().flex_none().child(name.child(age)).when(!pooled, (el) => el.child(usage.justify_end()));
  return h_flex().h(TWO_LINES).flex_none().gap(10).items_center().child(name.flex_1().min_w(0)).child(usage).child(age);
}

/** One of agy's pools, below its account. @param {Account["pools"][number]} p @param {string} key @param {boolean} on @param {Frame} frame */
function poolLine(p, key, on, frame) {
  const label = div().min_w(0).truncate().text_color(faint(on, frame.t)).child(p.label);
  const cells = [usageCell(`acc-5h-${key}-${p.label}`, p.fiveHour, "5h", on, frame), usageCell(`acc-week-${key}-${p.label}`, p.week, "week", on, frame)];
  if (frame.dialog.narrow) return v_flex().flex_none().child(label).child(h_flex().h(TWO_LINES).justify_end().gap(10).items_center().children(cells));
  return below().h(TWO_LINES).child(label.flex_1()).children(cells).child(blank("updated"));
}

/** What is wrong with an account and its action, its removal that runs, or that a login from here has just connected it. @param {Account} a @param {Frame} frame */
function stateLine(a, frame) {
  const { dialog, t } = frame, login = dialog.logins.of(a);
  if (dialog.removal.runs(a)) return below().child(progress("Removing…", t));
  if (keyOf(a) === dialog.logins.connected) return below().gap(5).text_color(t.ansi2).child(icon(chromeIcon("circle-check"), 13)).child("Connected");
  if (!actionOf(a, login) || optional(a, login)) return null;
  const problem = login === "expired" && !a.status ? "Login expired." : STATUS_TEXT[a.status];
  return below().when(Boolean(problem), (el) => el.child(problem)).child(actionButton(a, frame));
}

/** @param {Account} a @param {Frame} frame */
function label(a, { dialog, now }) {
  const says = rowLabel(a, now, home(), { refresh: dialog.accounts.refreshState(a, now), login: dialog.logins.result(a) });
  return dialog.removal.runs(a) ? `${says} Removing.` : says;
}

/** @param {Account} a @param {number} i @param {Frame} frame */
function accountItem(a, i, frame) {
  const { dialog } = frame, key = keyOf(a), on = i === dialog.cursor.at, note = noteOf(a, home()), state = stateLine(a, frame);
  const more = [
    ...a.pools.map((p) => poolLine(p, key, on, frame)), ...(state ? [state] : []), ...(note ? [below().line_height("18px").child(div().flex_1().min_w(0).child(note))] : []),
  ];
  return item(a, i, label(a, frame), [accountLine(a, on, frame), ...more], frame).gap(4).when(more.length > 0 || dialog.narrow, (el) => el.pb(8))
    .on_hover((over, cx) => dialog.hover(key, over, cx));
}

/** A removed account whose history is kept. @param {Account} a @param {number} i @param {Frame} frame */
function keptItem(a, i, frame) {
  const { dialog, t } = frame, on = i === dialog.cursor.at, detail = historyLine({ email: a.account, sessions: a.sessions });
  const buttons = dialog.removal.runs(a) ? [progress("Removing…", t)] : [actionButton(a, frame), removeButton(a, frame)];
  const parts = dialog.narrow ? [identity(a, detail, on, [], frame), h_flex().flex_none().pb(8).gap(6).justify_end().children(buttons)] : [identity(a, detail, on, buttons, frame)];
  return item(a, i, label(a, frame), parts, frame);
}

/** A line of a tool that Enter or a click runs: its connect row, or the one that opens and closes its kept history. @param {ToolRow} row @param {number} i @param {string} glyph @param {string} text @param {Frame} frame @param {string} [says] */
const toolItem = (row, i, glyph, text, frame, says = text) => item(row, i, says, [
  h_flex().h(DIALOG_ROW).flex_none().gap(GAP).items_center().child(icon(chromeIcon(glyph), MARK).text_color(frame.t.muted)).child(div().flex_1().min_w(0).truncate().child(text)),
], frame);

/** @param {Section} section @param {Frame} frame */
function heading({ name, accounts }, { dialog, t }) {
  const title = sectionTitle(name, t).flex_1().min_w(0).px(SIDE).pt(14).pb(4).gap(10), columns = /** @type {const} */ (["5h", "week", "updated"]);
  if (!accounts.length) return h_flex().flex_none().child(title);
  return h_flex().flex_none().child(title.child(div().flex_1()).children((dialog.narrow ? columns.slice(2) : columns).map((column) => div().w(WIDTHS[column]).flex_none().text_right().font_semibold().child(column))));
}

/** A row of the list, as the cursor has it. @param {CursorRow} row @param {number} i @param {Section | undefined} section of its tool @param {Frame} frame */
function rowItem(row, i, section, frame) {
  if (!("row" in row)) return (row.status === "removed" ? keptItem : accountItem)(row, i, frame);
  if (row.row === "connect") return toolItem(row, i, "plus", `Connect ${section.name} account…`, frame);
  if (row.row !== "kept") return toolItem(row, i, row.row === "use" ? "folder" : "folder-plus", WAYS[row.row].row, frame);
  const open = frame.dialog.cursor.open.has(row.tool), text = `Kept history (${section.kept.length})`;
  return toolItem(row, i, open ? "chevron-down" : "chevron-right", text, frame, `${section.name}, ${text}, ${open ? "open" : "closed"}`);
}

/** The children of the list: the rows of the cursor, and what is between them. `cursorAt` is the one to scroll to. @param {Section[]} shown @param {Frame} frame */
function items(shown, frame) {
  const { cursor } = frame.dialog;
  /** @type {Element[]} */
  const children = [];
  let cursorAt = -1;
  cursor.rows.forEach((row, i) => {
    const section = shown.find(({ tool }) => tool === row.tool), empty = "row" in row && row.row === "connect" && emptyNote(section);
    if (row.tool !== cursor.rows[i - 1]?.tool) children.push(section ? heading(section, frame) : div().flex_none().h(14));
    if (empty) children.push(div().flex_none().px(SIDE).py(4).text_color(frame.t.muted).child(empty));
    if (i === cursor.at) cursorAt = children.length;
    children.push(rowItem(row, i, section, frame));
  });
  return { children, cursorAt };
}

/** Why no account shows, or null. @param {Section[]} shown @param {Dialog} dialog @returns {State | null} */
function nothing(shown, dialog) {
  const { failed, loading, installed } = dialog.accounts;
  if (failed) return { kind: "failed", title: "Cannot read the accounts", text: sentence(failed), action: tryAgain("Read the accounts again", (cx) => dialog.pressRefresh(cx)) };
  if (loading || !shown.length && !installed) return { kind: "loading", title: "Loading accounts…" };
  return shown.length ? null : { title: "No tool is installed", text: "Accounts are for Claude Code, Codex, Antigravity and Grok. Install one of them, then open this again." };
}

/** @param {Frame} frame */
function refreshButton({ dialog, t, now }) {
  const { failed, loading, refreshing, list: known } = dialog.accounts, list = known ?? [], busy = Boolean(refreshing);
  const about = failed ? "Reads the accounts again (Ctrl-R)" : busy ? "Reads the usage of the accounts now" : loading ? "The accounts load now" : refreshTip(list, now);
  return textButton({ id: "acc-refresh", text: "Refresh", about, busy, off: !failed && !list.some((a) => due(a, now)), press: (cx) => dialog.pressRefresh(cx) }, t);
}

/** The title, what the dialog is for and the list. @param {Dialog} dialog @param {Theme} t */
export function accountList(dialog, t) {
  const shown = dialog.accounts.sections(), frame = { dialog, t, now: Date.now() / 1000 }, state = nothing(shown, dialog);
  const { children, cursorAt } = state ? { children: [stateNote(state, t)], cursorAt: -1 } : items(shown, frame);
  dialog.cursor.reveal(cursorAt);
  return [
    dialogTitle("Accounts", () => dialog.dismiss(), t, { extras: [refreshButton(frame)] }),
    ...(dialog.short ? [] : [div().flex_none().line_height("18px").text_color(t.muted)
      .child("Your accounts and their limits. Usage refreshes when you open this, if it is some minutes old.")]),
    // The text of the items is in line with the title, and the scrollbar is in the space at the right.
    v_flex().flex_1().min_h(0).when(!state && !dialog.narrow && !dialog.short, (el) => el.ml(-SIDE).mr(-14))
      .child(v_flex().id("acc-list").flex_1().min_h(0).when(!state, (el) => el.pr(SIDE)).overflow_y_scrollbar().mode("always").track_scroll(dialog.cursor.scroll)
        .role("list_box").accessibility_label("Accounts").children(children)),
  ];
}
