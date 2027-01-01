// Draws the rows of a step with its note above them, and keeps the row with the cursor in view.
import { div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { scrollList } from "../../../shared/ui/layout/menu.js";
import { agentOf } from "../../../shared/tools.js";
import { agentsOn } from "../../../shared/window/agents.js";
import { BranchList, actionsHeight, pinnedActions, pinsActions } from "./branch-list.js";
import { explained, noteOf } from "./notes.js";
import { listRow, pinButton, poolRow, projectButton, sectionHeader, usageHeader } from "./rows.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Steps } from "../state/steps.js" */
/** @import { RowContext, Sizes } from "./rows.js" */

export class StepList {
  scroll = ScrollHandle.new();
  branches = new BranchList();
  /** What it last brought into view. */
  shown = "";
  turn = 0;

  /** @param {Steps} steps */
  constructor(steps) {
    this.steps = steps;
  }

  /** The row `i`. A repo's has its pin, and an account's the button for the project. @param {Sizes} sizes @param {string} id @param {number} i @param {Theme} t */
  row(sizes, id, i, t) {
    const { steps } = this, { marks, reads: { hints, lists, readingProject } } = steps, r = steps.rows[i], hovered = i === this.branches.hovered;
    /** @type {RowContext} */
    const context = {
      sizes, agent: (tool) => agentOf(agentsOn("").agents, tool), checkingFolder: Boolean(steps.checkingFolder), sessions: steps.asked.sessions,
      upstreams: lists.checkouts?.upstreams, wt: hints.wt, prs: hints.prs,
    };
    // Enter waits for the list, so a row that was there before it has no highlight, unless the user moved to it.
    const disabled = Boolean(r.profile && readingProject);
    const line = listRow(id, r, { selected: i === steps.at && (steps.moved || !steps.loading()), hovered, disabled }, context, t);
    /** @param {(cx: Context) => void} toggle */
    const press = (toggle) => /** @param {Context} cx */ (cx) => {
      if (steps.rows[i] !== r) return;
      steps.point(i);
      toggle(cx);
    };
    if (r.repo) return line.child(pinButton(r.repo, { hovered, pending: marks.pins.has(r.repo.key), press: press((cx) => marks.togglePin(r.repo, cx)) }, t));
    if (!r.profile || steps.step !== "profiles") return line;
    if (disabled) return line.child(div().w(sizes.button).flex_none());
    return line.child(projectButton(r.profile, { hovered, pending: marks.account === r.profile.id, press: press((cx) => marks.toggleProject(r.profile, cx)) }, t));
  }

  /** The row `i` of a list that is not the one of branches, which has its own clicks. @param {Sizes} sizes @param {number} i @param {Theme} t */
  plainRow(sizes, i, t) {
    const { steps, branches } = this, r = steps.rows[i];
    return this.row(sizes, `rs-${steps.step}-${i}`, i, t)
      .on_hover((inside, cx) => { if (inside || branches.hovered === i) branches.hover(inside ? i : null, cx); })
      .on_click((_e, cx) => { if (steps.rows[i] === r) steps.choose(i, cx); });
  }

  /** The row `i` with what belongs to it: a line or a heading above, and the other pools of its account below. @param {Sizes} sizes @param {number} i @param {Theme} t */
  group(sizes, i, t) {
    const { step, rows } = this.steps, { profile, sep, header } = rows[i], id = `rs-${step}-h${i}`, line = this.plainRow(sizes, i, t);
    if (sep) return v_flex().flex_none().child(div().h(1).mx(8).my(4).bg(t.border)).child(line);
    const pools = (profile?.pools ?? []).map((pool) => poolRow(pool, sizes, t));
    const heading = profile && i === 0 ? usageHeader(id, header ?? "Account", sizes, t) : header ? sectionHeader(id, header, t) : null;
    return heading || pools.length ? v_flex().flex_none().children(heading ? [heading] : []).child(line).children(pools) : line;
  }

  /** Brings the row with the cursor into view when it or the list changes. @param {string} shown @param {() => void} scroll */
  reveal(shown, scroll) {
    if (shown === this.shown) return;
    this.shown = shown;
    scroll();
  }

  /** @param {Sizes} sizes @param {number} height @param {Theme} t @returns {Element} */
  draw(sizes, height, t) {
    const { steps, branches } = this, { rows, step, at } = steps, label = [steps.title(), explained(steps)].filter(Boolean).join(". ");
    if (this.turn !== steps.turn) {
      this.turn = steps.turn;
      this.shown = "";
      branches.leave();
    }
    // A project warning can arrive after the accounts. Keep it visible below
    // the list so the row under the pointer stays put.
    const message = noteOf(steps, t), warning = step === "profiles" && steps.projectProblem() ? message : null;
    const note = warning ? null : message;
    const warningHeight = warning ? Math.max(0, Math.min(80, height / 2)) : 0; // up to four lines and padding
    if (step === "checkouts" && rows.length && !rows[0].action) {
      const { positions, pinned } = branches.arrange(rows, height, Boolean(note));
      this.reveal(`${step}:${at}:${height}:${pinned.length}`, () => { if (positions[at] !== undefined) branches.scroll.scroll_to_item(positions[at], "center"); });
      return branches.draw({
        rows: () => steps.rows, label, row: (id, i) => this.row(sizes, id, i, t),
        choose: (i, cx) => steps.choose(i, cx), openActions: (i, cx) => steps.openActions(i, cx),
      }, note, t);
    }
    // The actions of the repos stay in view below a long list.
    const actions = step === "repos" ? rows.filter((r) => r.action === "connect" || r.action === "empty").length : 0;
    const pinned = actions > 0 && pinsActions(actions, height), last = pinned ? rows.length - actions : rows.length;
    this.reveal(`${step}:${at}:${height}:${Boolean(note)}`, () => { if (at < last && at >= 0) this.scroll.scroll_to_item(at + (note ? 1 : 0)); });
    const lines = [...note ? [note] : [], ...rows.slice(0, last).map((_r, i) => this.group(sizes, i, t))];
    return v_flex().flex_1().min_h(0)
      .when(lines.length > 0, (el) => el.child(v_flex().min_h(0).role("list_box").accessibility_label(label)
        .child(scrollList("rs-list", height - warningHeight - (pinned ? actionsHeight(actions) : 0), this.scroll, lines))))
      .when(Boolean(warning), (el) => el.child(div().id("rs-warning").flex_none().max_h(warningHeight).overflow_y_scroll().child(warning)))
      .when(pinned, (el) => el.child(pinnedActions(rows.slice(last).map((_r, i) => this.plainRow(sizes, last + i, t)), t)));
  }
}
