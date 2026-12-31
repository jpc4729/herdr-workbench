// Start's lists belong to one popup. Only display hints survive a load.
import { readdir } from "fs/promises";
import { appHome, exec } from "herdr";
import { projectAccounts } from "../../shared/sessions/accounts.js";
import { errorText } from "../../shared/errors.js";
import { profileList, standalone } from "../../shared/sessions/profiles.js";
import { managedId, workbenchPath, workbenchRoot } from "../../shared/paths.js";
import { usesProject } from "./view/steps.js";
import { repos, targetsBranch } from "./model.js";
import { forkProfiles, otherClaudeProfiles, profiles, withProject } from "./profiles.js";
import { actionFacts, branchesOf, cleanupFacts, failure, HINT_READS, primaryCheckout, readPrs, worktrees } from "./worktree/git.js";

/** @import { Context } from "gpui-kit" */
/** @import { Lists, Target } from "./model.js" */
/** @import { Hints } from "./worktree/branches.js" */
/** @typedef {import("./main.js").default} RepoStart */
/** @typedef {keyof typeof HINT_READS} Source */

// One bounded cache per source, keyed by the primary checkout. A pending
// read can outlive its popup. It updates only its own entry, even after a
// timeout or eviction has let another read take its place.
const MAX_REPOS = 32;
const PENDING_MS = 60_000; // allows two remote URL checks and gh, each with a 15 s timeout

/** @template T @param {(primary: string) => Promise<T>} read @param {number} freshMs */
function cached(read, freshMs) {
  /** @type {Map<string, {result: Promise<T>, started: number, expires: number}>} */
  const cache = new Map();
  /** @param {string} primary @param {Context} cx */
  return (primary, cx) => {
    const now = Date.now();
    const kept = cache.get(primary);
    if (kept && now >= kept.started && now < kept.expires) return kept.result;
    // A popup can close before its host call settles. The deadline belongs
    // to the shared read so that other popups waiting on it always finish.
    const pending = new Promise(/** @param {(facts: T | null) => void} resolve */ (resolve) => {
      const timer = cx.timer.after(PENDING_MS, () => resolve(null), { owner: null });
      read(primary).then(resolve, () => resolve(null)).finally(() => timer.cancel());
    });
    const entry = { started: now, expires: now + PENDING_MS, result: pending.then((facts) => {
      const finished = Date.now();
      entry.expires = facts && finished < entry.expires ? finished + freshMs : 0;
      return facts;
    }) };
    cache.delete(primary);
    cache.set(primary, entry);
    if (cache.size > MAX_REPOS) cache.delete(cache.keys().next().value);
    return entry.result;
  };
}

/** @type {{[K in Source]: (primary: string, cx: Context) => Promise<Hints[K] | null>}} */
const hintReads = { wt: cached(HINT_READS.wt, 5_000), prs: cached(HINT_READS.prs, 60_000), prune: cached(HINT_READS.prune, 5_000) };

/** @returns {Hints & {loads: Partial<Record<Source, number>>}} */
export const newHints = () => ({ done: new Set(), loads: {} });

// A branch list can still receive PRs while its Actions step checks the
// branch's own remote. A newer request for the same source supersedes it.
/** @template {Source} K @param {RepoStart} view @param {Context} cx @param {ReturnType<typeof worktrees>} trees @param {K} source */
function readHint(view, cx, trees, source) {
  const { hints, loads: id } = view;
  hints.loads[source] = id;
  const current = () => !view.closed && hints === view.hints && hints.loads[source] === id;
  hints.done.delete(source);
  // Esc can return to the selected Clean up row while its preview loads.
  // Only Actions needs to clear the old merge state before a new check.
  if (view.step === "actions") hints[source] = null;
  cx.spawn(async (cx) => {
    // A failed worktree list reports its own error in load().
    const listed = await trees.catch(/** @returns {null} */ () => null);
    if (!current()) return;
    const facts = listed ? await hintReads[source](listed.primary, cx) : null;
    if (!current()) return;
    /** @type {Pick<Hints, Source>} */
    const maps = hints;
    maps[source] = facts;
    hints.done.add(source);
    view.refreshRows();
    cx.notify();
  });
}

/** @param {import("herdr").ExecResult} r */
function listing(r) {
  if (r.code !== 0) throw new Error(failure(r, "workbench"));
  return r.stdout;
}

// The accounts of the project of `folder`. A failure is a problem too: Workbench cannot tell.
/** @param {string} folder @param {boolean} [accountsOnly] @param {string} [source] the Claude account to copy from in Continue */
export async function projectOf(folder, accountsOnly, source) {
  try {
    if (accountsOnly ?? await standalone()) {
      // A broken link is still a preference that we cannot read.
      const mapped = (await readdir(workbenchRoot(appHome()))).some(name => name.toLowerCase() === "project-accounts.json");
      return { ready: [], problem: mapped ? "Choose the account for this project. The launcher is unavailable." : null };
    }
    const project = projectAccounts(await exec(workbenchPath(appHome()), ["--list", "project-accounts"], { cwd: folder }));
    if (source) project.ready = project.ready.filter(id => id !== source && managedId("claude", id));
    return project;
  } catch (e) {
    return projectAccounts({ code: 1, stdout: "", stderr: `cannot read the account of this project: ${errorText(e)}` });
  }
}

/** @param {Target} target @param {RepoStart} view */
async function profilesOf(target, view) {
  // Read both lists from the same installation, even if the launcher changes meanwhile.
  const needsLauncher = targetsBranch(target) || view.step !== "profiles", accountsOnly = await standalone();
  if (needsLauncher && accountsOnly) throw Error("This action needs the Workbench launcher.");
  let folder = target.folder;
  if (targetsBranch(target)) {
    target.primary = await primaryCheckout(view.repo.path, view.lists.checkouts?.local);
    folder = target.primary;
  }
  const source = view.step === "continue" ? view.session.profile : undefined;
  const [result, project] = await Promise.all([profileList(folder, accountsOnly), projectOf(folder, accountsOnly, source)]);
  const all = profiles(listing(result));
  const list = source ? otherClaudeProfiles(all, source) : all;
  return list.rows.length ? withProject(list, project) : list;
}

/** @param {RepoStart} view @param {Context} cx */
export function loadStep(view, cx) {
  const { step, repo, open, target, session } = view;
  if (step === "branch" || step === "loss" || step === "providers") return view.updateChoices();
  if (step === "repos") return load(view, cx, step, () => exec(workbenchPath(appHome()), ["--list", "repos"]).then(listing).then(repos));
  if (usesProject(step)) return load(view, cx, step, () => profilesOf(target, view));
  if (step === "fork" || step === "summary") return load(view, cx, step, () => profilesOf(target, view).then((list) => forkProfiles(list, session.profile)));

  if (step === "checkouts") view.hints = newHints();
  load(view, cx, step, (cx) => {
    const trees = worktrees(repo.path, open);
    readHint(view, cx, trees, "wt");
    if (step === "actions") return actionFacts(repo.path, view.subject, trees);
    readHint(view, cx, trees, "prs");
    if (step === "cleanup") return cleanupFacts(repo.path, trees);
    readHint(view, cx, trees, "prune");
    return branchesOf(repo, open, trees);
  });
}

// A typed folder can reach profiles before discovery finishes. Keep the
// repo result for Esc without changing the current step or its cursor.
/** @template {keyof Lists} K @param {RepoStart} view @param {Context} cx @param {K} step @param {(cx: Context) => Promise<Lists[K]>} fetch */
function load(view, cx, step, fetch) {
  const id = ++view.loads;
  const current = () => !view.closed && (step === "repos" || id === view.loads);
  view.lists[step] = null;
  view.failures[step] = null;
  view.updateChoices();
  cx.spawn(async (cx) => {
    if (!current()) return;
    let list = null, failed = null;
    try { list = await fetch(cx); } catch (e) { failed = errorText(e); }
    if (!current()) return;
    view.lists[step] = list;
    if (step === "repos") view.repoOrder = view.lists.repos;
    view.failures[step] = failed;
    if (step !== view.step || view.rows[0]?.folder) return;
    view.listLoaded();
    cx.notify();
    // A branch may track a fork. Never reuse the repo-wide PR hints here.
    const facts = view.lists.actions;
    if (step !== "actions" || !facts?.branch) return;
    const prs = await readPrs(facts.primary, facts.repo, facts.branch);
    if (view.closed || facts !== view.lists.actions) return;
    facts.prs = prs;
    if (view.step !== "actions") return;
    view.refreshActions();
    cx.notify();
  });
}

