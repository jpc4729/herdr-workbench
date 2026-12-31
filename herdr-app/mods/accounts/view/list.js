// The list of the Accounts dialog: for each tool a heading, its accounts with their usage, the line that connects
// another one, and its kept history.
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
import { toolLogo } from "./logo.js";
import {
  ACTIONS, STATUS_TEXT, actionOf, ageText, detailLine, due, emptyNote, failTip, historyLine, keyOf, missingTip, optional, refreshTip, removable, rowLabel, shareNote,
} from "../model.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Account, Usage } from "../../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { CursorRow, Section, ToolRow } from "../model.js" */
/** @typedef {import("../main.js").default} Accounts */
/** What each part of the list draws with. `now` is in seconds. @typedef {{ dialog: Accounts, t: Theme, now: number }} Frame */

// The widths of the usage columns, which the headings share.
const WIDTHS = { "5h": 58, week: 74, updated: 54 };
const SIDE = 10;
// Where the text below the name of an account starts.
const INSET = MARK + GAP;

/** A second line that is empty keeps its height, so both lines of every cell stay in line. @param {string} text */
const line2 = (text) => text || "\u00a0";

/** One item of the list, which a click selects. Its color covers all that belongs to it. @param {CursorRow} row @param {number} i its place among the rows @param {string} label @param {Element[]} parts @param {Frame} frame */
function item(row, i, label, parts, { dialog, t }) {
  const on = i === dialog.at;
  // A shrunk item would make the scroll range too short and cut the last one off.
  return v_flex().id(`acc-${keyOf(row)}`).flex_none().px(SIDE).rounded(4).cursor_pointer()
    .role("list_box_option").aria_selected(on).accessibility_label(label)
    .when(on, (el) => el.bg(t.selected).aria_active_descendant()).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => dialog.select(row, i, cx))
    .children(parts);
}

/** A button of an account, which does not select its item. @param {string} id @param {string} text @param {string} about @param {(cx: Context) => void} press @param {Theme} t */
const itemButton = (id, text, about, press, t) => textButton({ id, text, about, press: (cx) => { cx.stop_propagation(); press(cx); } }, t);

/** @param {Account} a @param {Frame} frame */
function actionButton(a, { dialog, t }) {
  const { text, about } = ACTIONS[actionOf(a, dialog.loginOf(a))];
  return itemButton(`acc-login-${keyOf(a)}`, text, `${about(accountName(a.tool, a.id))} (Enter)`, (cx) => dialog.activate(a, cx), t);
}

/** @param {Account} a @param {Frame} frame */
function removeButton(a, { dialog, t }) {
  const kept = a.status === "removed", account = accountName(a.tool, a.id);
  return itemButton(`acc-remove-${keyOf(a)}`, kept ? "Delete history…" : "Remove…", `${kept ? `Asks before it deletes the history of ${account}` : `Asks before it removes ${account}`} (Delete)`, (cx) => dialog.openRemove(a, cx), t);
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
  const state = dialog.refreshState(a, now), age = ageText(a.saved, now);
  const cell = h_flex().id(`acc-age-${keyOf(a)}`).gap(3).items_center().text_size(SMALL).text_color(faint(on, t));
  const mark = state === "refreshing" ? cell.accessibility_label("Refreshing").child(spinner(t.muted))
    : state === "failed" ? cell.text_color(t.blocked).tooltip(failTip(a, now, dialog.failReason(a))).child(icon(chromeIcon("x"), 11)).child(age)
      : cell.when(state === "stale", (el) => el.child(icon(chromeIcon("clock"), 11))).child(age);
  return v_flex().w(WIDTHS.updated).flex_none().items_end().gap(2).child(mark).child(line2(""));
}

/** The logo, the name and the second line of an account, with `end` at the right of them. @param {Account} a @param {string} detail @param {boolean} on @param {Element[]} end @param {Frame} frame */
function identity(a, detail, on, end, { dialog, t }) {
  const key = keyOf(a), tip = a.status === "removed" ? detail : a.state === "out" || a.state === "unreadable" ? null : a.account || null;
  return h_flex().h(TWO_LINES).flex_none().gap(GAP).items_center().child(toolLogo(dialog.agents, a.tool, t))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().id(`acc-name-${key}`).truncate().tooltip([a.id, a.home && tilde(a.home, home())].filter(Boolean).join("\n")).child(accountName(a.tool, a.id)))
      .child(div().id(`acc-detail-${key}`).truncate().text_size(SMALL).text_color(a.state === "unreadable" ? t.blocked : faint(on, t)).when(Boolean(tip), (el) => el.tooltip(tip)).child(detail)))
    .children(end);
}

/** The name, the usage and its age. In a narrow dialog, the usage is below the name. @param {Account} a @param {boolean} on @param {Frame} frame */
function accountLine(a, on, frame) {
  const { dialog } = frame, key = keyOf(a), login = dialog.loginOf(a), pooled = a.pools.length > 0;
  const near = (on || key === dialog.hovered) && !dialog.removal.runs(a);
  const name = identity(a, detailLine(a, home(), dialog.loginResult(a)), on, [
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
  const { dialog, t } = frame, login = dialog.loginOf(a);
  if (dialog.removal.runs(a)) return below().child(progress("Removing…", t));
  if (keyOf(a) === dialog.connected) return below().gap(5).text_color(t.ansi2).child(icon(chromeIcon("circle-check"), 13)).child("Connected");
  if (!actionOf(a, login) || optional(a, login)) return null;
  const problem = login === "expired" && !a.status ? "Login expired." : STATUS_TEXT[a.status];
  return below().when(Boolean(problem), (el) => el.child(problem)).child(actionButton(a, frame));
}

/** @param {Account} a @param {Frame} frame */
function label(a, { dialog, now }) {
  const says = rowLabel(a, now, home(), { refresh: dialog.refreshState(a, now), login: dialog.loginResult(a) });
  return dialog.removal.runs(a) ? `${says} Removing.` : says;
}

/** @param {Account} a @param {number} i @param {Frame} frame */
function accountItem(a, i, frame) {
  const { dialog } = frame, key = keyOf(a), on = i === dialog.at, shares = shareNote(a), state = stateLine(a, frame);
  const more = [
    ...a.pools.map((p) => poolLine(p, key, on, frame)), ...(state ? [state] : []), ...(shares ? [below().line_height("18px").child(div().flex_1().min_w(0).child(shares))] : []),
  ];
  return item(a, i, label(a, frame), [accountLine(a, on, frame), ...more], frame).gap(4).when(more.length > 0 || dialog.narrow, (el) => el.pb(8))
    .on_hover((over, cx) => {
      if (over) dialog.hovered = key;
      else if (dialog.hovered === key) dialog.hovered = null;
      cx.notify();
    });
}

/** A removed account whose history is kept. @param {Account} a @param {number} i @param {Frame} frame */
function keptItem(a, i, frame) {
  const { dialog, t } = frame, on = i === dialog.at, detail = historyLine({ email: a.account, sessions: a.sessions });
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

/** The children of the list, and which of them has the cursor, to scroll to it. @param {Section[]} shown @param {Frame} frame */
function items(shown, frame) {
  const { dialog, t } = frame;
  /** @type {Element[]} */
  const children = [];
  let i = 0, cursorAt = -1;
  /** @param {(i: number) => Element} draw */
  const add = (draw) => {
    if (i === dialog.at) cursorAt = children.length;
    children.push(draw(i++));
  };
  for (const section of shown) {
    const { tool, name, kept } = section, empty = emptyNote(section);
    children.push(heading(section, frame));
    for (const a of section.accounts) add((i) => accountItem(a, i, frame));
    if (empty) children.push(div().flex_none().px(SIDE).py(4).text_color(t.muted).child(empty));
    add((i) => toolItem({ tool, row: "connect" }, i, "plus", `Connect ${name} account…`, frame));
    if (!kept.length) continue;
    const open = dialog.open.has(tool), text = `Kept history (${kept.length})`;
    add((i) => toolItem({ tool, row: "kept" }, i, open ? "chevron-down" : "chevron-right", text, frame, `${name}, ${text}, ${open ? "open" : "closed"}`));
    if (open) for (const a of kept) add((i) => keptItem(a, i, frame));
  }
  return { children, cursorAt };
}

/** What shows in place of the list, or null. @param {Section[]} shown @param {Frame} frame */
function instead(shown, { dialog, t }) {
  if (dialog.failed) return stateNote({ kind: "failed", title: "Cannot read the accounts", text: sentence(dialog.failed), action: tryAgain("Read the accounts again", (cx) => dialog.retry(cx)) }, t);
  if (dialog.loading() || !shown.length && !dialog.installed) return stateNote({ kind: "loading", title: "Loading accounts…" }, t);
  return shown.length ? null : stateNote({ title: "No tool is installed", text: "Accounts are for Claude Code, Codex, Antigravity and Grok. Install one of them, then open this again." }, t);
}

/** @param {Frame} frame */
function refreshButton({ dialog, t, now }) {
  const list = dialog.list ?? [], busy = Boolean(dialog.refreshing);
  const about = dialog.failed ? "Reads the accounts again (Ctrl-R)" : busy ? "Reads the usage of the accounts now" : dialog.loading() ? "The accounts load now" : refreshTip(list, now);
  return textButton({ id: "acc-refresh", text: "Refresh", about, busy, off: !dialog.failed && !list.some((a) => due(a, now)), press: (cx) => dialog.refresh(cx) }, t);
}

/** The title, what the dialog is for and the list. @param {Accounts} dialog @param {Section[]} shown @param {Theme} t */
export function accountList(dialog, shown, t) {
  const frame = { dialog, t, now: Date.now() / 1000 }, note = instead(shown, frame), { children, cursorAt } = note ? { children: [note], cursorAt: -1 } : items(shown, frame);
  dialog.reveal(cursorAt);
  return [
    dialogTitle("Accounts", () => dialog.close(), t, { extras: [refreshButton(frame)] }),
    ...(dialog.short ? [] : [div().flex_none().line_height("18px").text_color(t.muted)
      .child("Your accounts and their limits. Usage refreshes when you open this, at most every 5 minutes per account.")]),
    // The text of the items is in line with the title, and the scrollbar is in the space at the right.
    v_flex().flex_1().min_h(0).when(!note && !dialog.narrow && !dialog.short, (el) => el.ml(-SIDE).mr(-14))
      .child(v_flex().id("acc-list").flex_1().min_h(0).when(!note, (el) => el.pr(SIDE)).overflow_y_scrollbar().mode("always").track_scroll(dialog.scroll)
        .role("list_box").accessibility_label("Accounts").children(children)),
  ];
}
