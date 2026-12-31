// The rows of Spaces: each repo with its checkouts, other folders, their sessions with the sub-agents, and the computers
// that are offline.
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { run } from "herdr";
import { show } from "../../host.js";
import { copyPath, startIn } from "../actions.js";
import { countParts, menuCaption, placeLabel, placeTip } from "./checkout.js";
import { placeGroups, remoteGroups, repoGroups, sessionGroups } from "./menus.js";
import { placeName, sessionLabel } from "../model.js";
import { pickBox, pickOf } from "../sessions/picked.js";
import { addButton, alertButton, changesDot, countChip, foldButton, lastColumn, marks, noFold, offscreen, pad } from "./rows.js";
import { summary, summaryDetail, waitingMenu } from "../sessions/waiting.js";
import { kidsDetail } from "../../../../shared/sessions/live/agents.js";
import { RING } from "../../../../shared/ui/lists/focus.js";
import { ICON, icon } from "../../../../shared/ui/icon.js";
import { PANEL_ROW, SMALL, TEXT, faint, focusRing } from "../../../../shared/ui/look.js";
import { kidsChip, more, rowNote, sessionLine, hoverRow } from "../../../../shared/ui/lists/session-row.js";
import { stateNote } from "../../../../shared/ui/layout/state.js";
import { symbol } from "../../../../shared/ui/icons/status.js";
import { capital } from "../../../../shared/words.js";

/** @import { Element } from "gpui-kit" */
/** @import { Actions } from "../../git/actions.js" */
/** @import { Git } from "../../git/checkout/commands.js" */
/** @import { Entry, Group, Kid, Place, Row } from "../model.js" */
/** @import { Pick } from "../sessions/picked.js" */
/** @import { RowAction, RowMenu, View } from "./rows.js" */
/** @import { RowKeys } from "../../../../shared/ui/lists/focus.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Machine } from "../../../../shared/sessions/live/agents.js" */
/**
 * `about` is the tooltip, and `said` comes before it for a screen reader. `branch` and `note` follow the name. `status` is what the “+” (`add`) covers, and the
 * alert stays. `start` is what a click does in place of a fold, and `hold` what a steady press does.
 * @typedef {{ icon: string, about: string, said?: string, depth: number, label: string, branch?: string | null, note?: string, kept?: boolean, alert?: Element | null, status?: Element[],
 * add?: { about: string, press: RowAction } | null, menu?: RowMenu | null, start?: RowAction | null, hold?: RowAction | null }} Folder
 */
/** `left`: in px. `lines` are those of a sub-agent. @typedef {{ label: string, left: number, lines?: string[], press: RowAction, menu: RowMenu | null, chip?: Element | null, pick?: Pick | null, fold?: RowKeys["fold"] }} Leaf */

/** In px: how far the rows of a narrow sidebar go to the right. */
const TIGHT_LEVEL = 12, TIGHT_LEAF = 28;

/** A repo, a checkout, a folder or a place on another computer. A click, Enter and the arrow fold or unfold it, and so do ← and →. @param {View} view @param {Group | Place} row @param {Folder} folder @param {Theme} t @param {boolean} visible */
function folderRow(view, row, { icon: file, about, said, depth, label, branch, note, kept, alert, status = [], add, menu, start, hold }, t, visible) {
  const { id, key } = row, folded = !start && view.folded.has(key), on = folded && row.selected, soft = faint(on, t);
  const totals = folded && row.count ? summaryDetail(row) : null, tip = totals ? `${totals}\n${about}` : about, spoken = said ? `${said}\n${tip}` : tip;
  /** @type {RowAction} */
  const fold = (cx) => view.fold(key, cx);
  /** @type {RowKeys} */
  const keys = { activate: start ?? fold, menu: menu ? (cx) => view.openMenu(id, cx, menu) : undefined, fold: start ? undefined : (shut, cx) => view.setFolded(key, shut, cx) };
  view.focus.handle(id); // before that of the count, so that the tab stops keep their order
  const count = totals ? summary(view, row, totals, t, visible) : null;
  if (!visible) {
    const parent = offscreen(view.focus, id, spoken, keys);
    return count ? parent.child(count) : parent;
  }
  const reached = view.hovered === id || view.holdsKeyboard(id), left = view.tight ? 4 + TIGHT_LEVEL * depth : pad(depth);
  const element = h_flex().id(id).h(PANEL_ROW).flex_none().pl(left - RING).pr(2 - RING).gap(view.tight ? 3 : 5).items_center().rounded(4).cursor_pointer().text_size(TEXT)
    .tooltip(tip).role("button").accessibility_label(spoken)
    .when(Boolean(menu), (el) => el.on_mouse_down("right", (_e, cx) => view.openMenu(id, cx, menu)))
    .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => { if (!view.drag.endsHold(id)) keys.activate(cx); })
    .child(start ? noFold() : foldButton(id, folded, fold, t))
    .child(icon(file).text_color(depth || branch ? t.muted : t.foreground))
    .child(h_flex().flex_1().min_w(view.tight ? 16 : 30).overflow_hidden().items_center().gap(4)
      .child(div().flex_initial().min_w(0).truncate().text_color(t.foreground).child(label))
      .when(Boolean(kept), (el) => el.child(icon(ICON.pin, 11).text_color(soft)))
      .when(Boolean(note), (el) => el.child(div().flex_none().text_size(SMALL).text_color(soft).child(note)))
      .when(Boolean(branch && branch !== label), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(soft).child(branch))))
    .children([alert, ...(reached && add ? [addButton(view, id, add, t)] : status), count, menu && more(view, id, menu, t)].filter(Boolean));
  return view.focus.focusable(view.drag.holdable(element, id, hold ?? null), id, keys, t, tip)
    .when(Boolean(totals && view.menu?.scope === key), (el) => el.relative().child(waitingMenu(view, row)));
}

/** A repo with its open checkouts, or one that the user keeps in the list without a session. @param {View} view @param {Group} g @param {Theme} t */
export function repoRow(view, g, t, visible = true) {
  const start = () => view.openStart({ repo: g.key, path: g.path }), empty = !g.places.length;
  const kept = Boolean(view.startData.pins?.some((p) => p.key === g.key));
  return folderRow(view, g, {
    icon: ICON.reveal, label: g.label, depth: 0, kept, about: [empty ? `Choose a checkout of ${g.key}` : g.key, kept && "Stays in the list"].filter(Boolean).join("\n"),
    add: { about: "New session in a checkout…", press: start }, start: empty ? start : null,
    menu: { title: g.label, groups: () => repoGroups(view, g, kept), history: { repo: g.key } },
  }, t, visible);
}

/** What the alert of a checkout says and does: a stopped merge, its last failure or the last fetch error of its repo. @param {View} view @param {Place} x @param {Git} git @param {Actions | null} acts @param {Theme} t */
function alertOf(view, x, git, acts, t) {
  const { engine } = view, failed = engine.failed.get(x.path), last = engine.fetched.get(git.common);
  /** @param {string} about @param {RowAction} press */
  const alert = (about, press) => alertButton(`git-alert-${x.id}`, about, press, t);
  if (git.conflict) return alert(`${acts.pull.tip}. Click to open Git.`, (cx) => view.host.openConflict(x.path, cx));
  const output = () => engine.openGitFor("output", x.path);
  if (failed) return alert(`${capital(failed.op.startsWith("abort") ? "abort" : failed.op)} failed: ${failed.error}. Click for the Git output.`, output);
  return last?.error ? alert(`Fetch failed: ${last.error}. Click for the Git output.`, output) : null;
}

/** A checkout, a folder or a place on another computer. `repo` is the key of its group, if it is in one. @param {View} view @param {Place} x @param {number} depth @param {string | null} repo @param {Theme} t */
export function placeRow(view, x, depth, repo, t, visible = true) {
  const { engine } = view, label = placeName(x), local = Boolean(x.path && !x.machine), git = local ? engine.git.get(x.path) ?? null : null;
  const pr = git && (!x.branch || git.branch === x.branch) ? engine.prOf(x.path) : null;
  // Only the tip of a conflict or a network operation that runs needs the actions.
  const acts = visible && git && (git.conflict || engine.net.has(git.common)) ? engine.actionsOf(x.path, git, null) : null;
  const on = view.folded.has(x.key) && x.selected, remote = Boolean(x.path && x.machine);
  /** @type {RowMenu | null} */
  const menu = remote ? { title: label, groups: () => remoteGroups(view, x) } : !local ? null : {
    title: label, groups: () => placeGroups(view, x, git, pr, repo), caption: git ? () => menuCaption(git, engine.fetchedAgo(git.common)) : undefined,
    // A checkout that was not read yet loads them too, for when its read lands.
    path: engine.git.get(x.path) === null ? null : x.path, history: { path: x.path },
    busy: Boolean(visible && git && (engine.busy.has(git.gitDir) || (acts && ["pull", "push", "fetch", "sync"].some((op) => acts[op].busy)))),
  };
  return folderRow(view, x, {
    icon: git || depth || x.branch ? ICON.checkout : ICON.reveal, label, branch: x.branch, note: pr ? `#${pr.number}` : "", depth, menu,
    about: placeTip(x, local, pr), said: local ? placeLabel(x.label, x.branch, git, pr) : "",
    add: x.path ? { about: remote ? "New or saved session…" : "New session…", press: () => startIn(view, x, repo) } : null,
    hold: local ? (cx) => copyPath(view, x, cx) : null,
    alert: visible && git ? alertOf(view, x, git, acts, t) : null,
    status: visible && git ? [...(countParts(git).length ? [countChip(x.id, git, on, t)] : []), ...(git.dirty ? [changesDot(x.id, on, t)] : [])] : [],
  }, t, visible);
}

/** A session or a sub-agent. @param {View} view @param {string} id @param {Row} x @param {Leaf} leaf @param {Theme} t @param {boolean} visible */
function leafRow(view, id, x, { label, left, lines, press, menu, chip, pick, fold }, t, visible) {
  const tip = [x.detail ?? x.title, "kidStatus" in x && kidsDetail(x.kids)].filter(Boolean).join("\n"), said = pick?.on ? `${tip}\nSelected` : tip;
  const over = "exited" in x && x.exited;
  /** @type {RowKeys} */
  const keys = over ? { activate() {} } : { activate: press, menu: menu ? (cx) => view.openMenu(id, cx, menu) : undefined, pick: pick?.toggle, fold };
  if (!visible) return offscreen(view.focus, id, said, keys);
  const { state, tool } = marks(x, t);
  const row = sessionLine({
    id, left: view.tight ? Math.min(left, TIGHT_LEAF) : left, tight: view.tight, selected: x.selected, about: tip, said, lines, tool, title: label, status: x.status,
    state: pick?.shown ? pickBox(pick, id, label, t).mx(-4) : state, notes: x.mark ? [rowNote(id, x.mark, view.wide, t)] : [], chip, last: lastColumn(view, id, menu, pick ?? null, state, t),
    press: over ? null : (cx) => { if (!view.focus.endsPick(id)) press(cx); }, menu: over ? null : (cx) => view.openMenu(id, cx, menu),
  }, t);
  return view.focus.focusable(row, id, keys, t, tip);
}

/** @param {View} view @param {Entry} e @param {Place} place @param {number} depth @param {boolean} open @param {string | null} target @param {Theme} t */
export function sessionRow(view, e, place, depth, open, target, t, visible = true) {
  const label = sessionLabel(e.title, place), kids = e.kids.length ? { shown: open, toggle: (/** @type {import("gpui-kit").Context} */ cx) => view.toggleHerd(e, open, target, cx) } : null;
  return leafRow(view, e.id, e, {
    label, left: pad(depth), press: () => show(e), pick: pickOf(view, e.id, e, place), fold: kids ? (shut, cx) => { if (shut === open) kids.toggle(cx); } : undefined,
    menu: { title: e.title, groups: () => sessionGroups(view, e, kids) },
    chip: visible && kids ? kidsChip({ id: e.id, kids: e.kids, open, selected: e.selected, toggle: kids.toggle }, t) : null,
  }, t, visible);
}

/** A sub-agent. Its first line starts below the state of its session, at `depth`. One that a jump only peeked at has a light mark. @param {View} view @param {Kid} k @param {number} depth @param {boolean} peeked @param {Theme} t */
export function kidRow(view, k, depth, peeked, t, visible = true) {
  const id = `sub-${k.terminal}`;
  const row = leafRow(view, id, k, {
    label: k.title, left: pad(depth) + 3, lines: k.lines, press: () => show(k), menu: k.exited ? null : { title: k.title, groups: () => sessionGroups(view, k) },
  }, t, visible);
  return visible ? row.on_hover((on, cx) => hoverRow(view, id, on, cx)).when(peeked && !k.selected, (el) => el.bg(t.hover)) : row;
}

/** A computer that shows none of its sessions. Herdr has no command to connect again, but its Settings list the computers. @param {View} view @param {string} id @param {Machine} machine @param {Theme} t */
export function machineRow(view, id, { name, layout }, t, visible = true) {
  const loading = layout === "loading", state = loading ? "Loading" : "Offline";
  const about = loading ? `Herdr reads the sessions of ${name}` : `Herdr cannot reach ${name}, so its sessions do not show. Click to open the computers in Settings.`;
  const keys = { activate: () => run("app.settings", { section: "machines" }) }, said = `${name}, ${state}. ${about}`;
  if (!visible) return offscreen(view.focus, id, said, keys);
  const row = h_flex().id(id).h(PANEL_ROW).flex_none().pl(pad(0) - RING).pr(8 - RING).gap(5).items_center().rounded(4).cursor_pointer().text_size(TEXT)
    .role("button").tooltip(about).accessibility_label(said).hover((s) => s.bg(t.hover)).on_click(keys.activate)
    .child(noFold()).child(symbol("server").text_color(t.muted))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name))
    .child(symbol(loading ? "loader" : "cloud-off").text_color(t.muted)).child(div().flex_none().text_size(SMALL).text_color(t.muted).child(state));
  return view.focus.focusable(row, id, keys, t, about);
}

const FIND = "Search sessions or go to a view";
/** It looks like a field, but opens the popup that searches. @param {View} view @param {Theme} t */
export const findButton = (view, t) => focusRing(Button.new("repo-search"), t, t.muted).mx(8).mb(6).flex().flex_none().h(28).px(8).gap(6).items_center().justify_start().rounded(4)
  .bg(t.background).text_size(TEXT).text_color(t.muted).cursor_pointer().tooltip(FIND).accessibility_label(FIND).hover((s) => s.text_color(t.foreground)).on_click(() => view.openSearch())
  .child(icon(ICON.search)).child(div().flex_1().min_w(0).truncate().line_height("18px").child(FIND));

/** @param {Theme} t */
export const emptySpaces = (t) => div().id("spaces-empty").py(14).px(8).child(stateNote({
  title: "No spaces open", text: "Start a session in a repo or a folder.", action: { id: "first-session", text: "New session…", press: () => run("workbench-spaces.new") },
}, t));
