// A popup that starts an agent session in a new space. Enter a folder or
// pick a repo and one of its checkouts, a remote branch or a new branch.
// Then pick a workbench profile or, for an existing folder, a terminal or its saved
// sessions. ↑/↓ move, Enter picks, typing filters the repos and branches, Ctrl-S
// pins or unpins a repo and sets or clears the account of a project, ⌘K, a right-click or a row's "…" opens the actions
// of a worktree or local branch, Esc goes back or closes. The branch list
// has "Clean up N merged…". That step lists wt's prune preview, checked unless
// skipped. Space unchecks, ⌘↵ sends one request for the checked ones.
//
// workbench-spaces opens it with these props, which say where it starts:
// - {}: the repos, from the "+" of the sidebar's header.
// - { repo, path }: the checkouts of a repo, from a repo row's "+". With
//   step: "branch" as well: the branch name of a new worktree.
// - { folder, label, repo?, profileTsv?, agents? }: the profiles, from a checkout row.
// - { step: "continue", folder, session: { target, title, profile } }: the other
//   Claude profiles, in which a saved Claude session continues.
// - { step: "fork" | "summary", folder, session: { id, title, profile } }: the
//   profiles for a new session from a live or saved one (see shared/fork.js).
// - { step: "actions", repo, path, worktree, branch? }: a worktree's actions:
//   `path` is the primary checkout, `worktree` the folder to act on, else null
//   for the local `branch`.
// - { step: "cleanup", repo, path }: the merged worktrees and branches of a repo.
// - { step: "search", hit? }: Search or run, or a session that it found, which
//   the separate picker in finder.js shows.
// `repo` is owner/repo (null for an actions or cleanup step outside
// <root>/projects), `path` any checkout of it, and `label` the folder's branch or
// name. Each of them but a search also gets `open`, the local folders where
// sessions run, `sessions`, the live sessions there as { path, title, status,
// pane, space }, `busy`, the working and blocked agents as { path, title, status },
// and `engine`, the copyId of the workbench-spaces engine that runs removals.
//
// model.js has the lists and cursor rules, loading.js reads them, and rows.js draws the rows.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, appHome, knownAgents, checking, notify, readTextFile, shared, setShared } from "herdr";
import { branchError, readBranchRule } from "../../shared/branch-name.js";
import { tilde, workbenchRoot, workbenchPath, worktreeFolder } from "../../shared/paths.js";
import { overlaySize, START_SIZE } from "../../shared/popup.js";
import {
  firstStep, enterAt, hasActions, targetsBranch, startAt, keyHints, ACTIONS_KEY, RUN_KEY,
  profiles, withProject, cursorAt, withPins, expandHome, choices, loadingText, failedText, listsProfiles,
} from "./model.js";
import { actionHints, mergedCount, mergedWithChanges, newWorktreeArgs } from "./branches.js";
import { sessionsAt, sessionsIn, busyIn, lossOf, lossText, worktreeRequest, cleanupRequest } from "./actions.js";
import { repoDir, dropStale, openPr, errorMessage, newBranchProblem } from "./git.js";
import { loadStep, newHints, projectOf } from "./loading.js";
import { SearchPopup } from "./finder.js";
import {
  ROW_HEIGHT, SECTION_HEIGHT, BranchList, actionsNote, branchField, cleanupNote, icon, listRow, lossNote, pinButton, poolRow, projectButton,
  rowKey, rowSizes, sectionHeader,
} from "./rows.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { StartProps, KnownAgent, Step, Lists, Row, Target, Repo, Profile } from "./model.js" */
/** @import { WorktreeChoice, Subject } from "./branches.js" */
/** @import { ActionRow, Session, PendingLoss } from "./actions.js" */
/** @import { Theme } from "./rows.js" */

/** @param {string} key */
const repoName = (key) => key.split("/").pop();
/** @param {...string} parts */
const crumbs = (...parts) => parts.join(" › ");

export default class RepoStart extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {StartProps | import("./finder.js").SearchProps} */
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
    this.actionMessage = null;
    this.acted = false; // whether the popup started a space or sent a request, which it does once
    this.branchList = new BranchList();
    // Use one snapshot for the first paint and Enter. Never replace a list
    // after the user has started choosing a profile.
    const initial = this.step === "profiles" && p.profileTsv ? profiles(p.profileTsv) : null;
    /** @type {number} */
    this.at = initial?.picked ?? 0;
    this.moved = false; // the arrows moved the cursor since the step or filter changed
    /** @type {{step: Step, at: number, row?: Row}[]} */
    this.trail = []; // steps and cursor positions for Esc
    /** @type {Lists} */
    this.lists = { repos: null, checkouts: null, profiles: initial, continue: null, fork: null, summary: null, actions: null, cleanup: null };
    /** @type {Partial<Record<keyof Lists, string>>} */
    this.failures = {};
    this.hints = newHints();
    this.closed = false;
    /** @type {Repo[]} */
    this.repoOrder = null;
    /** @type {Set<string>} */
    this.pendingPins = new Set();
    this.loads = 0;
    /** @type {KnownAgent[]} */
    this.agents = p.agents ?? [];
    /** @type {Target} */
    this.target = p.folder ? { folder: p.folder, label: p.label, sessions: sessionsAt(this.sessions, p.folder) } : null;
    this.session = p.session ?? null;
    this.filters = {
      repos: InputState.new({ placeholder: "Filter repos or enter a folder (~/… or /…)" }),
      checkouts: InputState.new({ placeholder: "Filter worktrees and branches" }),
    };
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
    this.branchInput = InputState.new({ placeholder: "Branch name" });
    this.branchHelp = "Any name that Git takes, then Enter for a profile";
    this.branchInput.on("change", (_e, cx) => {
      if (this.branchInput.value() !== this.branchChecked) this.branchMessage = null;
      cx.notify();
    });
    this.branchInput.on("submit", (_e, cx) => this.submitBranch(cx));
    // An input's border takes the accent only while it holds the keyboard.
    this.focusedInput = null;
    for (const input of [...Object.values(this.filters), this.branchInput]) {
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
    if (!this.agents.length) cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    this.branchRule = readBranchRule(readTextFile, workbenchRoot(appHome()));
    cx.spawn(async (cx) => {
      const rule = await this.branchRule;
      if (rule?.help) this.branchHelp = rule.help;
      cx.notify();
    });
    if (initial) this.readProject(cx);
    else loadStep(this, cx);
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
      if (!stays && !this.moved) this.at = this.lists.profiles.picked;
      cx.notify();
    });
  }

  // Makes `profile` the account of the project for its tool, or clears that.
  /** @param {Profile} profile @param {Context} cx */
  toggleProject({ id, tool, project }, cx) {
    if (this.savingProject || this.readingProject) return;
    this.savingProject = id;
    this.focus();
    cx.notify();
    const args = project ? ["--project-account", tool, "--clear"] : ["--project-account", id];
    const write = exec(workbenchPath(appHome()), args, { cwd: this.projectFolder });
    // The write can finish after Esc. Only the list update belongs to this popup.
    cx.spawn(async () => {
      try {
        const r = await write;
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
      } catch (e) {
        notify({ title: project ? "Couldn't clear the account of this project" : `Couldn't use ${id} for this project`, body: errorMessage(e), level: "error" });
      }
    }, { owner: null });
    cx.spawn(async (cx) => {
      const r = await write.catch(/** @returns {null} */ () => null);
      this.savingProject = null;
      if (r?.code === 0 && !this.closed) this.readProject(cx, true);
      cx.notify();
    });
  }

  get filterInput() {
    return this.step === "repos" || this.step === "checkouts" ? this.filters[this.step] : null;
  }

  get query() {
    return this.filterInput?.value() ?? "";
  }

  // The input of actionRows for the actions step, as the reads are now.
  actionInput() {
    const facts = this.lists.actions;
    const path = facts ? facts.path : this.subject.path;
    const branch = facts ? facts.branch : this.subject.branch;
    return {
      subject: this.subject, facts, failed: this.failures.actions,
      sessions: path ? sessionsIn(this.sessions, path) : [],
      busy: path ? busyIn(this.busy, path) : [],
      ...actionHints(this.hints, branch, facts?.gone, facts),
    };
  }

  // The input of cleanupRows for the cleanup step, as the reads are now.
  cleanupInput() {
    const preview = this.lists.cleanup;
    const facts = preview && { ...preview, changed: mergedWithChanges(preview.local, this.hints.wt, preview.candidates) };
    return { facts, sessions: this.sessions, busy: this.busy, prs: this.hints.prs, unchecked: this.unchecked };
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
    if (this.step !== "actions" && this.step !== "cleanup") return;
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
    /** @type {string | null} */
    this.shown = null;
    this.branchList.hovered = null;
    this.moved = false;
    this.updateChoices();
    this.at = startAt(this.rows);
  }

  /** @param {string} [repoKey] */
  updateChoices(repoKey) {
    this.rowsQuery = this.query;
    const { step, lists, rowsQuery, target } = this;
    /** @type {Row[]} */
    let rows;
    if (step === "repos") rows = choices(step, lists.repos, rowsQuery);
    else if (step === "checkouts") rows = choices(step, lists.checkouts, rowsQuery, target, mergedCount(lists.checkouts, this.hints.wt));
    else if (step === "actions") rows = choices(step, this.actionInput());
    else if (step === "cleanup") rows = choices(step, this.cleanupInput());
    else if (step === "loss") rows = choices(step, this.pendingLoss.text);
    else if (step === "branch" || step === "providers") rows = choices(step);
    else if (step === "fork" || step === "summary") rows = choices(step, lists[step]);
    else rows = choices(step, lists[step], rowsQuery, target);
    this.rows = rows;
    this.branchList.layout = null;
    if (repoKey) this.at = Math.max(0, this.rows.findIndex((r) => r.repo?.key === repoKey));
  }

  // Keep a moved cursor. A new profile list starts on workbench's selection.
  listLoaded() {
    const { step } = this;
    if (step === "actions") return this.refreshActions();
    const selected = this.moved && this.rows[this.at]?.action === "connect" ? this.rows[this.at] : null;
    this.updateChoices();
    if (selected) this.at = cursorAt(this.rows, selected, 0);
    else if (listsProfiles(step)) this.at = this.lists[step]?.picked ?? 0;
    else if ((step === "checkouts" || step === "cleanup") && !this.moved) this.at = startAt(this.rows);
  }

  focus() {
    const input = this.filterInput ?? (this.step === "branch" ? this.branchInput : null);
    this.focusedInput = input;
    if (input) input.focus();
    else {
      for (const input of Object.values(this.filters)) input.blur();
      this.branchInput.blur();
      this.handle.focus();
    }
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

  // Opens a new space on this computer, where the lists come from, in `folder`
  // running `argv`, else a shell, and closes the popup.
  /** @param {string} folder @param {string[]} [argv] */
  start(folder, argv = null) {
    if (!this.firstAct()) return;
    this.dismiss();
    run("space.new", argv ? { folder, machine: "", argv } : { folder, machine: "" });
  }

  // The tool's entry among the agents the app knows: claude and codex by key,
  // agy by the command that starts it.
  /** @param {string} tool */
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  title() {
    if (this.step === "providers") return "Connect account · Choose a provider";
    if (this.step === "repos") return "Start in a repo or folder";
    if (this.step === "checkouts") return this.repo.key;
    if (this.step === "branch") return crumbs(repoName(this.repo.key), "New worktree");
    if (this.step === "continue") return `Continue “${this.session.title}”`;
    if (this.step === "fork") return `Fork “${this.session.title}”`;
    if (this.step === "summary") return `New session from “${this.session.title}”`;
    if (this.step === "actions") return crumbs(repoName(this.repo.key), this.subjectLabel());
    if (this.step === "cleanup") return crumbs(repoName(this.repo.key), "Clean up merged");
    if (this.step === "loss") return crumbs(repoName(this.repo.key), this.subjectLabel(), this.lists.actions.path ? "Remove" : "Delete");
    const target = this.target;
    const shown = targetsBranch(target) ? target.base ?? (target.existing ? target.branch : `new ${target.branch}`) : target.label;
    return this.repo ? crumbs(repoName(this.repo.key), shown) : shown;
  }

  // The branch of the actions step's subject, else its folder's name.
  subjectLabel() {
    const { path, branch } = this.lists.actions ?? this.subject;
    return branch ?? path.split("/").pop();
  }

  // Who writes the summary that a new session starts from.
  summaryNote() {
    if (this.step !== "summary" || !this.lists.summary?.rows.length) return "";
    return `${this.session.profile} writes a summary with its quota. The new session can also read the transcript.`;
  }

  // An optional first line above the rows the cursor can pick.
  /** @param {Theme} t */
  note(t) {
    if (this.step === "branch") return this.branchField(t);
    if (this.step === "actions") return actionsNote(this.actionInput(), this.actionMessage, t);
    if (this.step === "loss") return lossNote(this.pendingLoss.text, this.actionMessage, t);
    if (this.step === "cleanup") return this.cleanupNote(t);
    const list = this.lists[this.step];
    const line = h_flex().h(ROW_HEIGHT).px(8).gap(9).items_center();
    if (this.step === "providers") return line.text_color(t.muted).child("Finish sign-in in the new terminal, then reopen this picker.");
    if (this.rows[0]?.folder) return this.folderError ? line.text_color(t.blocked).child(this.folderError) : null;
    if (list && "warning" in list && list.warning) {
      return line.id("rs-warning").text_color(t.blocked).tooltip(list.warning)
        .child(div().flex_1().min_w(0).truncate().child(`Couldn't read remote branches: ${list.warning}`));
    }
    if (this.step === "checkouts" && list && this.rows[0]?.action) return line.text_color(t.dim).child("No matching branches");
    if (this.step === "profiles" && this.lists.profiles?.problem && this.lists.profiles.rows.length) {
      return div().id("rs-project-problem").flex_none().px(8).py(6).text_size(11.5).text_color(t.blocked)
        .child(`${this.lists.profiles.problem} Repair it, or move to another account and press Enter.`);
    }
    if (this.step === "profiles" && list && !this.lists.profiles.rows.length) {
      return line.text_color(t.dim).child(icon("x")).child("No accounts connected");
    }
    if (list && (this.step === "fork" || this.step === "summary")) {
      if (!this.lists[this.step].rows.length) return line.text_color(t.dim).child(icon("x")).child(`${this.session.profile} is not connected. Reconnect it in Accounts.`);
      const text = this.summaryNote();
      return text ? div().flex_none().px(8).pb(4).text_size(11.5).text_color(t.muted).child(text) : null;
    }
    if (list) return this.step === "continue" && !this.lists.continue.rows.length ? line.text_color(t.dim).child(icon("x")).child("No other Claude account") : null;
    const failed = this.failures[this.step];
    if (failed) return line.text_color(t.blocked).child(icon("x")).child(div().flex_1().min_w(0).child(failedText(this.step, failed)));
    return line.text_color(t.dim).child(icon("spinner").spin(900)).child(loadingText(this.step));
  }

  // The actions of the branch list's row `i`: a linked worktree's, or a
  // local branch's with no worktree.
  /** @param {number} i @param {Context} cx */
  openActions(i, cx) {
    const r = this.rows[i];
    if (!hasActions(r)) return;
    this.at = i;
    this.subject = r.checkout ? { path: r.checkout.path, branch: r.checkout.branch } : { path: null, branch: r.branch.branch };
    this.actionMessage = null;
    this.go("actions", cx);
    cx.notify();
  }

  // Runs the actions row `row`: a PR in the browser, else a removal, which
  // first asks in the loss step when it would lose work. Each needs git's
  // read, as its row's `off` says.
  /** @param {ActionRow} row @param {Context} cx */
  runAction(row, cx) {
    const facts = this.lists.actions;
    if (!facts) return;
    if (row.act === "pr" || row.act === "create-pr") {
      if (!facts.repo) return;
      const repo = `github.com/${facts.repo}`;
      if (row.act === "pr") return this.browsePr(["pr", "view", String(row.pr.number), "--web", "--repo", repo], `open PR #${row.pr.number}`, facts.primary, cx);
      return this.browsePr(["pr", "create", "--web", "--head", facts.branch, "--repo", repo], "create a PR", facts.primary, cx);
    }
    const loss = lossOf(row, facts);
    if (!loss) return this.send(worktreeRequest(row, facts, null, Date.now()));
    this.pendingLoss = { row, loss, text: lossText(row, loss, facts) };
    this.go("loss", cx);
  }

  // The cleanup step of the repo, from the branch list's pinned row.
  /** @param {Context} cx */
  openCleanup(cx) {
    this.unchecked = new Set();
    this.actionMessage = null;
    this.go("cleanup", cx);
  }

  // Checks or unchecks the cleanup's row `row`; the cursor stays on it.
  /** @param {ActionRow} row */
  toggle(row) {
    const { branch } = row.prune;
    if (this.unchecked.has(branch)) this.unchecked.delete(branch);
    else this.unchecked.add(branch);
    this.updateChoices();
  }

  // Sends the cleanup of the checked rows while its run row is on.
  runCleanup() {
    const runRow = this.rows.find((r) => r.act === "cleanup");
    if (runRow && !runRow.off) this.send(cleanupRequest(this.cleanupInput().facts, this.rows, Date.now()));
  }

  // Runs gh with `args` in `cwd`, closes the popup, and says when gh
  // couldn't `what`. The run outlives the popup, as a pin's write does.
  /** @param {string[]} args @param {string} what @param {string} cwd @param {Context} cx */
  browsePr(args, what, cwd, cx) {
    if (!this.firstAct()) return;
    const opening = openPr(args, cwd);
    cx.spawn(async () => {
      try {
        await opening;
      } catch (e) {
        notify({ title: `Couldn't ${what}`, body: errorMessage(e), level: "error" });
      }
    }, { owner: null });
    this.dismiss();
  }

  // Hands `request` to the engine of the sidebar copy that opened the popup
  // and closes it; the engine's toast reports.
  /** @param {ReturnType<typeof worktreeRequest> | ReturnType<typeof cleanupRequest>} request */
  send(request) {
    if (!this.engine) {
      this.actionMessage = "Show the Spaces sidebar: it runs removals. Nothing was sent.";
      return;
    }
    if (!this.firstAct()) return;
    const command = `workbench-spaces.worktree-${this.engine}`;
    setShared(command, request);
    run(command);
    this.dismiss();
  }

  // Start every write before the popup can close. workbench serializes them on disk.
  /** @param {Repo} repo @param {Context} cx */
  togglePin({ key, pinned }, cx) {
    if (this.pendingPins.has(key)) return;
    const action = pinned ? "unpin" : "pin";
    this.pendingPins.add(key);
    this.focus();
    cx.notify();
    const write = exec(workbenchPath(appHome()), [`--${action}`, key]);
    // The write can finish after Esc. Only the list update belongs to this popup.
    cx.spawn(async () => {
      try {
        const r = await write;
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        const stamp = "workbench-start.pinsChanged";
        setShared(stamp, (shared(stamp) ?? 0) + 1);
      } catch (e) {
        notify({ title: `Couldn't ${action} ${key}`, body: errorMessage(e), level: "error" });
      }
    }, { owner: null });
    cx.spawn(async (cx) => {
      const r = await write.catch(/** @returns {null} */ () => null);
      // A later snapshot may already include this change.
      if (r?.code === 0 && this.lists.repos.find((repo) => repo.key === key)?.pinned === pinned) {
        this.lists.repos = withPins(this.repoOrder, r.stdout);
        if (this.step === "repos" && !this.rows[0]?.folder) this.updateChoices(this.rows[this.at]?.repo?.key);
      }
      this.pendingPins.delete(key);
      cx.notify();
    });
  }

  /** @param {Row} row @param {Context} cx */
  pickFolder(row, cx) {
    if (this.checkingFolder) return;
    const path = expandHome(row.folder, home());
    const target = { path, folder: row.folder };
    this.checkingFolder = target;
    this.folderError = null;
    cx.spawn(async (cx) => {
      let failed = "Enter an existing folder you can access.";
      try {
        const r = await exec("/bin/test", ["-d", path, "-a", "-r", path, "-a", "-x", path]);
        if (r.code === 0) failed = null;
      } catch (e) { failed = errorMessage(e, failed) || failed; }
      if (this.checkingFolder !== target) return;
      this.checkingFolder = null;
      if (this.query !== row.folder) this.syncFilter();
      else if (failed) this.folderError = failed;
      else {
        this.repo = null;
        this.pickCheckout(target, cx);
      }
      cx.notify();
    });
  }

  /** @param {Repo} r @param {Context} cx */
  pickRepo(r, cx) {
    this.repo = { key: r.key, path: expandHome(r.path, home()) };
    this.filters.checkouts.set_value("");
    this.go("checkouts", cx);
  }

  /** @param {{path: string, branch?: string, folder: string}} c @param {Context} cx */
  pickCheckout(c, cx) {
    this.target = { folder: c.path, label: c.branch ?? c.folder, sessions: sessionsAt(this.sessions, c.path) };
    this.go("profiles", cx);
  }

  // The branch step with the filter's text filled in and checked.
  /** @param {string} name @param {Context} cx */
  createWorktree(name, cx) {
    this.go("branch");
    this.branchInput.set_value(name);
    this.checkBranch(cx, () => {});
  }

  // A new branch with a good name goes to the profiles, which workbench
  // lists from the primary clone, where wt makes the worktree.
  /** @param {Context} cx */
  submitBranch(cx) {
    this.checkBranch(cx, (branch, cx) => this.newWorktree({ branch }, cx));
  }

  // Checks the name in the field, then runs `then` or shows why not until the field changes.
  // An answer for a name that is no longer there does nothing.
  /** @param {Context} cx @param {(branch: string, cx: Context) => void} then */
  checkBranch(cx, then) {
    const text = this.branchInput.value(), branch = text.trim(), check = this.branchCheck = Symbol();
    cx.spawn(async (cx) => {
      const why = branchError(branch, await this.branchRule)
        ?? await newBranchProblem(this.repo.path, worktreeFolder(repoDir(this.repo.key), branch), branch).catch(errorMessage);
      if (this.closed || this.step !== "branch" || this.branchCheck !== check || this.branchInput.value() !== text) return;
      this.branchMessage = why;
      this.branchChecked = text;
      if (!why) then(branch, cx);
      cx.notify();
    });
  }

  // Shows a live session: its pane, else its space.
  /** @param {Session} session */
  goToSession({ pane, space }) {
    this.dismiss();
    if (pane) run("pane.focus", { pane });
    else run("space.select", { id: space });
  }

  /** @param {WorktreeChoice} choice @param {Context} cx */
  newWorktree(choice, cx) {
    this.target = { ...choice, primary: null };
    this.go("profiles", cx);
  }

  /** @param {Profile} r @param {Context} cx */
  pickProfile(r, cx) {
    const target = this.target;
    if (!targetsBranch(target)) return this.start(target.folder, [workbenchPath(appHome()), "--here", "--start", r.id]);
    const argv = newWorktreeArgs(target, r.id, repoDir(this.repo.key), workbenchPath(appHome()));
    if (!target.gone) return this.start(target.primary, argv);
    if (!this.firstAct()) return;
    // The stale record must be gone before wt switch runs, even if the popup closes.
    const dropping = dropStale(target.primary, target.branch);
    dropping.catch(() => {});
    cx.spawn(async () => {
      try {
        await dropping;
        run("space.new", { folder: target.primary, machine: "", argv });
      } catch (e) {
        notify({ title: `Couldn't open ${target.branch}`, body: errorMessage(e), level: "error" });
      }
    }, { owner: null });
    this.dismiss();
  }

  // Continues the saved session in the profile `r`, which workbench copies it into.
  /** @param {Profile} r */
  continueIn(r) {
    const argv = [workbenchPath(appHome()), "--here", "--session", this.session.target, "--account", r.id];
    this.start(this.target.folder, argv);
  }

  // Starts a new session from this one in the profile `r`. workbench forks it, or gives
  // the new one its transcript or a summary.
  /** @param {"fork" | "summary"} how @param {Profile} r */
  startFrom(how, r) {
    const { id, profile } = this.session;
    this.start(this.target.folder, [workbenchPath(appHome()), "--here", `--${how}`, id, "--from", profile, "--account", r.id]);
  }

  // Moves to `step` and loads its list. Esc comes back to this step's row.
  /** @param {Step} step @param {Context} [cx] */
  go(step, cx) {
    this.trail.push({ step: this.step, at: this.at, row: this.rows[this.at] });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.branchMessage = null;
    this.focus();
    loadStep(this, cx);
  }

  // A click on the row `i` the cursor can pick.
  /** @param {number} i @param {Context} cx */
  choose(i, cx) {
    const row = this.rows[i];
    if (!row) return;
    this.at = i;
    if (row.act === "back") return this.escape(cx);
    if (row.off) return cx.notify();
    if (row.act === "loss") this.send(worktreeRequest(this.pendingLoss.row, this.lists.actions, this.pendingLoss.loss, Date.now()));
    else if (row.act === "cleanup") this.runCleanup();
    else if (row.prune) this.toggle(row);
    else if (row.act) this.runAction(row, cx);
    else if (row.repo) this.pickRepo(row.repo, cx);
    else if (row.folder) this.pickFolder(row, cx);
    else if (row.checkout) this.pickCheckout(row.checkout, cx);
    else if (row.branch) this.newWorktree(row.branch, cx);
    else if (row.remote) this.newWorktree(row.remote, cx);
    else if (row.session) this.goToSession(row.session);
    else if (row.profile && this.step === "continue") this.continueIn(row.profile);
    else if (row.profile && (this.step === "fork" || this.step === "summary")) this.startFrom(this.step, row.profile);
    else if (row.profile) this.pickProfile(row.profile, cx);
    else if (row.action === "connect") this.go("providers", cx);
    else if (row.provider) this.start(workbenchRoot(appHome()), [workbenchPath(appHome()), "--connect", row.provider]);
    else if (row.action === "empty") { if (this.firstAct()) { this.dismiss(); run("space.new"); } }
    else if (row.action === "branch") this.go("branch");
    else if (row.action === "create") this.createWorktree(row.name, cx);
    else if (row.action === "cleanup") this.openCleanup(cx);
    else if (row.action === "terminal") this.start(this.target.folder);
    else if (row.action === "saved") this.start(this.target.folder, [workbenchPath(appHome()), "--here"]);
    cx.notify();
  }

  // Enter: the cursor's row, as enterAt allows it. The actions step's rows
  // say themselves when they wait for a read.
  /** @param {Context} cx @param {boolean} [held] */
  enter(cx, held = false) {
    this.syncFilter();
    const count = this.rows.length;
    const { step } = this;
    const waits = step !== "actions" && step !== "loss" && step !== "branch" && step !== "providers";
    const at = enterAt({
      at: this.at,
      count,
      loading: (waits && this.lists[step] === null && !this.failures[step] && !this.rows[0]?.folder) || (step === "profiles" && this.readingProject),
      unmatched: (this.step === "repos" && this.query.trim() !== "" && this.rows[0]?.action === "empty")
        || (step === "profiles" && Boolean(this.lists.profiles?.problem) && !this.rows[this.at]?.profile?.project),
      moved: this.moved,
      held,
      step: this.step,
    });
    if (at !== null) this.choose(at, cx);
  }

  // Esc: back to the step before, with its list and row, else closes.
  /** @param {Context} cx */
  escape(cx) {
    if (this.checkingFolder) { this.checkingFolder = null; return; }
    const back = this.trail.pop();
    if (!back) { this.dismiss(); return; }
    // Provider selection does not cancel loading the list underneath it.
    if (this.step !== "providers") this.loads++;
    this.step = back.step;
    this.moved = back.row?.action === "connect";
    this.branchMessage = null;
    this.updateChoices();
    this.at = cursorAt(this.rows, back.row, back.at);
    this.focus();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    this.syncFilter();
    const count = this.rows.length;
    if (e.key === "escape") this.escape(cx);
    else if (this.step === "branch") return;
    else if (e.keystroke === "ctrl-s" && this.rows[this.at]?.repo) {
      if (!e.is_held) this.togglePin(this.rows[this.at].repo, cx);
    }
    else if (e.keystroke === "ctrl-s" && this.step === "profiles" && this.rows[this.at]?.profile) {
      if (!e.is_held) this.toggleProject(this.rows[this.at].profile, cx);
    }
    else if (e.keystroke === ACTIONS_KEY.keystroke && this.step === "checkouts" && hasActions(this.rows[this.at])) {
      if (!e.is_held) this.openActions(this.at, cx);
    }
    else if (this.step === "cleanup" && e.keystroke === RUN_KEY.keystroke) {
      if (!e.is_held) this.runCleanup();
    }
    else if (this.step === "cleanup" && e.keystroke === "space") {
      const row = this.rows[this.at];
      if (!e.is_held && row?.prune && !row.off) this.toggle(row);
    }
    else if (e.key === "down" && count) [this.at, this.moved] = [(this.at + 1) % count, true];
    else if (e.key === "up" && count) [this.at, this.moved] = [(this.at + count - 1) % count, true];
    else if (e.key === "enter" && !this.filterInput) this.enter(cx, Boolean(e.is_held));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // The words above the cleanup's rows.
  /** @param {Theme} t */
  cleanupNote(t) {
    const loaded = Boolean(this.lists.cleanup) && this.hints.done.has("wt");
    return cleanupNote({ rows: this.rows.length > 0, loaded, failed: this.failures.cleanup }, this.actionMessage, t);
  }

  // The branch name of a new worktree, with the rule's message, else where
  // the worktree goes.
  /** @param {Theme} t */
  branchField(t) {
    const branch = this.branchInput.value().trim();
    const help = branch ? `In ${tilde(worktreeFolder(repoDir(this.repo.key), branch), home())}` : this.branchHelp;
    return branchField(this.branchInput, this.focusedInput === this.branchInput, this.branchMessage, help, t);
  }

  // The row `r`, at `i` in the list. A repo's has its pin, and a profile's the button for the project.
  /** @param {string} id @param {number} i @param {Row} r @param {Theme} t */
  row(id, i, r, t) {
    const line = listRow(id, r, { selected: i === this.at, hovered: i === this.branchList.hovered }, {
      sizes: this.sizes, agent: (tool) => this.agent(tool), checkingFolder: Boolean(this.checkingFolder), sessions: this.sessions,
      upstreams: this.lists.checkouts?.upstreams, wt: this.hints.wt, prs: this.hints.prs,
    }, t);
    if (r.profile && this.step === "profiles") return line.child(projectButton(r.profile, this.savingProject === r.profile.id, (cx) => {
      if (this.rows[i] !== r) return;
      this.at = i;
      this.moved = true;
      this.toggleProject(r.profile, cx);
    }, t));
    if (!r.repo) return line;
    return line.child(pinButton(r.repo, this.pendingPins.has(r.repo.key), (cx) => {
      if (this.rows[i] !== r) return;
      this.at = i;
      this.togglePin(r.repo, cx);
    }, t));
  }

  /** @param {Theme} t @param {number} [height] */
  list(t, height = Infinity) {
    const note = this.note(t);
    const count = this.rows.length;
    this.at = Math.max(0, Math.min(this.at, count - 1));
    if (this.step === "checkouts" && count && !this.rows[0].action) this.branchList.arrange(this.rows, height, Boolean(note));
    const { layout } = this.branchList;
    // Bring the cursor's row into view when it moves. A pinned action is in view.
    const at = !count ? -1 : layout ? layout.positions[this.at] ?? -1 : this.at + (note ? 1 : 0);
    const shown = `${this.step}:${at}:${height}:${layout?.pinned.length}`;
    if (shown !== this.shown) {
      this.shown = shown;
      if (at >= 0 && layout) this.branchList.scroll.scroll_to_item(at, "center");
      else if (at >= 0) this.scroll.scroll_to_item(at);
    }
    if (layout) return this.branchList.draw({
      rows: () => this.rows,
      label: this.title(),
      row: (id, i) => this.row(id, i, this.rows[i], t),
      choose: (i, cx) => this.choose(i, cx),
      openActions: (i, cx) => this.openActions(i, cx),
    }, note, t);
    const children = note ? [note] : [];
    for (let i = 0; i < count; i++) {
      const r = this.rows[i];
      const line = this.row(`rs-${this.step}-${i}`, i, r, t)
        .on_click((_e, cx) => { if (this.rows[i] === r) this.choose(i, cx); });
      const pools = (r.profile?.pools ?? []).map((p) => poolRow(p, this.sizes, t));
      if (r.sep) children.push(v_flex().flex_none().child(div().h(1).mx(8).my(4).bg(t.border)).child(line));
      else if (r.header) children.push(v_flex().flex_none().child(sectionHeader(`rs-${this.step}-h${i}`, r.header, t)).child(line).children(pools));
      else children.push(pools.length ? v_flex().flex_none().child(line).children(pools) : line);
    }
    return v_flex().id("rs-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
      .role("list_box").accessibility_label([this.title(), this.summaryNote()].filter(Boolean).join(". ")).children(children);
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    const { width, height } = overlaySize(this.openingSize);
    if (this.finder) return this.finder.render(t, width, height, cx);
    this.sizes = rowSizes(width, this.step === "profiles");
    // The frame has a 1 px border. Keep the filter and one option in short windows.
    const room = height - 2 - 10 - (this.filterInput ? 40 : 0);
    const minList = this.step === "checkouts" && this.lists.checkouts?.warning ? 2 * ROW_HEIGHT : ROW_HEIGHT;
    const title = room >= 26 + minList ? 26 : 0;
    const footer = room >= title + SECTION_HEIGHT + 4 + minList ? SECTION_HEIGHT + 4 : 0;
    return v_flex().id("workbench-start").track_focus(this.handle).size_full().max_w(width - 2).max_h(height - 2).min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .when(title > 0, (root) => root.child(h_flex().h(title).flex_none().px(8).gap(this.sizes.gap).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(this.title()))
        .when(listsProfiles(this.step), (el) => el
          .child(div().w(this.sizes.usage).text_right().child("5h"))
          .child(div().w(this.sizes.usage).text_right().child("week"))
          .when(this.sizes.showResets, (line) => line.child(div().w(52).text_right().child("resets")))
          .when(this.sizes.button > 0, (line) => line.child(div().w(this.sizes.button))))))
      .when(Boolean(this.filterInput), (el) => el.child(h_flex().h(36).flex_none().mx(3).mb(4).px(8).gap(9).items_center().rounded(9).border_1()
        .border_color(this.focusedInput === this.filterInput ? t.accent : t.input).bg(t.background)
        .child(icon("search").text_color(t.dim))
        .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.8).text_color(t.foreground))))
      .child(this.list(t, room - title - footer))
      .when(footer > 0, (el) => el.child(this.footer(t)));
  }

  // The keys of this step, right-aligned below the list.
  /** @param {Theme} t */
  footer(t) {
    return h_flex().h(SECTION_HEIGHT).flex_none().mt(4).px(6).gap(14).items_center().justify_end()
      .border_t_1().border_color(t.border).text_size(11).text_color(t.dim)
      .children(keyHints(this.step, this.trail.length > 0, this.rows[this.at]).map((k) => div().child(k)));
  }
}

