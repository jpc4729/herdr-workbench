// A popup that starts an agent session in a new space. Enter a folder or
// pick a repo and one of its checkouts, a remote branch or a new branch.
// Then pick a workbench account or, for an existing folder, a terminal or its saved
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
// - { folder, label, repo?, profileTsv?, agents? }: the accounts, from a checkout row.
// - { step: "continue", folder, session: { target, title, profile } }: the other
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
//   the separate picker in search/finder.js shows. With recent: true, only the sessions
//   that are not open, the last closed first, where Enter resumes one. `query`
//   is the first text of the search field, and `agents` has the logos.
// `repo` is owner/repo (null for an actions or cleanup step outside
// <root>/projects), `path` any checkout of it, and `label` the folder's branch or
// name. Each of them but a search also gets `open`, the local folders where
// sessions run, `sessions`, the live sessions there as { path, title, status,
// pane, space }, `busy`, the working and blocked agents as { path, title, status },
// and `engine`, the copyId of the workbench-spaces engine that runs removals.
//
// This file has the state and the keys. model.js has the rows and the cursor rules, view/steps.js the words of each step, loading.js
// reads the lists, view/list.js draws them, and choose.js does what the user chose, with launch.js, marks.js and worktree/removals.js.
import { loadAgentLogos } from "../../shared/window/start.js";
import { View, div } from "gpui-kit";
import { InputState, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, props, theme } from "herdr";
import { ICON } from "../../shared/ui/icon.js";
import { textField } from "../../shared/ui/controls/field.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { DIALOG_ROW } from "../../shared/ui/look.js";
import { START_SIZE, overlaySize } from "../../shared/ui/layout/popup.js";
import { sessionsAt } from "./worktree/actions.js";
import { BranchList } from "./view/branch-list.js";
import { chooseRow, toggle } from "./choose.js";
import { SearchPopup } from "./search/finder.js";
import { FOOTER_HEIGHT, footer } from "../../shared/ui/layout/footer.js";
import { drawList } from "./view/list.js";
import { loadStep, newHints, projectOf } from "./loading.js";
import { togglePin, toggleProject } from "./marks.js";
import { cursorAt, enters, hasActions, moved, startAt, targetsBranch } from "./model.js";
import { NewBranch } from "./worktree/new-branch.js";
import { profiles, withProject } from "./profiles.js";
import { runCleanup, runRow } from "./worktree/removals.js";
import { rowKey, rowSizes } from "./view/rows.js";
import { stepRows } from "./view/step-rows.js";
import { ACTIONS_KEY, RUN_KEY, firstStep, keyHints, listsProfiles, titleOf, usesProject } from "./view/steps.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { InputState as Field } from "gpui-base" */
/** @import { StartProps, KnownAgent, Step, Lists, Row, Target, Repo } from "./model.js" */
/** @import { WorktreeChoice, Subject } from "./worktree/branches.js" */
/** @import { PendingLoss } from "./worktree/actions.js" */
/** @import { Theme } from "../../shared/ui/look.js" */

const GAP = 4, EDGES = 2 + 12, FIELD = 34, TITLE = 24; // in px: between the parts, the border and the space around them, and two parts

export default class RepoStart extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {StartProps | import("./search/finder.js").SearchProps} */
    const p = props() ?? {};
    this.openingSize = overlaySize(START_SIZE);
    if (p.step === "search") {
      this.finder = new SearchPopup(p, cx, () => this.dismiss());
      return;
    }
    this.open = p.open ?? [];
    this.sessions = p.sessions ?? [];
    this.busy = p.busy ?? [];
    this.engine = p.engine ?? null;
    /** @type {Step} */
    this.step = firstStep(p);
    // A repo outside <root>/projects has no owner/repo. Its path names it.
    const key = p.repo ?? (this.step === "actions" || this.step === "cleanup" ? p.path : null);
    this.repo = key ? { key, path: p.path } : null;
    // What the actions step acts on, { path, branch }, and the loss step's
    // choice, { row, loss, text }.
    /** @type {Subject} */
    this.subject = this.step === "actions" ? { path: p.worktree ?? null, branch: p.branch ?? null } : null;
    /** @type {PendingLoss | null} */
    this.pendingLoss = null;
    /** @type {Set<string>} */
    this.unchecked = new Set(); // the branches the cleanup step leaves alone
    this.unsent = false; // a removal that found no engine to run it
    this.acted = false; // whether the popup started a space or sent a request, which it does once
    this.branchList = new BranchList();
    // Use one snapshot for the first paint and Enter. Never replace a list
    // after the user has started choosing an account.
    const initial = this.step === "profiles" && p.profileTsv ? profiles(p.profileTsv) : null;
    /** The row with the cursor, or -1 when Enter must not run one by surprise. @type {number} */
    this.at = initial?.picked ?? 0;
    this.moved = false; // the arrows moved the cursor since the step or filter changed
    /** @type {{step: Step, at: number, row?: Row}[]} */
    this.trail = []; // steps and cursor positions for Esc
    /** @type {Lists} */
    this.lists = { repos: null, checkouts: null, profiles: initial, continue: null, fork: null, summary: null, combine: null, actions: null, cleanup: null };
    /** @type {Partial<Record<keyof Lists, string>>} */
    this.failures = {};
    this.hints = newHints();
    this.closed = false;
    /** @type {Repo[]} */
    this.repoOrder = null;
    /** @type {Set<string>} */
    this.pendingPins = new Set();
    /** @type {string | null} */
    this.savingProject = null; // the account whose choice for the project is being written
    this.readingProject = false;
    this.loads = 0;
    /** @type {KnownAgent[]} */
    this.agents = p.agents ?? [];
    /** @type {Target} */
    this.target = p.folder ? { folder: p.folder, label: p.label, sessions: sessionsAt(this.sessions, p.folder) } : null;
    this.session = p.session ?? null;
    /** @type {{path: string, folder: string} | null} */
    this.checkingFolder = null;
    /** @type {string | null} */
    this.folderError = null;
    /** What the list last brought into view. @type {string | null} */
    this.shown = null;
    this.filters = {
      repos: InputState.new({ placeholder: "Filter repos or enter a folder (~/… or /…)" }),
      checkouts: InputState.new({ placeholder: "Filter worktrees and branches" }),
    };
    this.newBranch = new NewBranch(this);
    this.updateChoices();
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    for (const input of Object.values(this.filters)) {
      input.on("change", (_e, cx) => {
        if (input !== this.filterInput) return;
        this.syncFilter();
        cx.notify();
      });
      input.on("submit", (_e, cx) => { if (input === this.filterInput) this.enter(cx); });
    }
    // An input's border takes the accent only while it holds the keyboard.
    /** @type {Field | null} */
    this.focusedInput = null;
    for (const input of this.inputs()) {
      input.on("focus", (_e, cx) => { this.focusedInput = input; cx.notify(); });
      input.on("blur", (_e, cx) => {
        if (this.focusedInput === input) this.focusedInput = null;
        cx.notify();
      });
    }
    this.focus();
    if (checking()) return;
    // The popup takes the keyboard after it opens, as in the shipped picker.
    cx.timer.after(600, () => this.focus());
    if (!this.agents.length) loadAgentLogos(this, cx);
    this.newBranch.readRule(cx);
    if (initial) this.readProject(cx);
    else loadStep(this, cx);
  }

  inputs() {
    return [...Object.values(this.filters), this.newBranch.input];
  }

  /** Whether `input` has the keyboard. @param {Field} input */
  typing(input) {
    return this.focusedInput === input;
  }

  // The folder whose project has the accounts of the profiles step.
  get projectFolder() {
    return targetsBranch(this.target) ? this.target.primary : this.target.folder;
  }

  // The list from the sidebar has the usage, but no project. Enter waits for this read. The
  // cursor goes to the account of the project, unless the user `stays` on a row.
  /** @param {Context} cx @param {boolean} [stays] */
  readProject(cx, stays = false) {
    this.readingProject = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const { target } = this;
      const project = await projectOf(this.projectFolder);
      this.readingProject = false;
      if (this.closed || target !== this.target || !this.lists.profiles) return;
      this.lists.profiles = withProject(this.lists.profiles, project);
      if (this.step !== "profiles") return;
      this.updateChoices();
      if (!this.moved && (!stays || this.projectProblem())) this.at = this.firstAccount();
      cx.notify();
    });
  }

  // Why the account of the project cannot start. Then no other one starts before the user chooses it.
  projectProblem() {
    return usesProject(this.step) && this.lists[this.step]?.problem || null;
  }

  /** The row of the account that workbench would pick, or -1 with a problem that the user must see first. */
  firstAccount() {
    const list = listsProfiles(this.step) ? this.lists[this.step] : null;
    if (!list) return 0;
    return this.projectProblem() && !list.rows[list.picked]?.project ? -1 : list.picked;
  }

  get filterInput() {
    return this.step === "repos" || this.step === "checkouts" ? this.filters[this.step] : null;
  }

  get query() {
    return this.filterInput?.value() ?? "";
  }

  // Builds the rows again after a hint lands: the actions step's as
  // refreshActions does, the cleanup's PRs, and the branch list's Clean up row.
  refreshRows() {
    if (this.step === "actions" || this.step === "cleanup") this.refreshActions();
    else if (this.step === "checkouts") this.updateChoices();
  }

  // Cleanup may insert skipped rows before the selected action. Actions
  // starts on the safest row until the user moves the cursor.
  refreshActions() {
    const key = this.rows[this.at] ? rowKey(this.rows[this.at]) : null;
    this.updateChoices();
    const keep = this.moved || this.step === "cleanup";
    this.at = keep ? Math.max(0, this.rows.findIndex((r) => rowKey(r) === key)) : startAt(this.rows);
  }

  // The submitted value can be newer than the last change event.
  syncFilter() {
    if (this.query === this.rowsQuery) return;
    this.checkingFolder = null;
    this.folderError = null;
    this.shown = null;
    this.branchList.hovered = null;
    this.moved = false;
    this.updateChoices();
    this.at = startAt(this.rows);
  }

  /** @param {string} [repoKey] */
  updateChoices(repoKey) {
    this.rowsQuery = this.query;
    this.rows = stepRows(this);
    this.branchList.layout = null;
    if (repoKey) this.at = Math.max(0, this.rows.findIndex((r) => r.repo?.key === repoKey));
  }

  // Keep a cursor that the user moved to an action. A new list of accounts starts on workbench's selection.
  listLoaded() {
    const { step } = this;
    if (step === "actions") return this.refreshActions();
    const kept = this.moved && this.rows[this.at]?.action ? this.rows[this.at] : null;
    this.updateChoices();
    if (kept) this.at = cursorAt(this.rows, kept, 0);
    else if (listsProfiles(step)) this.at = this.firstAccount();
    else if (!this.moved) this.at = startAt(this.rows);
  }

  focus() {
    const input = this.filterInput ?? (this.step === "branch" ? this.newBranch.input : null);
    this.focusedInput = input;
    if (input) return input.focus();
    for (const input of this.inputs()) input.blur();
    this.handle.focus();
  }

  close() {
    this.closed = true;
    this.finder?.close();
  }

  dismiss() {
    this.close();
    closeOverlay(props().overlay);
  }

  // True the first time the popup starts a space or sends a request, false
  // after: a second Enter or click before it closes does nothing.
  firstAct() {
    if (this.acted) return false;
    this.acted = true;
    return true;
  }

  title() {
    return titleOf({ step: this.step, repo: this.repo, session: this.session, target: this.target, subject: this.lists.actions ?? this.subject });
  }

  // The actions of the branch list's row `i`: a linked worktree's, or a
  // local branch's with no worktree.
  /** @param {number} i @param {Context} cx */
  openActions(i, cx) {
    const r = this.rows[i];
    if (!hasActions(r)) return;
    this.at = i;
    this.subject = r.checkout ? { path: r.checkout.path, branch: r.checkout.branch } : { path: null, branch: r.branch.branch };
    this.go("actions", cx);
    cx.notify();
  }

  /** @param {WorktreeChoice} choice @param {Context} cx */
  newWorktree(choice, cx) {
    this.target = { ...choice, primary: null };
    this.go("profiles", cx);
  }

  // Moves to `step` and loads its list. Esc comes back to this step's row.
  /** @param {Step} step @param {Context} [cx] */
  go(step, cx) {
    this.trail.push({ step: this.step, at: this.at, row: this.rows[this.at] });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.arrive();
    loadStep(this, cx);
  }

  /** What belongs to the step before goes. */
  arrive() {
    this.unsent = false;
    this.newBranch.message = null;
    this.branchList.hovered = null;
    this.focus();
  }

  // A click on the row `i` the cursor can pick.
  /** @param {number} i @param {Context} cx */
  choose(i, cx, implicit = false) {
    const row = this.rows[i];
    if (!row || (row.profile && this.readingProject)) return;
    this.at = i;
    chooseRow(this, row, cx, implicit);
    cx.notify();
  }

  // Whether the list of the step is still to come, so that Enter waits. The rows of the actions step
  // say themselves when they wait for a read.
  loading() {
    const { step } = this;
    if (step === "actions" || step === "loss" || step === "branch" || step === "providers" || this.rows[0]?.folder) return false;
    return (!this.lists[step] && !this.failures[step]) || (step === "profiles" && this.readingProject);
  }

  // Enter: the cursor's row, as `enters` allows it.
  /** @param {Context} cx @param {boolean} [held] */
  enter(cx, held = false) {
    this.syncFilter();
    if (enters({ at: this.at, count: this.rows.length, loading: this.loading(), held, step: this.step })) this.choose(this.at, cx, !this.moved);
  }

  /** What Esc does now. */
  esc() {
    return this.query ? "clear" : this.trail.length ? "back" : "close";
  }

  /** @param {Context} cx */
  escape(cx) {
    if (this.checkingFolder) this.checkingFolder = null;
    else if (this.query) this.clearFilter(cx);
    else this.back(cx);
  }

  /** @param {Context} cx */
  clearFilter(cx) {
    this.filterInput.set_value("");
    this.syncFilter();
    this.focus();
    cx.notify();
  }

  // Back to the step before, with its list and row, else closes.
  /** @param {Context} cx */
  back(cx) {
    this.checkingFolder = null;
    const back = this.trail.pop();
    if (!back) return this.dismiss();
    // Provider selection does not cancel loading the list underneath it.
    if (this.step !== "providers") this.loads++;
    this.step = back.step;
    this.moved = back.row?.action === "connect";
    this.updateChoices();
    this.at = cursorAt(this.rows, back.row, back.at);
    this.arrive();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    this.syncFilter();
    // A button takes its own Enter and Space.
    const row = this.rows[this.at], mine = this.handle.is_focused(), once = !e.is_held;
    if (e.key === "escape") this.escape(cx);
    else if (this.step === "branch") return;
    else if (e.keystroke === "ctrl-s" && row?.repo) { if (once) togglePin(this, row.repo, cx); }
    else if (e.keystroke === "ctrl-s" && this.step === "profiles" && row?.profile) { if (once) toggleProject(this, row.profile, cx); }
    else if (e.keystroke === ACTIONS_KEY.keystroke && this.step === "checkouts" && hasActions(row)) { if (once) this.openActions(this.at, cx); }
    else if (e.keystroke === RUN_KEY.keystroke && this.step === "cleanup") { if (once) runCleanup(this); }
    else if (e.keystroke === "space" && this.step === "cleanup" && mine) { if (once && row?.prune && !row.off) toggle(this, row); }
    else if ((e.key === "down" || e.key === "up") && this.rows.length) [this.at, this.moved] = [moved(this.at, this.rows.length, e.key), true];
    else if (e.key === "enter" && mine) this.enter(cx, Boolean(e.is_held));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    const { width, height } = overlaySize(this.openingSize);
    if (this.finder) return this.finder.render(t, width, height, cx);
    this.at = Math.min(this.at, this.rows.length - 1);
    // Keep the filter and one option in short windows.
    const input = this.filterInput, room = height - EDGES - (input ? FIELD + GAP : 0);
    const least = this.step === "checkouts" && this.lists.checkouts?.warning ? 2 * DIALOG_ROW : DIALOG_ROW;
    const title = room >= TITLE + GAP + least ? TITLE + GAP : 0;
    const keys = room >= title + FOOTER_HEIGHT + GAP + least ? FOOTER_HEIGHT + GAP : 0;
    const hints = keyHints({ step: this.step, row: this.loading() ? undefined : this.rows[this.at], esc: this.esc(), runs: Boolean(runRow(this.rows)) });
    return dialogFrame("workbench-start", t, { tight: true }).track_focus(this.handle).max_w(width - 2).max_h(height - 2)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .when(title > 0, (root) => root.child(dialogTitle(this.title(), () => this.dismiss(), t, {
        back: this.trail.length ? (cx) => this.back(cx) : undefined,
        extras: this.readingProject && this.step === "profiles" ? [div().role("status").text_color(t.muted).child("Checking the project account…")] : [],
      })
        .h(TITLE).pl(this.trail.length ? 2 : 8).pr(2)))
      .when(Boolean(input), (root) => root.child(textField({
        id: "rs-filter", input, label: this.step === "repos" ? "Filter repos" : "Filter branches", typing: this.typing(input), size: "dialog", icon: ICON.search,
        clear: this.query ? (cx) => this.clearFilter(cx) : undefined,
      }, t)))
      .child(drawList(this, rowSizes(width, this.step === "profiles"), room - title - keys, t))
      .when(keys > 0, (root) => root.child(footer(hints, t)));
  }
}
