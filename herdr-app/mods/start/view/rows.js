// Draws the rows that the cursor can pick, and the lines between them. main.js has the state and what a row does.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { nearLimit, percentText } from "../../../shared/sessions/accounts.js";
import { topStatus } from "../../../shared/sessions/live/agents.js";
import { iconButton } from "../../../shared/ui/controls/button.js";
import { ICON, chromeIcon, icon } from "../../../shared/ui/icon.js";
import { CLEAR, DIALOG_ROW, SMALL, faint } from "../../../shared/ui/look.js";
import { logo, stateIcon } from "../../../shared/ui/icons/status.js";
import { total } from "../../../shared/words.js";
import { sessionsAt } from "../worktree/actions.js";
import { stateHint } from "../worktree/branches.js";
import { hasActions } from "../model.js";
import { ACTIONS_KEY } from "./steps.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Hints } from "../worktree/branches.js" */
/** @import { ActionRow, Session } from "../worktree/actions.js" */
/** @import { KnownAgent, Repo, Row } from "../model.js" */
/** @import { Profile, Usage } from "../profiles.js" */
/** @typedef {ReturnType<typeof rowSizes>} Sizes */
/** `hovered`: it is under the pointer. @typedef {{ selected: boolean, hovered?: boolean, disabled?: boolean }} RowState */
/**
 * What a row needs besides its own data: `upstreams`, `wt` and `prs` are the hints of the branch list.
 * @typedef {{
 *   sizes: Sizes, agent: (tool: string) => KnownAgent, checkingFolder: boolean, sessions: Session[],
 * } & Pick<Hints, "upstreams" | "wt" | "prs">} RowContext
 */
/**
 * `dim` is for a branch with no checkout or an action that is off, `tone` a color of its own for the label, `rest` the cells after it and `hint` the second
 * text. A screen reader says `said` for the cells, and `tip` is only in the tooltip.
 * @typedef {{ lead: Element, label: string, dim?: boolean, tone?: Color | null, rest?: Element[], hint?: string | null, said?: (string | false | null | undefined)[], tip?: string }} Parts
 */

export const SECTION_HEIGHT = 24;
const GLYPH = 14, RESETS = 46;
// The width of a branch row's actions lane and the row's padding after it.
export const ACTIONS_LANE = 20, ROW_PAD = 8;

// The project button leaves less room for the account name. Switch to the
// account ID before a whole column of names gets cut off at the tool name.
/** @param {number} width @param {boolean} [project] */
export function rowSizes(width, project = false) {
  const compact = width < (project ? 360 : 300);
  return {
    showTag: width >= 360,
    gap: compact ? 4 : 9,
    hint: width * 0.42,
    usage: compact ? 34 : 40,
    showResets: width >= 240,
    state: compact ? 52 : 90,
    button: project ? 22 : 0,
  };
}

// The tool's entry among the agents the app knows: claude and codex by key,
// agy by the command that starts it.
/** @param {KnownAgent[]} agents @param {string} tool */
export const agentOf = (agents, tool) => agents.find((a) => a.key === tool || a.run?.[0] === tool);

/** @param {number} width @param {string} text @param {Color} color */
const cell = (width, text, color) => div().w(width).flex_none().text_right().text_size(SMALL).text_color(color).child(text);

/** @param {Usage} p @param {Sizes} sizes @param {boolean} selected @param {Theme} t */
function usageCells(p, sizes, selected, t) {
  /** @param {number | null} used */
  const usage = (used) => cell(sizes.usage, percentText(used), nearLimit(used) ? t.blocked : faint(selected, t));
  return [usage(p.fiveHour), usage(p.week), ...sizes.showResets ? [cell(RESETS, p.resets ?? "–", faint(selected, t))] : []];
}

/** The heading of a group. @param {string} id @param {string} name @param {Theme} t */
export const sectionHeader = (id, name, t) => div().id(id).h(SECTION_HEIGHT).flex_none().pt(6).px(ROW_PAD).truncate().tooltip(name)
  .text_size(SMALL).font_semibold().text_color(t.muted).child(name);

/** The heading of the first accounts, which also names the columns of usage. @param {string} id @param {string} name @param {Sizes} sizes @param {Theme} t */
export const usageHeader = (id, name, sizes, t) => h_flex().flex_none().pr(ROW_PAD).gap(sizes.gap)
  .child(sectionHeader(id, name, t).flex_1().min_w(0))
  .children([cell(sizes.usage, "5h", t.muted), cell(sizes.usage, "week", t.muted), ...sizes.showResets ? [cell(RESETS, "resets", t.muted)] : []].map((el) => el.pt(6)))
  .when(sizes.button > 0, (el) => el.child(div().w(sizes.button).flex_none()));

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

/** @param {string} path @param {Color} color */
const mark = (path, color) => icon(path, GLYPH).text_color(color);

/** A cleanup row's box, with the check while `checked`. @param {boolean} checked @param {Theme} t */
const checkBox = (checked, t) => h_flex().size(GLYPH).flex_none().items_center().justify_center().rounded(3).border_1()
  .border_color(checked ? t.accent : t.muted)
  .when(checked, (el) => el.bg(t.accent).child(icon(chromeIcon("check"), 10).text_color(t.background)));

/** @type {Partial<Record<ActionRow["act"], string>>} */
const ACT_ICONS = { pr: ICON.pullRequest, "create-pr": ICON.pullRequest, back: chromeIcon("chevron-left") };

/** The bin of a removal is red, as the button of each question before a loss. @param {Row} row @param {Theme} t @returns {Parts} */
function actParts({ act, label, meta, off }, t) {
  const removes = !ACT_ICONS[act];
  return {
    lead: mark(ACT_ICONS[act] ?? ICON.remove, off ? t.dim : removes ? t.blocked : t.muted), label, dim: Boolean(off),
    tone: act === "loss" ? t.blocked : null, hint: off ?? meta, said: [off && "unavailable"],
  };
}

/** @param {Row} row @param {boolean} selected @param {RowContext} context @param {Theme} t @returns {Parts} */
function profileParts({ profile, how }, selected, { sizes, agent }, t) {
  /** @param {number | null} used */
  const said = (used) => used == null ? "unknown" : percentText(used);
  return {
    lead: logo(agent(profile.tool), t.muted, GLYPH), label: profile.label, tip: profile.id,
    rest: [
      ...profile.project && sizes.showTag ? [div().flex_none().text_size(SMALL).text_color(selected ? t.foreground : t.accent).child("Project")] : [],
      ...usageCells(profile, sizes, selected, t),
    ],
    said: [profile.project && "account of this project", how, `5-hour ${said(profile.fiveHour)}`, `week ${said(profile.week)}`, profile.resets && `resets ${profile.resets}`],
  };
}

/** @param {Row} row @param {RowContext} context @param {Theme} t @returns {Parts} */
function commandParts({ action, provider, label, name, count }, { agent }, t) {
  if (provider) return { lead: logo(agent(provider), t.muted, GLYPH), label, hint: provider === "agy" ? "May share the keyring" : null };
  switch (action) {
    case "retry": return { lead: mark(ICON.refresh, t.muted), label: "Try again" };
    case "connect": return { lead: mark(ICON.add, t.muted), label: "Connect account…" };
    case "terminal": return { lead: mark(ICON.terminal, t.muted), label: "New terminal" };
    case "resume": return { lead: mark(ICON.history, t.muted), label: "Resume a session…" };
    case "branch": return { lead: mark(ICON.newWorktree, t.muted), label: "New worktree…" };
    case "create": return { lead: mark(ICON.newWorktree, t.muted), label: `Create worktree “${name}”…` };
    case "cleanup": return { lead: mark(ICON.remove, t.blocked), label: `Clean up ${count} merged…` };
    default: return { lead: mark(ICON.add, t.muted), label: "New empty space" };
  }
}

/** @param {Row} row @param {boolean} selected @param {RowContext} context @param {Theme} t @returns {Parts} */
function rowParts(row, selected, context, t) {
  const { repo, folder, checkout, branch, remote, session, prune, checked, off, meta } = row;
  if (row.act) return actParts(row, t);
  if (prune) return {
    lead: off ? mark(chromeIcon("minus"), t.dim) : checkBox(checked, t), label: prune.branch, dim: Boolean(off), hint: off ?? meta,
    said: [off ? "skipped" : checked ? "checked" : "not checked"], tip: prune.path ?? "",
  };
  if (repo) return { lead: mark(chromeIcon("folder"), t.muted), label: repo.label, hint: repo.key.split("/")[0], said: [repo.pinned && "pinned"] };
  if (folder) return { lead: mark(chromeIcon("folder"), t.muted), label: folder, hint: context.checkingFolder ? "Checking…" : "Open folder" };
  if (checkout) return { lead: mark(ICON.checkout, t.muted), label: checkout.branch ?? checkout.folder };
  if (branch || remote) return { lead: mark(ICON.checkout, t.muted), label: (branch ?? remote).branch, dim: true };
  if (session) return { lead: h_flex().w(GLYPH).flex_none().justify_center().child(stateIcon(session.status)), label: `Go to “${session.title}”`, hint: session.status };
  return row.profile ? profileParts(row, selected, context, t) : commandParts(row, context, t);
}

// The lanes after a branch row's label: the sessions there, one state hint,
// and the row's actions while it has the cursor or the pointer, with the words a screen reader says.
/** @param {Row} r @param {RowState} state @param {RowContext} context @param {Theme} t */
function branchLanes(r, { selected, hovered }, context, t) {
  const c = r.checkout, there = c ? sessionsAt(context.sessions, c.path) : [], count = there.length;
  const state = stateHint(r, context), actions = hasActions(r);
  const plain = !state || state.tone === "dim" || state.tone === "muted";
  return {
    cells: [
      h_flex().w(28).flex_none().gap(3).items_center().text_size(SMALL).text_color(faint(selected, t))
        .when(count > 0 || Boolean(c?.open), (el) => el.child(stateIcon(topStatus(there), count ? undefined : "square-terminal")))
        .when(count > 0, (el) => el.child(String(count))),
      div().w(context.sizes.state).flex_none().text_right().truncate().text_size(SMALL).text_color(plain ? faint(selected, t) : t[state.tone]).child(state?.text ?? ""),
      actions && (selected || hovered) ? actionsButton(r, t) : div().w(ACTIONS_LANE).flex_none(),
    ],
    said: [state?.text, count > 0 && total(count, "session"), actions && `actions ${ACTIONS_KEY.label}`],
  };
}

// The "…" of a branch row's actions lane, drawn as a button of the kit. A row of
// the virtual list can't take its own click: the list's press and click
// handlers open the actions (see BranchList).
/** @param {Row} r @param {Theme} t */
function actionsButton(r, t) {
  const tip = `Worktree actions (${ACTIONS_KEY.label})`;
  return div().id(`actions-${rowKey(r)}`).size(ACTIONS_LANE).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(t.foreground).hover((s) => s.bg(t.hover))
    .role("button").tooltip(tip).accessibility_label(tip)
    .child(icon(ICON.more, GLYPH));
}

/**
 * The button at the end of a row for a choice that the row keeps. At rest it shows only that the choice holds, and under the pointer what a press does. ⌃S does
 * the same, so Tab does not stop at each row.
 * @typedef {{ pending: boolean, hovered: boolean, press: (cx: Context) => void }} Keeps
 */
/** @param {Keeps & { id: string, about: string, on: boolean, rest: string, action: string }} keep @param {Theme} t */
const keepButton = ({ id, about, on, rest, action, pending, hovered, press }, t) =>
  iconButton({ id, icon: hovered ? action : rest, about, busy: pending, inRow: true, press }, t).tab_stop(false)
    .text_color(hovered ? t.foreground : on ? t.accent : CLEAR);

/** @param {Pick<Repo, "key" | "pinned">} repo @param {Keeps} keeps @param {Theme} t */
export const pinButton = ({ key, pinned }, keeps, t) => keepButton({
  ...keeps, id: `pin-${key}`, on: pinned, rest: ICON.pin, action: pinned ? ICON.unpin : ICON.pin,
  about: pinned ? "Unpin from this list and Spaces (⌃S)" : "Pin to the top and keep in Spaces (⌃S)",
}, t);

/** Makes an account the one of this project, or clears that. @param {Profile} profile @param {Keeps} keeps @param {Theme} t */
export const projectButton = ({ id, label, project }, keeps, t) => keepButton({
  ...keeps, id: `project-${id}`, on: project, rest: chromeIcon("check"), action: project ? ICON.close : chromeIcon("check"),
  about: project ? `Stop using ${label} for this project (⌃S)` : `Use ${label} for this project (⌃S)`,
}, t);

/** The path of a worktree, the full name of a remote branch, else all that the row says. @param {Row} r @param {string} description @param {string} tip @param {RowContext} context */
function tooltipOf({ checkout, remote }, description, tip, { sessions }) {
  if (checkout) return checkout.open || sessionsAt(sessions, checkout.path).length > 0 ? `${checkout.path}: sessions run here` : checkout.path;
  return remote ? remote.base : tip ? `${description}\n${tip}` : description;
}

// An option of the list, as Accounts draws its rows: the cursor's row is
// the selected and active one.
/** @param {string} id @param {Row} r @param {RowState} state @param {RowContext} context @param {Theme} t */
export function listRow(id, r, { selected, hovered = false, disabled = false }, context, t) {
  const { lead, label, dim = false, tone = null, rest = [], hint = "", said = [], tip = "" } = rowParts(r, selected, context, t);
  const lanes = r.checkout || r.branch || r.remote ? branchLanes(r, { selected, hovered }, context, t) : { cells: [], said: [] };
  const visible = r.profile && context.sizes.button && !context.sizes.showTag ? r.profile.id : label;
  const description = [label, hint, ...said, ...lanes.said].filter(Boolean).join(", ");
  const wraps = r.act === "loss"; // the row that loses work shows all of what is lost
  return h_flex().id(id).flex_none().when(!wraps, (el) => el.h(DIALOG_ROW)).when(wraps, (el) => el.min_h(DIALOG_ROW).py(4)).px(ROW_PAD).gap(context.sizes.gap).rounded(4).items_center()
    .disabled(disabled).when(disabled, el => el.cursor_not_allowed()).when(!disabled, el => el.cursor_pointer()).text_color(disabled ? t.muted : t.foreground)
    .role("list_box_option").aria_selected(selected).accessibility_label(description).tooltip(tooltipOf(r, description, tip, context))
    .when(selected, (el) => el.bg(t.selected).aria_active_descendant())
    .when(!selected && !disabled, (el) => el.hover((s) => s.bg(t.hover)))
    .child(lead)
    .child(div().flex_1().min_w(0).when(!wraps, (el) => el.truncate()).when(dim, (el) => el.text_color(faint(selected, t))).when(Boolean(tone), (el) => el.text_color(tone)).child(visible))
    .children(rest)
    .children(lanes.cells)
    .when(Boolean(hint), (el) => el.child(div().flex_initial().min_w(0).max_w(context.sizes.hint).truncate().text_size(SMALL).text_color(faint(selected, t)).child(hint)));
}

// A second pool of the profile above, as agy has: a line the cursor skips.
/** @param {Usage} p @param {Sizes} sizes @param {Theme} t */
export function poolRow(p, sizes, t) {
  return h_flex().h(22).flex_none().pl(ROW_PAD + GLYPH + sizes.gap).pr(ROW_PAD).gap(sizes.gap).items_center().text_color(t.muted)
    .child(div().flex_1().min_w(0).truncate().text_size(SMALL).child(p.label))
    .when(Boolean(p.resets), (el) => el.tooltip(`${p.label}, resets ${p.resets}`))
    .children(usageCells(p, sizes, false, t))
    .when(sizes.button > 0, (el) => el.child(div().w(sizes.button).flex_none()));
}
