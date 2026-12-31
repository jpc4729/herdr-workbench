// Draws the rows of a step with its note above them, and keeps the row with the cursor in view.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { scrollList } from "../../../shared/ui/layout/menu.js";
import { actionsHeight, pinnedActions, pinsActions } from "./branch-list.js";
import { togglePin, toggleProject } from "../marks.js";
import { explained, noteOf } from "./notes.js";
import { agentOf, listRow, pinButton, poolRow, projectButton, sectionHeader, usageHeader } from "./rows.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { RowContext, Sizes } from "./rows.js" */
/** @typedef {import("../main.js").default} RepoStart */

/** The row `i`. A repo's has its pin, and an account's the button for the project. @param {RepoStart} view @param {Sizes} sizes @param {string} id @param {number} i @param {Theme} t */
function drawRow(view, sizes, id, i, t) {
  const r = view.rows[i], { hints, lists, branchList } = view, hovered = i === branchList.hovered;
  /** @type {RowContext} */
  const context = {
    sizes, agent: (tool) => agentOf(view.agents, tool), checkingFolder: Boolean(view.checkingFolder), sessions: view.sessions,
    upstreams: lists.checkouts?.upstreams, wt: hints.wt, prs: hints.prs,
  };
  // Enter waits for the list, so a row that was there before it has no highlight, unless the user moved to it.
  const disabled = Boolean(r.profile && view.readingProject);
  const line = listRow(id, r, { selected: i === view.at && (view.moved || !view.loading()), hovered, disabled }, context, t);
  /** @param {(cx: Context) => void} toggle */
  const press = (toggle) => /** @param {Context} cx */ (cx) => {
    if (view.rows[i] !== r) return;
    view.at = i;
    view.moved = true;
    toggle(cx);
  };
  if (r.repo) return line.child(pinButton(r.repo, { hovered, pending: view.pendingPins.has(r.repo.key), press: press((cx) => togglePin(view, r.repo, cx)) }, t));
  if (!r.profile || view.step !== "profiles") return line;
  if (disabled) return line.child(div().w(sizes.button).flex_none());
  return line.child(projectButton(r.profile, { hovered, pending: view.savingProject === r.profile.id, press: press((cx) => toggleProject(view, r.profile, cx)) }, t));
}

/** The row `i` of a list that is not the one of branches, which has its own clicks. @param {RepoStart} view @param {Sizes} sizes @param {number} i @param {Theme} t */
function plainRow(view, sizes, i, t) {
  const r = view.rows[i], { branchList } = view;
  return drawRow(view, sizes, `rs-${view.step}-${i}`, i, t)
    .on_hover((inside, cx) => { if (inside || branchList.hovered === i) branchList.hover(inside ? i : null, cx); })
    .on_click((_e, cx) => { if (view.rows[i] === r) view.choose(i, cx); });
}

/** The row `i` with what belongs to it: a line or a heading above, and the other pools of its account below. @param {RepoStart} view @param {Sizes} sizes @param {number} i @param {Theme} t */
function group(view, sizes, i, t) {
  const { profile, sep, header } = view.rows[i], id = `rs-${view.step}-h${i}`, line = plainRow(view, sizes, i, t);
  if (sep) return v_flex().flex_none().child(div().h(1).mx(8).my(4).bg(t.border)).child(line);
  const pools = (profile?.pools ?? []).map((pool) => poolRow(pool, sizes, t));
  const heading = profile && i === 0 ? usageHeader(id, header ?? "Account", sizes, t) : header ? sectionHeader(id, header, t) : null;
  return heading || pools.length ? v_flex().flex_none().children(heading ? [heading] : []).child(line).children(pools) : line;
}

/** Brings the row with the cursor into view when it or the list changes. @param {RepoStart} view @param {number} at of all that scrolls, or -1 @param {string} shown */
function reveal(view, at, shown) {
  if (shown === view.shown) return;
  view.shown = shown;
  if (at < 0) return;
  if (view.branchList.layout) view.branchList.scroll.scroll_to_item(at, "center");
  else view.scroll.scroll_to_item(at);
}

/** @param {RepoStart} view @param {Sizes} sizes @param {number} height @param {Theme} t @returns {Element} */
export function drawList(view, sizes, height, t) {
  const { rows, step, branchList } = view, label = [view.title(), explained(view)].filter(Boolean).join(". ");
  // A project warning can arrive after the accounts. Keep it visible below
  // the list so the row under the pointer stays put.
  const message = noteOf(view, t), warning = step === "profiles" && view.projectProblem() ? message : null;
  const note = warning ? null : message;
  const warningHeight = warning ? Math.max(0, Math.min(80, height / 2)) : 0; // up to four lines and padding
  if (step === "checkouts" && rows.length && !rows[0].action) {
    branchList.arrange(rows, height, Boolean(note));
    const { positions, pinned } = branchList.layout;
    reveal(view, positions[view.at] ?? -1, `${step}:${view.at}:${height}:${pinned.length}`);
    return branchList.draw({
      rows: () => view.rows, label, row: (id, i) => drawRow(view, sizes, id, i, t),
      choose: (i, cx) => view.choose(i, cx), openActions: (i, cx) => view.openActions(i, cx),
    }, note, t);
  }
  // The actions of the repos stay in view below a long list.
  const actions = step === "repos" ? rows.filter((r) => r.action === "connect" || r.action === "empty").length : 0;
  const pinned = actions > 0 && pinsActions(actions, height), last = pinned ? rows.length - actions : rows.length;
  reveal(view, view.at < last && view.at >= 0 ? view.at + (note ? 1 : 0) : -1, `${step}:${view.at}:${height}:${Boolean(note)}`);
  const lines = [...note ? [note] : [], ...rows.slice(0, last).map((_r, i) => group(view, sizes, i, t))];
  return v_flex().flex_1().min_h(0)
    .when(lines.length > 0, (el) => el.child(v_flex().min_h(0).role("list_box").accessibility_label(label)
      .child(scrollList("rs-list", height - warningHeight - (pinned ? actionsHeight(actions) : 0), view.scroll, lines))))
    .when(Boolean(warning), (el) => el.child(div().id("rs-warning").flex_none().max_h(warningHeight).overflow_y_scroll().child(warning)))
    .when(pinned, (el) => el.child(pinnedActions(rows.slice(last).map((_r, i) => plainRow(view, sizes, last + i, t)), t)));
}
