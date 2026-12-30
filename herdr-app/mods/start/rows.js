// Draws the rows of the popup, the facts and questions above them, and the branch list. main.js has the state
// and what a row does.

import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, v_virtual_list, VirtualListScrollHandle, Scrollbar } from "gpui-base";
import { home, settings } from "herdr";
import { spacesIcon, tilde } from "../../shared/paths.js";
import { lineAt, listLines, hasActions, ACTIONS_KEY, loadingText, failedText } from "./model.js";
import { stateHint } from "./branches.js";
import { sessionsAt, gitLine, sessionsLine, submoduleText } from "./actions.js";

/** @import { Color, Context, Element, MouseButtonEvent, MouseMoveEvent } from "gpui-kit" */
/** @import { InputState } from "gpui-base" */
/** @import { KnownAgent, Lists, ListLine, Profile, Repo, Row, Usage } from "./model.js" */
/** @import { Hints } from "./branches.js" */
/** @import { ActionInput, ActionRow, PendingLoss, Session } from "./actions.js" */
/** @typedef {Record<string, Color>} Theme */
/** @typedef {ReturnType<typeof rowSizes>} Sizes */
/**
 * What a row needs besides its own data: `upstreams`, `wt` and `prs` are the hints of the branch list.
 * @typedef {{
 *   sizes: Sizes, agent: (tool: string) => KnownAgent, checkingFolder: boolean, sessions: Session[],
 * } & Pick<Hints, "upstreams" | "wt" | "prs">} RowContext
 */

export const ROW_HEIGHT = 26;
export const SECTION_HEIGHT = 24;
// The width of a branch row's actions lane and the row's padding after it.
const ACTIONS_LANE = 20;
const ROW_PAD = 8;
// Window px of an event position or bounds in the px a script writes, as
// sizes and scroll offsets are.
/** @param {number} px */
const scriptPx = (px) => px / (Number(settings().zoom) || 1);
/** @param {string} path */
const iconAt = (path) => svg(path).size(14).flex_none();
/** @param {string} name */
export const icon = (name) => iconAt(`mods/workspace-chrome/${name}.svg`);

// The widths of the columns in a popup of `width` px. Below 300 px the regular
// columns leave less than 82 px for a profile name. `project` leaves room for projectButton.
/** @param {number} width @param {boolean} [project] */
export const rowSizes = (width, project = false) => ({
  gap: width < 300 ? 4 : 9,
  hint: width / 3,
  usage: width < 300 ? 34 : 44,
  showResets: width >= 240,
  state: width < 300 ? 52 : 84,
  button: project ? 22 : 0,
  showTag: width >= 360,
});

// The tool's entry among the agents the app knows: claude and codex by key,
// agy by the command that starts it.
/** @param {KnownAgent[]} agents @param {string} tool */
export const agentOf = (agents, tool) => agents.find((a) => a.key === tool || a.run?.[0] === tool);

// The tool's logo, as workbench-spaces draws it: a one-color glyph or a picture.
/** @param {KnownAgent} agent @param {Theme} t */
export function logo(agent, t) {
  if (!agent?.icon) return div().w(14).flex_none();
  return agent.tint ? svg(agent.icon).size(14).flex_none().text_color(t.muted) : image(agent.icon).w(14).h(14).flex_none();
}

// A usage column: the percent, in the blocked color from 90%.
/** @param {number} n @param {Theme} t @param {number} width */
const usage = (n, t, width) => div().w(width).flex_none().text_right().text_size(11)
  .text_color(n == null ? t.dim : n >= 90 ? t.blocked : t.muted).child(n == null ? "-" : `${n}%`);
/** @param {string} s @param {Theme} t */
const resets = (s, t) => div().w(52).flex_none().text_right().text_size(11).text_color(t.dim).child(s ?? "-");
/** @param {number} n */
const percent = (n) => (n == null ? "unknown" : `${n}%`);
/** @param {Color} color */
const dot = (color) => div().size(6).flex_none().rounded(3).bg(color);
// A line of the facts above the actions and cleanup rows, which the cursor skips.
/** @param {string} text @param {Color} color */
const fact = (text, color) => div().h(22).flex_none().truncate().text_size(11).text_color(color).child(text);
// The facts line of `step` while its read is not in: why it `failed`, else a spinner.
/** @param {keyof Lists} step @param {string} failed @param {Theme} t */
const unreadFact = (step, failed, t) => (failed ? fact(failedText(step, failed), t.blocked)
  : h_flex().h(22).gap(6).items_center().text_size(11).text_color(t.dim).child(icon("spinner").spin(900)).child(loadingText(step)));
// A cleanup row's box, with the check while `checked`.
/** @param {boolean} checked @param {Theme} t */
const checkBox = (checked, t) => h_flex().size(14).flex_none().items_center().justify_center().rounded(3).border_1()
  .border_color(checked ? t.accent : t.muted)
  .when(checked, (el) => el.bg(t.accent).child(svg("mods/workspace-chrome/check.svg").size(10).text_color(t.background)));
/** @param {string} id @param {string} name @param {Theme} t */
export const sectionHeader = (id, name, t) => div().id(id).h(SECTION_HEIGHT).flex_none().pt(6).px(8)
  .text_size(11).font_semibold().text_color(t.dim).child(name);

// A row's identity in a list, by its kind.
/** @param {Row} r */
export function rowKey(r) {
  if (r.checkout) return `w:${r.checkout.path}`;
  if (r.branch) return `b:${r.branch.branch}`;
  if (r.remote) return `r:${r.remote.base}`;
  if (r.session) return `s:${r.session.pane ?? r.session.space}`;
  if (r.prune) return `p:${r.prune.branch}`;
  return r.act ? `x:${r.act}:${r.deleteBranch ?? ""}` : `a:${r.action}`;
}

/** @type {Partial<Record<ActionRow["act"], string>>} */
const ACT_ICONS = { pr: "git-compare", "create-pr": "git-compare", back: "chevron-left" };

// A row's icon, label (dim for a branch with no checkout or an action that
// is off), the label's `tone`, the cells after the label, its dim hint, and
// the words a screen reader says for those cells.
/** @param {Row} row @param {RowContext} context @param {Theme} t */
function rowParts({ repo, folder, checkout, branch, remote, session, profile, how, provider, action, name, count, act, label, meta, off, prune, checked }, context, t) {
  if (act) {
    const tone = act === "loss" ? t.blocked : null;
    const lead = (ACT_ICONS[act] ? icon(ACT_ICONS[act]) : iconAt(spacesIcon("trash-2"))).text_color(tone ?? t.muted);
    return { lead, label, dim: Boolean(off), tone, hint: off ?? meta, said: [off && "unavailable"] };
  }
  if (prune) {
    const lead = off ? icon("minus").text_color(t.dim) : checkBox(checked, t);
    return { lead, label: prune.branch, dim: Boolean(off), hint: off ?? meta, said: [off ? "skipped" : checked ? "checked" : "not checked"] };
  }
  if (repo) return { lead: icon("folder").text_color(t.muted), label: repo.label, hint: repo.key.split("/")[0], said: [repo.pinned && "pinned"] };
  if (folder) return { lead: icon("folder").text_color(t.muted), label: folder, hint: context.checkingFolder ? "Checking…" : "Open folder" };
  if (checkout) return { lead: icon("git-branch").text_color(t.muted), label: checkout.branch ?? checkout.folder };
  if (branch) return { lead: icon("git-branch").text_color(t.muted), label: branch.branch, dim: true };
  if (remote) return { lead: icon("git-branch").text_color(t.muted), label: remote.branch, dim: true };
  if (session) return { lead: h_flex().w(14).flex_none().justify_center().child(dot(t[session.status] ?? t.muted)), label: `Go to “${session.title}”`, hint: session.status };
  if (profile) return {
    lead: logo(context.agent(profile.tool), t), label: profile.label,
    rest: [
      ...(profile.project && context.sizes.showTag ? [div().flex_none().text_size(11).text_color(t.accent).child("This project")] : []),
      ...usageCells(profile, context.sizes, t),
    ],
    said: [profile.project && "account of this project", how, `5-hour ${percent(profile.fiveHour)}`, `week ${percent(profile.week)}`, profile.resets && `resets ${profile.resets}`],
  };
  if (action === "connect") return { lead: icon("plus").text_color(t.muted), label: "Connect account…" };
  if (provider) return { lead: logo(context.agent(provider), t), label, hint: provider === "agy" ? "May share the system keyring" : null };
  if (action === "terminal") return { lead: icon("terminal").text_color(t.muted), label: "Terminal", hint: "shell" };
  if (action === "saved") return { lead: iconAt(spacesIcon("history")).text_color(t.muted), label: "Saved sessions", hint: "workbench --here" };
  if (action === "create") return { lead: iconAt(spacesIcon("git-branch-plus")).text_color(t.muted), label: `Create worktree “${name}”…` };
  if (action === "cleanup") return { lead: iconAt(spacesIcon("trash-2")).text_color(t.muted), label: `Clean up ${count} merged…` };
  return { lead: icon("plus").text_color(t.muted), label: action === "branch" ? "New worktree…" : "Empty space" };
}

// The lanes after a branch row's label: the sessions there, one state hint,
// and the row's actions while they are `shown`, with the words a screen reader says.
/** @param {Row} r @param {boolean} shown @param {Color} faint @param {RowContext} context @param {Theme} t */
function branchLanes(r, shown, faint, context, t) {
  const c = r.checkout;
  const count = c ? sessionsAt(context.sessions, c.path).length : 0;
  const state = stateHint(r, context);
  const actions = hasActions(r);
  return {
    cells: [
      h_flex().w(22).flex_none().gap(3).items_center().text_size(11).text_color(t.muted)
        .when(count > 0 || Boolean(c?.open), (el) => el.child(dot(t.muted)))
        .when(count > 0, (el) => el.child(String(count))),
      div().w(context.sizes.state).flex_none().text_right().truncate().text_size(11).text_color(state?.tone && state.tone !== "dim" ? t[state.tone] : faint).child(state?.text ?? ""),
      actions && shown ? actionsButton(r, t) : div().w(ACTIONS_LANE).flex_none(),
    ],
    said: [state?.text, count > 0 && `${count} ${count === 1 ? "session" : "sessions"}`, actions && `actions ${ACTIONS_KEY.label}`],
  };
}

// The "…" of a branch row's actions lane, as pinButton is drawn. A row of
// the virtual list can't take its own click: the list's press and click
// handlers open the actions (see BranchList).
/** @param {Row} r @param {Theme} t */
function actionsButton(r, t) {
  const tip = `Worktree actions (${ACTIONS_KEY.label})`;
  return div().id(`actions-${rowKey(r)}`).size(ACTIONS_LANE).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .role("button").tooltip(tip).accessibility_label(tip)
    .child(iconAt(spacesIcon("ellipsis")));
}

// The pin of a repo row, which spins while its write is `pending`.
/** @param {Repo} repo @param {boolean} pending @param {(cx: Context) => void} toggle @param {Theme} t */
export function pinButton({ key, pinned }, pending, toggle, t) {
  const tip = pinned ? "Unpin from the picker and Spaces (Ctrl-S)" : "Pin to the top and keep in Spaces (Ctrl-S)";
  return pinIcon(`pin-${key}`, tip, pinned, pending, toggle, t);
}

/** @param {string} id @param {string} tip @param {boolean} pinned @param {boolean} pending @param {(cx: Context) => void} toggle @param {Theme} t */
function pinIcon(id, tip, pinned, pending, toggle, t) {
  return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(pinned ? t.accent : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .role("button").tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      toggle(cx);
    })
    .child(pending ? icon("spinner").spin(900) : icon(pinned ? "pin-off" : "pin"));
}

// The button that makes an account the one of this project, or clears that. It spins while its write is `pending`.
/** @param {Profile} profile @param {boolean} pending @param {(cx: Context) => void} toggle @param {Theme} t */
export function projectButton({ id, project }, pending, toggle, t) {
  const tip = project ? `Stop using ${id} for this project (Ctrl-S)` : `Use ${id} for this project (Ctrl-S)`;
  return pinIcon(`project-${id}`, tip, project, pending, toggle, t);
}

// An option of the list, as Accounts draws its rows: the cursor's row is
// the selected and active one.
/** @param {string} id @param {Row} r @param {{selected: boolean, hovered?: boolean}} state @param {RowContext} context @param {Theme} t */
export function listRow(id, r, { selected, hovered = false }, context, t) {
  const { lead, label, dim = false, tone = null, rest = [], hint: note, said = [] } = rowParts(r, context, t);
  const c = r.checkout;
  const faint = selected ? t.foreground : t.dim; // the gray is hard to read on the chosen row
  const lanes = c || r.branch || r.remote ? branchLanes(r, selected || hovered, faint, context, t) : { cells: [], said: [] };
  const here = c && (c.open || sessionsAt(context.sessions, c.path).length > 0);
  const description = [label, note, ...said, ...lanes.said].filter(Boolean).join(", ");
  return h_flex().id(id).h(ROW_HEIGHT).flex_none().px(8).gap(context.sizes.gap).rounded(4).items_center().cursor_pointer()
    .text_color(t.foreground)
    .role("list_box_option").aria_selected(selected)
    .accessibility_label(description)
    .when(selected, (el) => el.bg(t.selected).aria_active_descendant())
    .hover((s) => s.bg(t.hover))
    .when(Boolean(r.profile || r.branch || note || r.act || r.prune), (el) => el.tooltip(r.prune?.path ? `${description}\n${r.prune.path}` : description))
    .when(Boolean(c), (el) => el.tooltip(here ? `${c.path}: sessions run here` : c.path))
    .when(Boolean(r.remote), (el) => el.tooltip(r.remote.base))
    .child(lead)
    .child(div().flex_1().min_w(0).truncate().when(dim, (el) => el.text_color(t.muted)).when(Boolean(tone), (el) => el.text_color(tone)).child(label))
    .children(rest)
    .children(lanes.cells)
    .when(note != null, (el) => el.child(div().flex_initial().min_w(0).max_w(context.sizes.hint).truncate().text_size(11).text_color(faint).child(note)));
}

/** @param {Usage} p @param {Sizes} sizes @param {Theme} t */
function usageCells(p, sizes, t) {
  const cells = [usage(p.fiveHour, t, sizes.usage), usage(p.week, t, sizes.usage)];
  if (sizes.showResets) cells.push(resets(p.resets, t));
  return cells;
}

// A second pool of the profile above, as agy has: a line the cursor skips.
/** @param {Usage} p @param {Sizes} sizes @param {Theme} t */
export function poolRow(p, sizes, t) {
  return h_flex().h(22).flex_none().pl(22 + sizes.gap).pr(8).gap(sizes.gap).items_center().text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().text_size(11).child(p.label))
    .when(Boolean(p.resets), (el) => el.tooltip(`${p.label}, resets ${p.resets}`))
    .children(usageCells(p, sizes, t))
    .when(sizes.button > 0, (el) => el.child(div().w(sizes.button).flex_none()));
}

// The field for a new worktree's branch, with the rule's `message`, else a `help` line.
/** @param {InputState} input @param {boolean} focused @param {string | null} message @param {string} help @param {Theme} t */
export function branchField(input, focused, message, help, t) {
  return v_flex().flex_none().gap(4).px(3).py(2)
    .child(h_flex().h(36).px(8).gap(9).items_center().rounded(4).border_1()
      .border_color(message ? t.blocked : focused ? t.accent : t.input).bg(t.background)
      .child(iconAt(spacesIcon("git-branch-plus")).text_color(t.muted))
      .child(Input.new(input).flex_1().h_full().text_size(12).text_color(t.foreground)))
    .child(div().px(8).text_size(11).text_color(message ? t.blocked : t.dim).when(!message, (el) => el.truncate()).child(message ?? help));
}

// The facts above the actions, which the cursor skips: the folder, one git
// line, submodule commits on no remote, the sessions there, why nothing
// remote shows, and a run's message.
/** @param {ActionInput} input @param {string | null} message @param {Theme} t */
export function actionsNote(input, message, t) {
  const { facts } = input;
  const path = (facts ?? input.subject).path;
  const git = facts ? fact(gitLine(facts, input), t.muted) : unreadFact("actions", input.failed, t);
  return v_flex().flex_none().px(8).pb(4)
    .child(fact(path ? tilde(path, home()) : "A local branch with no worktree", t.dim))
    .child(git)
    .when(Boolean(facts?.submodules?.length), (el) => el.child(fact(submoduleText(facts.submodules), t.muted)))
    .when(input.sessions.length > 0, (el) => el.child(fact(sessionsLine(input.sessions), t.dim)))
    .when(input.gh === "missing", (el) => el.child(fact("Could not verify GitHub for this branch. PR and remote actions are unavailable.", t.dim)))
    .when(Boolean(message), (el) => el.child(fact(message, t.blocked)));
}

const CLEANUP_DETAIL = "Removes each worktree and deletes its merged branch. Worktrunk checks each one again before it runs. Branches merged less than 1 day ago wait.";

// The words above the cleanup's rows, which the cursor skips: what it does,
// then a loading, failure or empty line, and a run's message.
/** @param {{rows: boolean, loaded: boolean, failed: string}} state @param {string | null} message @param {Theme} t */
export function cleanupNote({ rows, loaded, failed }, message, t) {
  const status = rows ? null : loaded ? fact("No merged worktrees or branches", t.dim)
    : unreadFact("cleanup", failed, t);
  return v_flex().flex_none().px(8).pb(4).gap(2)
    .child(div().text_size(11).text_color(t.muted).child(CLEANUP_DETAIL))
    .when(Boolean(status), (el) => el.child(status))
    .when(Boolean(message), (el) => el.child(fact(message, t.blocked)));
}

// The question of the loss step: what is lost, what is saved and where,
// and the changed files.
/** @param {PendingLoss["text"]} text @param {string | null} message @param {Theme} t */
export function lossNote({ title, detail, files }, message, t) {
  return v_flex().flex_none().px(8).pb(6).gap(4)
    .child(div().text_size(13).font_semibold().text_color(t.foreground).child(title))
    .child(div().text_size(11).text_color(t.muted).child(detail))
    .children(files.map((f) => div().h(18).truncate().text_size(11).text_color(t.dim).child(f)))
    .when(Boolean(message), (el) => el.child(div().text_size(11).text_color(t.blocked).child(message)));
}

// Keep line numbers for the cursor until the rows or the pinning change.
/** @param {Row[]} rows @param {boolean} pin @param {boolean} scrollWarning */
function branchLayout(rows, pin, scrollWarning) {
  const lines = listLines(rows);
  if (scrollWarning) lines.unshift({ warning: true });
  if (!pin) rows.forEach((row, at) => { if (row.action) lines.push({ at }); });
  /** @type {number[]} */
  const positions = [];
  const sizes = lines.map((line, i) => {
    if (line.header) return SECTION_HEIGHT;
    if (line.warning) return ROW_HEIGHT;
    positions[line.at] = i;
    return ROW_HEIGHT;
  });
  const height = Math.min(11 * ROW_HEIGHT, sizes.reduce((sum, size) => sum + size, 0));
  const pinned = [];
  for (let i = positions.length; i < rows.length; i++) pinned.push(i);
  return { lines, sizes, height, positions, pinned, pin, scrollWarning };
}

// The virtual list of the branch step: where its lines are, its scroll, and the row whose "…" shows.
export class BranchList {
  scroll = VirtualListScrollHandle.new();
  /** @type {ReturnType<typeof branchLayout> | null} */
  layout = null; // null in every other step and after the rows change
  /** @type {number | null} */
  hovered = null; // the branch row under the pointer, for its "…"
  laneHit = false; // the last press was on a row's "…"

  // Lays `rows` out for a list of `height` px, with or without a `note` above them.
  /** @param {Row[]} rows @param {number} height @param {boolean} note */
  arrange(rows, height, note) {
    // Leave a full row above the divider and the one or two actions.
    const actions = rows[rows.length - 2]?.action ? 2 : 1;
    const pin = height >= 9 + (actions + 1) * ROW_HEIGHT + (note ? ROW_HEIGHT : 0);
    const scrollWarning = note && height < 2 * ROW_HEIGHT;
    if (this.layout?.pin !== pin || this.layout.scrollWarning !== scrollWarning) {
      this.layout = branchLayout(rows, pin, scrollWarning);
    }
  }

  // Draws the lines that `arrange` laid out, with `note` above them. `row(id, i)` draws the row `i`,
  // `rows()` gives the popup's rows now, and `choose(i, cx)` and `openActions(i, cx)` run one.
  // Repos can have thousands of remote branches. Only build the visible
  // lines of the list. Shrink the list before its pinned actions.
  /**
   * @param {{
   *   rows: () => Row[], label: string, row: (id: string, i: number) => Element,
   *   choose: (i: number, cx: Context) => void, openActions: (i: number, cx: Context) => void,
   * }} popup
   * @param {Element} note @param {Theme} t
   */
  draw({ rows: current, label, row, choose, openActions }, note, t) {
    const rows = current();
    const { lines, sizes, height, pinned, scrollWarning } = this.layout;
    // A popup sizes to its content. The virtual list needs a definite height.
    const listHeight = height + (note && !scrollWarning ? ROW_HEIGHT : 0);
    /** @param {ListLine} l */
    const key = (l) => l.warning ? "warning" : l.header ? `h:${l.header}` : rowKey(rows[l.at]);
    /** @param {string} id */
    const at = (id) => (current() === rows ? rows.findIndex((r) => rowKey(r) === id) : -1);
    const list = v_virtual_list("rs-branches", lines.length, sizes, (i) => key(lines[i]),
      ({ start, end }) => lines.slice(start, end).map((l) => {
        if (l.warning) return note;
        return l.header ? sectionHeader(key(l), l.header, t) : row(key(l), l.at);
      }))
      .size_full().track_scroll(this.scroll)
      .on_item_click((id, cx) => {
        const i = at(id);
        if (i < 0) return;
        if (this.laneHit && hasActions(rows[i])) openActions(i, cx);
        else choose(i, cx);
      })
      .on_item_secondary_click((id, _e, cx) => {
        const i = at(id);
        if (i >= 0) openActions(i, cx);
      });
    const actions = pinned.map((i) => {
      const r = rows[i];
      return row(`rs-${rowKey(r)}`, i)
        .on_click((_e, cx) => { if (current()[i] === r) choose(i, cx); });
    });
    return v_flex().flex_initial().min_h(0)
      .child(v_flex().h(listHeight).min_h(0)
        .when(Boolean(note) && !scrollWarning, (el) => el.child(note))
        .child(div().id("rs-branch-area").relative().flex_1().min_h(0).role("list_box").accessibility_label(label)
          .on_mouse_move((e, cx) => this.trackHover(e, sizes, lines, cx))
          .on_hover((inside, cx) => { if (!inside) this.trackHover(null, sizes, lines, cx); })
          .on_mouse_down("left", (e) => { this.laneHit = this.onActionsLane(e); })
          .child(list).child(Scrollbar.vertical("rs-branches").absolute().inset_0().mode("always"))))
      .when(actions.length > 0, (el) => el.child(v_flex().flex_none().mt(4).pt(4).border_t_1().border_color(t.border)
        .role("list_box").accessibility_label("Actions").children(actions)));
  }

  // Whether the press `e` in the branch list is on a row's actions lane.
  /** @param {MouseButtonEvent} e */
  onActionsLane(e) {
    return e.local_position != null && e.bounds != null && scriptPx(e.local_position.x) >= scriptPx(e.bounds.width) - ROW_PAD - ACTIONS_LANE;
  }

  // Keeps the branch row under the pointer `e` (null when it left the list),
  // whose "…" shows, from the list's `lines` of `sizes` and its scroll.
  /** @param {MouseMoveEvent | null} e @param {number[]} sizes @param {ListLine[]} lines @param {Context} cx */
  trackHover(e, sizes, lines, cx) {
    const line = e?.local_position ? lines[lineAt(sizes, scriptPx(e.local_position.y) + this.scroll.offset().y)] : null;
    const row = line?.at ?? null;
    if (row === this.hovered) return;
    this.hovered = row;
    cx.notify();
  }
}
