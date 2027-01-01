// A popup that starts an agent session in a new space. Enter a folder or
// pick a repo and one of its checkouts, a remote branch or a new branch.
// Then pick an account or, for an existing folder, a terminal or its saved
// sessions. ↑/↓ move, Enter picks, typing filters the repos and branches, ⌃S
// pins or unpins a repo and sets or clears the account of a project, ⌘K, a right-click or a row's "…" opens the actions
// of a worktree or local branch, Esc clears the filter, goes back or closes. The branch list
// has "Clean up N merged…". That step lists wt's prune preview, checked unless
// skipped. Space unchecks, ⌘↵ sends one request for the checked ones.
//
// workbench-spaces opens it with these props, which say where it starts:
// - {}: the repos, from the "+" of the sidebar's header.
// - { repo, path }: the checkouts of a repo, from a repo row's "+" or "Open worktree…". With
//   step: "branch" as well: the branch name of a new worktree.
// - { folder, label, repo?, profiles?, agents?, space? }: the accounts, from a checkout row. With `space`,
//   the session opens there in a new tab, from the + menu of the tabs.
// - { step: "continue", folder, session: { id, title, profile } }: the other
//   Claude accounts, in which a saved Claude session continues.
// - { step: "fork" | "summary", folder, session: { id, title, profile } }: the
//   accounts for a new session from a live or saved one (see shared/sessions/fork.js).
// - { step: "combine", folder, session: { title, profile, from: [{ id, profile, folder }] } }: the
//   accounts for one new session that starts from several live ones.
// - { step: "actions", repo, path, worktree, branch? }: a worktree's actions:
//   `path` is the primary checkout, `worktree` the folder to act on, else null
//   for the local `branch`.
// - { step: "cleanup", repo, path }: the merged worktrees and branches of a repo.
// - { step: "search", hit? }: the search of the sidebar, or a session that it found, which
//   the search in search/view/popup.js shows. With recent: true, only the sessions
//   that are not open, the last closed first, where Enter resumes one. `query`
//   is the first text of the search field, and `agents` has the logos.
// `repo` is owner/repo (null for an actions or cleanup step outside
// <root>/projects), `path` any checkout of it, and `label` the folder's branch or
// name. Each of them but a search also gets `open`, the local folders where
// sessions run, `sessions`, the live sessions there as { path, title, status,
// pane, space }, `busy`, the working and blocked agents as { path, title, status },
// and `engine`, the copyId of the workbench-spaces engine that runs removals.
//
// This file has the keys and the parts of the window. state/steps.js has the step and its rows, with what the user chose, and
// state/reads.js the lists. model/ has the rules of the rows and the words of each step.
import { View, div } from "gpui-kit";
import { checking, props, theme } from "herdr";
import { ICON } from "../../shared/ui/icon.js";
import { textField } from "../../shared/ui/controls/field.js";
import { focusAgain } from "../../shared/ui/keyboard.js";
import { agentsOn } from "../../shared/window/agents.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { FOOTER_HEIGHT, footer } from "../../shared/ui/layout/footer.js";
import { START_SIZE, overlaySize } from "../../shared/ui/layout/popup.js";
import { DIALOG_ROW } from "../../shared/ui/look.js";
import { runRow } from "./model/actions.js";
import { hasActions } from "./model/rows.js";
import { ACTIONS_KEY, RUN_KEY, keyHints } from "./model/steps.js";
import { SearchPopup } from "./search/view/popup.js";
import { Steps } from "./state/steps.js";
import { StepList } from "./view/list.js";
import { rowSizes } from "./view/rows.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { StartProps } from "./model/rows.js" */
/** @import { Theme } from "../../shared/ui/look.js" */

const GAP = 4, EDGES = 2 + 12, FIELD = 34, TITLE = 24; // in px: between the parts, the border and the space around them, and two parts

export default class Start extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {StartProps | import("./search/state/results.js").SearchProps} */
    const p = props() ?? {};
    this.openingSize = overlaySize(START_SIZE);
    if (p.step === "search") {
      this.search = new SearchPopup(p, cx);
      return;
    }
    const steps = this.steps = new Steps(p, cx.focus_handle()), { reads } = steps;
    this.list = new StepList(steps);
    if (checking()) return;
    focusAgain(cx, () => steps.focus());
    agentsOn("").find(cx);
    steps.newBranch.readRule(cx);
    if (reads.lists.profiles) reads.readProject(cx);
    else reads.load(cx);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const { steps } = this, { step, marks } = steps;
    steps.syncFilter();
    // A button takes its own Enter and Space.
    const row = steps.rows[steps.at], mine = steps.handle.is_focused(), once = !e.is_held;
    if (e.key === "escape") steps.escape(cx);
    else if (step === "branch") return;
    else if (e.keystroke === "ctrl-s" && row?.repo) { if (once) marks.togglePin(row.repo, cx); }
    else if (e.keystroke === "ctrl-s" && step === "profiles" && row?.profile) { if (once) marks.toggleProject(row.profile, cx); }
    else if (e.keystroke === ACTIONS_KEY.keystroke && step === "checkouts" && hasActions(row)) { if (once) steps.openActions(steps.at, cx); }
    else if (e.keystroke === RUN_KEY.keystroke && step === "cleanup") { if (once) steps.actions.cleanUp(); }
    else if (e.keystroke === "space" && step === "cleanup" && mine) { if (once && row?.prune && !row.off) steps.toggle(row); }
    else if ((e.key === "down" || e.key === "up") && steps.rows.length) steps.move(e.key);
    else if (e.key === "enter" && mine) steps.enter(cx, Boolean(e.is_held));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { steps } = this;
    const { width, height } = overlaySize(this.openingSize);
    if (this.search) return this.search.render(t, width, height, cx);
    // Keep the filter and one option in short windows.
    const { step, rows, filter: input, trail, reads: { lists, readingProject } } = steps, room = height - EDGES - (input ? FIELD + GAP : 0);
    const least = step === "checkouts" && lists.checkouts?.warning ? 2 * DIALOG_ROW : DIALOG_ROW;
    const title = room >= TITLE + GAP + least ? TITLE + GAP : 0;
    const keys = room >= title + FOOTER_HEIGHT + GAP + least ? FOOTER_HEIGHT + GAP : 0;
    const hints = keyHints({ step, row: steps.loading() ? undefined : rows[steps.at], esc: steps.esc(), runs: Boolean(runRow(rows)) });
    return dialogFrame("workbench-start", t, { tight: true }).track_focus(steps.handle).max_w(width - 2).max_h(height - 2)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .when(title > 0, (root) => root.child(dialogTitle(steps.title(), () => steps.dismiss(), t, {
        back: trail.length ? (cx) => steps.back(cx) : undefined,
        extras: readingProject && step === "profiles" ? [div().role("status").text_color(t.muted).child("Checking the project account…")] : [],
      })
        .h(TITLE).pl(trail.length ? 2 : 8).pr(2)))
      .when(Boolean(input), (root) => root.child(textField({
        id: "rs-filter", input, label: step === "repos" ? "Filter repos" : "Filter branches", typing: steps.typing === input, size: "dialog", icon: ICON.search,
        clear: steps.query ? (cx) => steps.clearFilter(cx) : undefined,
      }, t)))
      .child(this.list.draw(rowSizes(width, step === "profiles"), room - title - keys, t))
      .when(keys > 0, (root) => root.child(footer(hints, t)));
  }
}
