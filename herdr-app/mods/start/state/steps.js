// Where the popup is: its step, what the user chose before it, the rows and the row with the cursor. A choice goes on to
// the next step or starts something.
import { InputState } from "gpui-base";
import { closeOverlay, home, props } from "herdr";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { folderProblem } from "../data/workbench.js";
import { sessionsAt } from "../model/actions.js";
import { cursorAt, enters, expandHome, hasActions, moved, rowKey, startAt, targetsBranch } from "../model/rows.js";
import { profiles } from "../model/profiles.js";
import { stepRows } from "../model/step-rows.js";
import { firstStep, listsProfiles, titleOf, usesProject } from "../model/steps.js";
import { Launch } from "./launch.js";
import { Marks } from "./marks.js";
import { NewBranch } from "./new-branch.js";
import { Reads } from "./reads.js";
import { Actions } from "./actions.js";

/** @import { Context, FocusHandle } from "gpui-kit" */
/** @import { InputState as Field } from "gpui-base" */
/** @import { Subject, WorktreeChoice } from "../model/branches.js" */
/** @import { Repo, Row, StartProps, Step, Target } from "../model/rows.js" */
/** @import { ProjectAccounts } from "../../../shared/sessions/accounts.js" */

export class Steps {
  moved = false; // the arrows moved the cursor since the step or filter changed
  /** Counts the changes of the step and the filter. After one, no row is under the pointer. */
  turn = 0;
  /** Steps and cursor positions for Esc. @type {{step: Step, at: number, row?: Row}[]} */
  trail = [];
  /** The folder that the user typed, while it is checked. @type {{path: string, folder: string} | null} */
  checkingFolder = null;
  /** @type {string | null} */
  folderError = null;
  /** The user closed the popup. Until it goes, no session may start. */
  closed = false;
  filters = {
    repos: InputState.new({ placeholder: "Filter repos or enter a folder (~/… or /…)" }),
    checkouts: InputState.new({ placeholder: "Filter worktrees and branches" }),
  };
  /** The input that has the keyboard, for the accent of its border. @type {Field | null} */
  typing = null;
  marks = new Marks(this);
  launch = new Launch(this);
  actions = new Actions(this);
  newBranch = new NewBranch(this);

  /** @param {StartProps} asked what opened the popup, as main.js explains @param {FocusHandle} handle of the popup */
  constructor(asked, handle) {
    const { repo, path, folder, label, sessions, profiles: known } = asked, step = firstStep(asked), acts = step === "actions";
    this.asked = asked;
    this.handle = handle;
    this.step = step;
    // A repo outside <root>/projects has no owner/repo. Its path names it.
    const key = repo ?? (acts || step === "cleanup" ? path : null);
    this.repo = key ? { key, path } : null;
    /** What the actions step acts on. @type {Subject} */
    this.subject = acts ? { path: asked.worktree ?? null, branch: asked.branch ?? null } : null;
    /** @type {Target} */
    this.target = folder ? { folder, label, sessions: sessionsAt(sessions, folder) } : null;
    // The first paint has the accounts that the sidebar read. No one starts before those of this folder are in.
    const snapshot = step === "profiles" && known ? profiles(known) : null;
    this.reads = new Reads(this, snapshot);
    /** The row with the cursor, or -1 when Enter must not run one by surprise. @type {number} */
    this.at = snapshot?.picked ?? 0;
    for (const input of Object.values(this.filters)) {
      input.on("change", (_e, cx) => {
        if (input !== this.filter) return;
        this.syncFilter();
        cx.notify();
      });
      input.on("submit", (_e, cx) => { if (input === this.filter) this.enter(cx); });
    }
    for (const input of this.inputs()) followTyping(input, (typing) => {
      if (typing) this.typing = input;
      else if (this.typing === input) this.typing = null;
    });
    this.updateChoices();
    this.focus();
  }

  inputs() {
    return [...Object.values(this.filters), this.newBranch.input];
  }

  get filter() {
    return this.step === "repos" || this.step === "checkouts" ? this.filters[this.step] : null;
  }

  get query() {
    return this.filter?.value() ?? "";
  }

  /** The folder whose project has the accounts of the profiles step. */
  get projectFolder() {
    return targetsBranch(this.target) ? this.target.primary : this.target.folder;
  }

  title() {
    return titleOf({ step: this.step, repo: this.repo, session: this.asked.session, target: this.target, subject: this.reads.lists.actions ?? this.subject });
  }

  focus() {
    const input = this.typing = this.filter ?? (this.step === "branch" ? this.newBranch.input : null);
    if (input) return input.focus();
    for (const input of this.inputs()) input.blur();
    this.handle.focus();
  }

  dismiss() {
    this.closed = true;
    closeOverlay(props().overlay);
  }

  /** Why the account of the project cannot start. Then no other one starts before the user chooses it. */
  projectProblem() {
    return usesProject(this.step) && this.reads.lists[this.step]?.problem || null;
  }

  /** The row of the account that starts first, or -1 with a problem that the user must see first. */
  firstAccount() {
    const list = listsProfiles(this.step) ? this.reads.lists[this.step] : null;
    if (!list) return 0;
    return this.projectProblem() && !list.rows[list.picked]?.project ? -1 : list.picked;
  }

  /** The accounts of this folder came in, after those of the sidebar. @param {Pick<Context, "notify">} cx */
  accountsRead(cx) {
    const kept = this.moved && this.rows[this.at] ? rowKey(this.rows[this.at]) : null;
    this.updateChoices();
    this.at = kept ? this.rows.findIndex((r) => rowKey(r) === kept) : this.firstAccount();
    cx.notify();
  }

  /** The user made an account the one of the project, or cleared that. @param {ProjectAccounts} project */
  projectSaved(project) {
    this.reads.setProject("profiles", project);
    if (this.step !== "profiles") return;
    this.updateChoices();
    if (!this.moved && this.projectProblem()) this.at = this.firstAccount();
  }

  /** The project has another account than the list says, so the user chooses again. @param {ProjectAccounts} project @param {Pick<Context, "notify">} cx */
  projectChanged(project, cx) {
    if (usesProject(this.step)) this.reads.setProject(this.step, project, "The project account changed.");
    this.updateChoices();
    this.at = -1;
    cx.notify();
  }

  /** @param {string} [repoKey] the repo that gets the cursor */
  updateChoices(repoKey) {
    this.rowsQuery = this.query;
    this.rows = stepRows(this);
    this.at = repoKey ? Math.max(0, this.rows.findIndex((r) => r.repo?.key === repoKey)) : Math.min(this.at, this.rows.length - 1);
  }

  /** Builds the rows again after a hint lands. */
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

  // Keep a cursor that the user moved to an action. A new list of accounts starts on the first one to start.
  listLoaded() {
    if (this.step === "actions") return this.refreshActions();
    const kept = this.moved && this.rows[this.at]?.action ? this.rows[this.at] : null;
    this.updateChoices();
    if (kept) this.at = cursorAt(this.rows, kept, 0);
    else if (listsProfiles(this.step)) this.at = this.firstAccount();
    else if (!this.moved) this.at = startAt(this.rows);
  }

  // The submitted value can be newer than the last change event.
  syncFilter() {
    if (this.query === this.rowsQuery) return;
    this.checkingFolder = null;
    this.folderError = null;
    this.turn++;
    this.moved = false;
    this.updateChoices();
    this.at = startAt(this.rows);
  }

  /** @param {Context} cx */
  clearFilter(cx) {
    this.filter.set_value("");
    this.syncFilter();
    this.focus();
    cx.notify();
  }

  /** @param {"up" | "down"} key */
  move(key) {
    this.point(moved(this.at, this.rows.length, key));
  }

  /** The user puts the cursor on a row. @param {number} at */
  point(at) {
    this.at = at;
    this.moved = true;
  }

  // Moves to `step` and loads its list. Esc comes back to this step's row.
  /** @param {Step} step @param {Context} cx */
  go(step, cx) {
    this.trail.push({ step: this.step, at: this.at, row: this.rows[this.at] });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.arrive();
    this.reads.load(cx);
  }

  /** What belongs to the step before goes. */
  arrive() {
    this.turn++;
    this.actions.arrive();
    this.newBranch.arrive();
    this.focus();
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

  // Back to the step before, with its list and row, else closes.
  /** @param {Context} cx */
  back(cx) {
    this.checkingFolder = null;
    const back = this.trail.pop();
    if (!back) return this.dismiss();
    // Provider selection does not cancel loading the list underneath it.
    if (this.step !== "providers") this.reads.drop();
    this.step = back.step;
    this.moved = back.row?.action === "connect";
    this.updateChoices();
    this.at = cursorAt(this.rows, back.row, back.at);
    this.arrive();
    cx.notify();
  }

  // Whether the list of the step is still to come, so that Enter waits. The rows of the actions step
  // say themselves when they wait for a read.
  loading() {
    const { step, reads: { lists, failures, readingProject } } = this;
    if (step === "actions" || step === "loss" || step === "branch" || step === "providers" || this.rows[0]?.folder) return false;
    return (!lists[step] && !failures[step]) || (step === "profiles" && readingProject);
  }

  // Enter: the cursor's row, as `enters` allows it.
  /** @param {Context} cx @param {boolean} [held] */
  enter(cx, held = false) {
    this.syncFilter();
    if (enters({ at: this.at, count: this.rows.length, loading: this.loading(), held, step: this.step })) this.choose(this.at, cx, !this.moved);
  }

  /** What Enter or a click does with the row `i`. @param {number} i @param {Context} cx @param {boolean} [implicit] the user did not go to it */
  choose(i, cx, implicit = false) {
    const row = this.rows[i], { launch, actions } = this;
    if (!row || (row.profile && this.reads.readingProject)) return;
    this.at = i;
    if (row.act === "back") this.back(cx);
    else if (row.off) cx.notify(); // the row says why
    else if (row.act === "loss") actions.confirm();
    else if (row.act === "cleanup") actions.cleanUp();
    else if (row.prune) this.toggle(row);
    else if (row.act) actions.run(row, cx);
    else if (row.repo) this.pickRepo(row.repo, cx);
    else if (row.folder) this.pickFolder(row.folder, cx);
    else if (row.checkout) this.pickCheckout(row.checkout, cx);
    else if (row.branch || row.remote) this.newWorktree(row.branch ?? row.remote, cx);
    else if (row.session) launch.show(row.session);
    else if (row.profile) launch.startIn(row.profile, cx, implicit);
    else if (row.provider) launch.connect(row.provider);
    else this.runCommand(row, cx);
    cx.notify();
  }

  /** @param {Row} row @param {Context} cx */
  runCommand({ action, name }, cx) {
    if (action === "retry") {
      this.moved = false;
      this.reads.load(cx);
    } else if (action === "connect") this.go("providers", cx);
    else if (action === "empty") this.launch.startEmpty();
    else if (action === "branch" || action === "create") {
      this.go("branch", cx);
      if (name) this.newBranch.fill(name, cx);
    } else if (action === "cleanup") this.go("cleanup", cx);
    else if (action === "terminal") this.launch.startTerminal();
    else if (action === "resume") this.launch.resume();
  }

  /** Checks or unchecks a row of the cleanup. The cursor stays on it. @param {Row} row */
  toggle({ prune: { branch } }) {
    this.actions.toggle(branch);
    this.updateChoices();
  }

  /** The actions of the branch list's row `i`: a linked worktree's, or a local branch's with no worktree. @param {number} i @param {Context} cx */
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

  /** Where the worktree of this target goes out from, once it is known. @param {import("../model/rows.js").BranchTarget} target @param {string} primary */
  setPrimary(target, primary) {
    target.primary = primary;
  }

  /** @param {Pick<Repo, "key" | "path">} repo @param {Context} cx */
  pickRepo({ key, path }, cx) {
    this.repo = { key, path: expandHome(path, home()) };
    this.filters.checkouts.set_value("");
    this.go("checkouts", cx);
  }

  /** @param {{path: string, branch?: string, folder: string}} checkout @param {Context} cx */
  pickCheckout({ path, branch, folder }, cx) {
    this.target = { folder: path, label: branch ?? folder, sessions: sessionsAt(this.asked.sessions, path) };
    this.go("profiles", cx);
  }

  /** A folder that the user typed, if it is there. @param {string} folder @param {Context} cx */
  pickFolder(folder, cx) {
    if (this.checkingFolder) return;
    const typed = this.checkingFolder = { path: expandHome(folder, home()), folder };
    this.folderError = null;
    cx.spawn(async (cx) => {
      const problem = await folderProblem(typed.path);
      if (this.checkingFolder !== typed) return;
      this.checkingFolder = null;
      if (this.query !== folder) this.syncFilter();
      else if (problem) this.folderError = problem;
      else {
        this.repo = null;
        this.pickCheckout(typed, cx);
      }
      cx.notify();
    });
  }
}
