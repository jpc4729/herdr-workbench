// The lists of one popup and why one could not load. Only the hints of the branches survive a load.
import { errorText } from "../../../shared/errors.js";
import { readRepos } from "../../../shared/projects/repos.js";
import { listChoices } from "../../../shared/sessions/profiles.js";
import { sentence } from "../../../shared/words.js";
import { actionFacts, branchesOf, cleanupFacts, primaryCheckout, readPrs, worktrees } from "../data/git.js";
import { readHints } from "../data/hints.js";
import { targetsBranch, withPins } from "../model/rows.js";
import { forkProfiles, otherClaudeProfiles, profiles, withProject } from "../model/profiles.js";
import { usesProject } from "../model/steps.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hints } from "../model/branches.js" */
/** @import { Lists, Repo } from "../model/rows.js" */
/** @import { Profiles } from "../model/profiles.js" */
/** @import { ProjectAccounts } from "../../../shared/sessions/accounts.js" */
/** @import { Steps } from "./steps.js" */
/** @typedef {keyof typeof readHints} Source */

/** @returns {Hints & {loads: Partial<Record<Source, number>>}} */
const newHints = () => ({ done: new Set(), loads: {} });

export class Reads {
  /** @type {Partial<Record<keyof Lists, string>>} */
  failures = {};
  hints = newHints();
  /** Workbench's own order, for a repo that loses its pin. @type {Repo[]} */
  repoOrder = null;
  readingProject = false;
  loads = 0;

  /** @param {Steps} steps @param {Profiles | null} profiles the snapshot that the sidebar had */
  constructor(steps, profiles) {
    this.steps = steps;
    /** @type {Lists} */
    this.lists = { repos: null, checkouts: null, profiles, continue: null, fork: null, summary: null, combine: null, actions: null, cleanup: null };
  }

  /** Loads the list of the step. @param {Context} cx */
  load(cx) {
    const { step, repo, subject, asked: { open, session } } = this.steps;
    if (step === "branch" || step === "loss" || step === "providers") return this.steps.updateChoices();
    if (step === "repos") return this.loadList(cx, step, readRepos);
    if (usesProject(step)) return this.loadList(cx, step, () => this.accounts());
    if (step === "fork" || step === "summary") return this.loadList(cx, step, () => this.accounts().then((list) => forkProfiles(list, session.profile)));

    if (step === "checkouts") this.hints = newHints();
    this.loadList(cx, step, (cx) => {
      const trees = worktrees(repo.path, open);
      this.readHint(cx, trees, "wt");
      if (step === "actions") return actionFacts(repo.path, subject, trees);
      this.readHint(cx, trees, "prs");
      if (step === "cleanup") return cleanupFacts(repo.path, trees);
      this.readHint(cx, trees, "prune");
      return branchesOf(repo, open, trees);
    });
  }

  // A typed folder can reach profiles before discovery finishes. Keep the
  // repo result for Esc without changing the current step or its cursor.
  /** @template {keyof Lists} K @param {Context} cx @param {K} step @param {(cx: Context) => Promise<Lists[K]>} read */
  loadList(cx, step, read) {
    const { steps } = this, id = ++this.loads;
    const current = () => step === "repos" || id === this.loads;
    this.lists[step] = null;
    this.failures[step] = null;
    steps.updateChoices();
    cx.spawn(async (cx) => {
      if (!current()) return;
      let list = null, failed = null;
      try { list = await read(cx); } catch (e) { failed = errorText(e); }
      if (!current()) return;
      this.lists[step] = list;
      if (step === "repos") this.repoOrder = this.lists.repos;
      this.failures[step] = failed;
      if (step !== steps.step || steps.rows[0]?.folder) return;
      steps.listLoaded();
      cx.notify();
      // A branch may track a fork. Never reuse the repo-wide PR hints here.
      const facts = this.lists.actions;
      if (step !== "actions" || !facts?.branch) return;
      const prs = await readPrs(facts.primary, facts.repo, facts.branch);
      if (facts !== this.lists.actions) return;
      facts.prs = prs;
      if (steps.step !== "actions") return;
      steps.refreshActions();
      cx.notify();
    });
  }

  /** The steps that the user leaves no longer wait for their lists. */
  drop() {
    this.loads++;
  }

  // A branch list can still receive PRs while its Actions step checks the
  // branch's own remote. A newer request for the same source supersedes it.
  /** @template {Source} K @param {Context} cx @param {ReturnType<typeof worktrees>} trees @param {K} source */
  readHint(cx, trees, source) {
    const { hints, loads: id, steps } = this;
    hints.loads[source] = id;
    const current = () => hints === this.hints && hints.loads[source] === id;
    hints.done.delete(source);
    // Esc can return to the selected Clean up row while its preview loads.
    // Only Actions needs to clear the old merge state before a new check.
    if (steps.step === "actions") hints[source] = null;
    cx.spawn(async (cx) => {
      // A failed worktree list reports its own error in loadList().
      const listed = await trees.catch(/** @returns {null} */ () => null);
      if (!current()) return;
      const facts = listed ? await readHints[source](listed.primary, cx) : null;
      if (!current()) return;
      /** @type {Pick<Hints, Source>} */
      const maps = hints;
      maps[source] = facts;
      hints.done.add(source);
      steps.refreshRows();
      cx.notify();
    });
  }

  async accounts() {
    const { steps } = this, { target, step, repo, asked: { session } } = steps, branch = targetsBranch(target);
    if (branch) steps.setPrimary(target, await primaryCheckout(repo.path, this.lists.checkouts?.local));
    const list = profiles(await listChoices(branch ? target.primary : target.folder));
    return step === "continue" ? otherClaudeProfiles(list, session.profile) : list;
  }

  // The list from the sidebar is for no folder, so it does not know the project. Enter waits for this read.
  // The cursor goes to the account of the project, unless the user moved it.
  /** @param {Context} cx */
  readProject(cx) {
    this.readingProject = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const { steps } = this, { target } = steps;
      const list = await this.accounts().catch((error) => ({ ...this.lists.profiles, problem: sentence(errorText(error)) }));
      this.readingProject = false;
      if (target !== steps.target || !this.lists.profiles) return;
      this.lists.profiles = list;
      if (steps.step === "profiles") steps.accountsRead(cx);
    });
  }

  /** @param {"profiles" | "continue" | "combine"} step @param {ProjectAccounts} project @param {string} [problem] for one that says none itself */
  setProject(step, project, problem) {
    const list = this.lists[step] = withProject(this.lists[step], project);
    list.problem ??= problem;
  }

  /** @param {string[]} pins all of them, after a change */
  setPins(pins) {
    this.lists.repos = withPins(this.repoOrder, pins);
  }
}
