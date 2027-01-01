// The rows of each step and the rules of the cursor. The popup goes from repos to the checkouts of one repo to
// the accounts, or takes a folder path straight to them, or opens at the other
// Claude accounts to continue a saved session in. Git and the Accounts mod give the lists.
import { TOOLS } from "../../../shared/tools.js";
import { actionRows, cleanupRows } from "./actions.js";
import { forkGroups } from "./profiles.js";

/** @import { Branches, BranchRow, WorktreeChoice } from "./branches.js" */
/** @import { Agent, Session, ActionFacts, CleanupFacts, ActionInput, CleanupInput, ActionRow, PendingLoss } from "./actions.js" */
/** @import { ForkProfiles, Profiles } from "./profiles.js" */
/** @import { Choices, Startable } from "../../../shared/sessions/accounts.js" */
/**
 * @typedef {{
 *   step?: Step, repo?: string, path?: string, folder?: string, label?: string, worktree?: string, branch?: string,
 *   open?: string[], sessions?: Session[], busy?: Agent[], engine?: string, profiles?: Choices, space?: string,
 *   session?: {title: string, profile: string, id?: string, from?: {id: string, profile: string, folder: string}[]}
 * }} StartProps
 */
/** @typedef {import("../../../shared/projects/model.js").Repo} Repo */
/** @typedef {Omit<CleanupFacts, "changed"> & {local: Branches["local"]}} CleanupPreview */
/** @typedef {{repos: Repo[], checkouts: Branches, profiles: Profiles, continue: Profiles, fork: ForkProfiles, summary: ForkProfiles, combine: Profiles, actions: ActionFacts, cleanup: CleanupPreview}} Lists */
/** @typedef {keyof Lists | "branch" | "loss" | "providers"} Step */
/** @typedef {WorktreeChoice & {primary: string, folder?: never}} BranchTarget */
/** @typedef {{folder: string, label: string, sessions: Session[]} | BranchTarget} Target */
/**
 * @typedef {BranchRow & ActionRow & {
 *   repo?: Repo, folder?: string, profile?: Startable, how?: string, provider?: string, name?: string, count?: number,
 *   action?: "retry" | "connect" | "empty" | "branch" | "create" | "cleanup" | "terminal" | "resume"
 * }} Row
 */
/** @typedef {{header?: string, at?: number, warning?: boolean}} ListLine */
/**
 * @typedef {["repos", Repo[], string?] | ["checkouts", Branches, string?, Target?, number?] |
 *   ["actions", ActionInput] | ["cleanup", CleanupInput] | ["loss", PendingLoss["text"]] |
 *   ["profiles" | "continue" | "combine", Profiles, string, Target] | ["fork" | "summary", ForkProfiles] | ["branch" | "providers"]} ChoiceArgs
 */

// Whether the branch list's row `r` has worktree actions: a linked worktree
// or a local branch with none. The primary checkout and remote branches have none.
/** @param {Row} r */
export const hasActions = (r) => Boolean((r?.checkout && !r.checkout.primary) || r?.branch);

/** @param {Target} target @returns {target is BranchTarget} */
export const targetsBranch = (target) => "branch" in target && Boolean(target.branch);

// The index of the line at height `y` of a list whose lines have `sizes`, or -1.
/** @param {number[]} sizes @param {number} y */
export function lineAt(sizes, y) {
  if (y < 0) return -1;
  let top = 0;
  for (let i = 0; i < sizes.length; i++) {
    top += sizes[i];
    if (y < top) return i;
  }
  return -1;
}

// The pins come first in their own order. The rest keep the order of the folders.
/** @param {Repo[]} rows @param {string[]} pins */
export function withPins(rows, pins) {
  const order = new Map(pins.map((key, i) => [key, i]));
  return rows.map((r) => ({ ...r, pinned: order.has(r.key) }))
    .sort((a, b) => (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size));
}

/** @param {string} path @param {string} homeDir */
export function expandHome(path, homeDir) {
  if (path === "~" || path === "~/" || path === "~/.") return homeDir;
  return path.startsWith("~/") ? homeDir + path.slice(1) : path;
}

// True when the letters of `term` appear in `text` in order, as in fzf.
/** @param {string} term @param {string} text */
function subsequence(term, text) {
  let at = 0;
  for (const c of term) {
    at = text.indexOf(c, at);
    if (at < 0) return false;
    at += c.length;
  }
  return true;
}

// Match each term against the repo label or key, or the branch (including
// the remote) or detached folder. Keep the original order.
/** @template {{label?: string, key?: string, base?: string, branch?: string, folder?: string}} T @param {T[]} rows @param {string} query */
export function filter(rows, query) {
  const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter((r) => {
    const label = (r.label ?? "").toLowerCase();
    const key = (r.key ?? r.base ?? r.branch ?? r.folder ?? "").toLowerCase();
    return terms.every((term) => subsequence(term, label) || subsequence(term, key));
  });
}

// True when `name` is exactly a branch of the list, local or remote.
/** @param {Branches} list @param {string} name */
const namesBranch = ({ local, branches = [], remote }, name) =>
  local.some((c) => c.branch === name) || branches.some((b) => b.branch === name)
  || remote.some((r) => r.branch === name || r.base === name);

// Only rows the cursor can pick, in display order. Loading messages, section
// headers and extra usage pools never take a cursor position. The branch
// list's actions come last, pinned below it when space permits: New worktree, Create for typed
// text that names no branch exactly, and with no typed text Clean up for a
// `merged` count (see cleanupCount) above 0. The actions step takes
// actionRows' input as `list`, the cleanup step cleanupRows', and the loss
// step lossText's words.
/** @param {ChoiceArgs} args @returns {Row[]} */
export function choices(...args) {
  const [step, list, query, target, merged] = args;
  if (step === "providers") return TOOLS.map(({ tool, name }) => ({ provider: tool, label: name }));
  if (step === "repos") {
    if (query === "~" || query?.startsWith("~/") || query?.startsWith("/")) return [{ folder: query }];
    /** @type {Row[]} */
    const rows = filter(list ?? [], query).map((repo) => ({ repo }));
    if (!query?.trim()) rows.push({ action: "connect" });
    rows.push({ action: "empty" });
    return rows;
  }
  if (step === "checkouts" && list) {
    /** @type {Row[]} */
    const rows = [
      ...filter(list.local, query).map((checkout) => ({ checkout })),
      ...filter(list.branches ?? [], query).map((branch) => ({ branch })),
      ...filter(list.remote, query).map((remote) => ({ remote })),
      { action: "branch" },
    ];
    const name = query?.trim();
    if (name && !namesBranch(list, name)) rows.push({ action: "create", name });
    if (!name && merged > 0) rows.push({ action: "cleanup", count: merged });
    return rows;
  }
  if (step === "actions") return actionRows(list);
  if (step === "cleanup") return cleanupRows(list);
  if (step === "loss") return [{ act: "back", label: "Back, keep everything" }, { act: "loss", label: list.label }];
  if (step === "fork" || step === "summary") {
    const groups = step === "fork" && list ? forkGroups(list) : [];
    return [...(list?.rows ?? []).map((profile, i) => ({ profile, ...groups[i] })), { action: "connect" }];
  }
  if (step === "profiles" || step === "continue" || step === "combine") {
    /** @type {Row[]} */
    const rows = (list?.rows ?? []).map((profile) => ({ profile }));
    rows.push({ action: "connect" });
    if (step === "profiles" && !targetsBranch(target)) {
      rows.push(...(target.sessions ?? []).map((session) => ({ session })), { action: "terminal" }, { action: "resume" });
    }
    return rows;
  }
  return [];
}

// The cursor's first row of `rows`: none, -1, when the filter left only New empty
// space, so that Enter does not open one by surprise; Create when it is all the
// filter left; among worktree actions, the safest removal that can run, which
// keeps the branch unless it is merged; else the first.
/** @param {Row[]} rows */
export function startAt(rows) {
  if (rows[0]?.action === "empty") return -1;
  const create = rows.findIndex((r) => r.action === "create");
  if (create >= 0 && rows.every((r) => r.action)) return create;
  /** @param {Row} r */
  const runs = (r) => r.act === "remove" && !r.off;
  const merged = rows.findIndex((r) => runs(r) && r.deleteBranch && !r.unmerged);
  return Math.max(0, merged >= 0 ? merged : rows.findIndex((r) => runs(r) && !r.deleteBranch));
}

// A row's identity in a list, by its kind.
/** @param {Row} r */
export function rowKey(r) {
  if (r.checkout) return `w:${r.checkout.path}`;
  if (r.branch) return `b:${r.branch.branch}`;
  if (r.remote) return `r:${r.remote.base}`;
  if (r.session) return `s:${r.session.pane ?? r.session.space}`;
  if (r.profile) return `u:${r.profile.id}`;
  if (r.prune) return `p:${r.prune.branch}`;
  return r.act ? `x:${r.act}:${r.deleteBranch ?? ""}` : `a:${r.action}`;
}

/** In px: the heading of a section. */
export const SECTION_HEIGHT = 24;
const SECTIONS = { checkout: "Worktrees", branch: "Local branches", remote: "Remote branches" };

// The lines of the branch list: a header before each section that has rows,
// and each row as { at }, its index in `rows`. Actions are not in the list.
/** @param {Row[]} rows */
export function listLines(rows) {
  /** @type {ListLine[]} */
  const out = [];
  /** @type {keyof typeof SECTIONS | null} */
  let section = null;
  rows.forEach((row, at) => {
    const kind = row.checkout ? "checkout" : row.branch ? "branch" : row.remote ? "remote" : null;
    if (!kind) return;
    if (kind !== section) out.push({ header: SECTIONS[kind] });
    section = kind;
    out.push({ at });
  });
  return out;
}

// A load can insert accounts above Connect account or reorder pinned repos.
/** @param {Row[]} rows @param {Row} previous @param {number} fallback */
export function cursorAt(rows, previous, fallback) {
  if (previous?.action) return Math.max(0, rows.findIndex((r) => r.action === previous.action));
  if (previous?.repo) return Math.max(0, rows.findIndex((r) => r.repo?.key === previous.repo.key));
  return Math.min(fallback, rows.length - 1);
}

// The next row of `count` for the key "down" or "up", around the ends, also from no row, -1.
/** @param {number} at @param {number} count @param {"down" | "up"} key */
export const moved = (at, count, key) => key === "down" ? (at + 1) % count : at > 0 ? at - 1 : count - 1;

/** The steps in which Enter runs, confirms or checks an action, or that a menu opens and that can use quota. @type {Step[]} */
const CAREFUL = ["providers", "actions", "loss", "cleanup", "combine", "fork", "summary"];

// Whether Enter picks the row `at` of `count`. Not while the step's list is `loading`, so that Enter never takes a
// row that is there before the list (New empty space, New terminal) for one still to come, and not a `held` Enter in a
// careful step.
/** @param {{at: number, count: number, loading?: boolean, held?: boolean, step?: Step}} input */
export const enters = ({ at, count, loading = false, held = false, step = null }) =>
  !loading && at >= 0 && at < count && !(held && CAREFUL.includes(step));
