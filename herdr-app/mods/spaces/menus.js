// Row layout, the items of each menu, and the tooltip and label of a checkout.
import { spacesIcon } from "../../shared/paths.js";
import { railed } from "../../shared/layout.js";
import { GIT_LABEL } from "./git-actions.js";

/** @import { Actions, Action } from "./git-actions.js" */
/** @import { Git } from "./git-commands.js" */
/** @import { Place } from "./model.js" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */
/** @typedef {[key: string, label: string, icon: string]} MenuOption */
/** @typedef {[...MenuOption, Action]} MenuItem */
/** @typedef {MenuItem | string | null} MenuLine */
/** @typedef {"repo" | "pinned" | "checkout" | "folder" | "remote" | "space" | "session" | "kid" | "saved"} RowKind */

// The count chip's parts, outgoing then incoming, such as ["↑1", "↓3"]; none
// for no upstream, a deleted one, a detached HEAD or a folder that is not a repo.
/** @param {Git} git */
export function countParts(git) {
  if (!git?.upstream || git.gone) return [];
  return [...(git.ahead ? [`↑${git.ahead}`] : []), ...(git.behind ? [`↓${git.behind}`] : [])];
}

// Below INLINE_FROM a hovered row shows only its "+", so that its label keeps
// the width: its "…" and a right-click reach the other inline action.
const INLINE_FROM = 300;

// The sidebar's look at `width` px: `rail`, numbered spaces, and `inline`,
// whether a hovered row shows all of its inline actions.
/** @param {number} width */
export const sidebarLayout = (width) => ({ rail: railed(width), inline: width >= INLINE_FROM });

// A row's lanes, left to right: indent, disclosure, icon, label,
// secondary, Git, inline actions, summary, dot and "…". The inline actions of each row
// kind, at most 2, with "+" last. A place without a folder ("space") has nothing to start.
/** @type {Record<RowKind, string[]>} */
const INLINE = {
  repo: ["worktree", "new"], pinned: ["worktree", "new"], checkout: ["terminal", "new"], folder: ["terminal", "new"],
  remote: ["new"], space: [], session: [], kid: [], saved: [],
};
// These always show "…"; a session, sub-agent or saved session shows it on hover.
const CONTAINERS = new Set(["repo", "pinned", "checkout", "folder", "remote"]);
// The status lane's parts in order: the ▲ alert, the ↑n ↓m counts, the
// edits pencil and a session's sub-agent chip.
const STATUS = ["alert", "counts", "changes", "herd"];

// What a row of `kind` shows: `status`, the parts of its status lane among
// `parts` (the ones it has), in order; `actions`, its inline actions; and
// `more`, whether it shows "…". At rest a row shows its status. On hover, and
// while the row has the keyboard (`focused`), its inline actions replace the
// Git counts and pencil: all of them in an `inline` sidebar, else only "+".
// "…" also shows then, and while its menu is open, as the menu draws from it.
/** @param {RowKind} kind @param {{inline?: boolean, hovered?: boolean, focused?: boolean, menuOpen?: boolean, parts?: string[]}} options */
export function rowLanes(kind, { inline = false, hovered = false, focused = false, menuOpen = false, parts = [] }) {
  const actions = hovered || focused ? INLINE[kind].slice(inline ? 0 : -1) : [];
  const has = new Set(parts);
  return {
    status: STATUS.filter((part) => has.has(part) && (!actions.length || (part !== "counts" && part !== "changes"))),
    actions,
    more: CONTAINERS.has(kind) || ((hovered || focused || menuOpen) && kind !== "space"),
  };
}

// The kind of the place row `x` with `git`, its gitState (null for no repo,
// undefined before the read).
/** @param {Place} x @param {Git} git */
export function placeKind(x, git) {
  if (!x.path) return "space";
  if (x.machine) return "remote";
  return git ? "checkout" : "folder";
}

// The checkout whose Stash and Pop facts the menu of the place row `x` with
// `git` (as placeKind takes it) loads: a checkout not read yet loads them
// too, for when its read lands; a folder outside git loads none.
/** @param {Place} x @param {Git} git */
export const factsPath = (x, git) => (git === null ? null : x.path);

// Compact row menus have no Git caption or status hints.
export const MENU_WIDTH = 260;

/** @param {string} name */
export const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;
export const HISTORY_ICON = spacesIcon("history");

// The menus of the rows, by kind: [id, label, icon] each, null for a
// separator. The sidebar adds each item's action.
/** @param {{pinned: boolean}} options @returns {MenuOption[]} */
export const repoMenu = ({ pinned }) => [
  ["new", "New session in a checkout…", chromeIcon("plus")],
  ["worktree", "New worktree…", spacesIcon("git-branch-plus")],
  ["cleanup", "Clean up merged…", spacesIcon("trash-2")],
  null,
  ["fetch", "Fetch all remotes", spacesIcon("refresh-cw")],
  null,
  ["copy-path", "Copy repo path", spacesIcon("copy")],
  null,
  ["pin", pinned ? "Unpin repo" : "Pin repo", chromeIcon(pinned ? "pin-off" : "pin")],
  null,
  ["settings", "Open git settings…", chromeIcon("settings")],
];

/** @param {{machine: string}} options @returns {MenuOption[]} */
export const remoteMenu = ({ machine }) => [
  ["new", "New or saved session…", chromeIcon("plus")],
  ["terminal", `New terminal on ${machine}`, chromeIcon("terminal")],
  null,
  ["copy-path", "Copy path", spacesIcon("copy")],
];

/** @param {string} key @param {string} label @param {string} icon @returns {MenuOption} */
const option = (key, label, icon) => [key, label, icon];

/** @typedef {{action: string, label: string, icon: string}[]} Choices */
// A group for the `choices` of a session (see sessionChoices in shared/fork.js), if it has any.
/** @param {Choices} choices @returns {MenuOption[]} */
const fromSession = (choices) => (choices.length ? [null, ...choices.map(({ action, label, icon }) => option(action, label, icon))] : []);

// `kids`, how many sub-agents the session has; `herdOpen`, whether they show.
// A row shows the name of its space only if that is `remote` or has no `terminal`.
/** @param {{kids: number, herdOpen: boolean, choices: Choices, terminal?: boolean, remote?: boolean}} options @returns {MenuOption[]} */
export const sessionMenu = ({ kids, herdOpen, choices, terminal = true, remote = false }) => [
  ["show", "Show", chromeIcon("square")],
  ...(terminal ? [option("rename", "Rename…", chromeIcon("square-pen"))] : []),
  ...(remote || !terminal ? [option("rename-space", "Rename space…", chromeIcon("square-pen"))] : []),
  ...(kids ? [option("herd", herdOpen ? "Hide sub-agents" : "Show sub-agents", chromeIcon("layers"))] : []),
  ...fromSession(choices),
  null,
  ["close", "Close space…", chromeIcon("x")],
];

// A `kept` sub-agent has a pane, which "Send back" removes, as in the shipped menu
// mod. Without a pane, a peek is the only way to see it.
/** @param {{kept: boolean, choices: Choices}} options @returns {MenuOption[]} */
export const kidMenu = ({ kept, choices }) => [
  ...(kept ? [option("show", "Show", chromeIcon("square"))] : []),
  ["peek", "Peek", spacesIcon("eye")],
  ...(kept ? [null, option("park", "Send back to parent", spacesIcon("undo-2"))] : []),
  ...fromSession(choices),
];

// Only Claude sessions continue in another profile.
/** @param {{claude: boolean, choices: Choices}} options @returns {MenuOption[]} */
export const savedMenu = ({ claude, choices }) => [
  ["resume", "Resume in a new space", HISTORY_ICON],
  ...(claude ? [option("continue", "Continue in another profile…", spacesIcon("users"))] : []),
  ...fromSession(choices),
];

// A session that a search found. A click reads it, too.
/** @param {{choices: Choices}} options @returns {MenuOption[]} */
export const hitMenu = ({ choices }) => [["read", "Read session", spacesIcon("eye")], ...fromSession(choices)];

// Whether the checkout with `git` (gitState with `gitDir` and `common`) is a
// linked worktree: the primary one's git folder is its repo's.
/** @param {Git} git */
const linkedWorktree = (git) => Boolean(git?.gitDir && git.common && git.gitDir !== git.common);

// A checkout's or folder's menu: what starts there, then with `git` (its
// gitState with `conflict`) the git items, then the clipboard, then the git
// output and settings, and on a linked worktree Remove worktree… last. A
// folder outside git has only the start and clipboard groups.
/** @param {Git} git @param {{number: number}} [pr] @returns {MenuOption[]} */
export function checkoutMenu(git, pr) {
  /** @type {MenuOption[]} */
  const start = [
    ["new", "New session…", chromeIcon("plus")],
    ["terminal", "New terminal here", chromeIcon("terminal")],
    ["saved", "Saved sessions", HISTORY_ICON],
  ];
  /** @type {MenuOption[]} */
  const clipboard = [
    ["copy-path", "Copy path", spacesIcon("copy")],
    ["copy-name", "Copy name", spacesIcon("copy")],
  ];
  if (!git) return [...start, null, ...clipboard];
  return [
    ...start,
    null,
    ["finish", "Commit changes…", spacesIcon("git-commit")],
    ["code", "Open in VS Code", chromeIcon("folder")],
    ...(pr ? [option("pr", "View PR on GitHub", chromeIcon("git-compare"))] : []),
    ["fetch", GIT_LABEL.fetch, spacesIcon("refresh-cw")],
    ["pull", GIT_LABEL.pull, spacesIcon("circle-arrow-down")],
    ["push", GIT_LABEL.push, spacesIcon("circle-arrow-up")],
    ["sync", GIT_LABEL.sync, spacesIcon("arrow-down-up")],
    null,
    ["stash", GIT_LABEL.stash, chromeIcon("archive")],
    ["pop", GIT_LABEL.pop, spacesIcon("archive-restore")],
    ...(git.conflict ? [option("abort", `Abort ${git.conflict.op}…`, spacesIcon("undo-2"))] : []),
    null,
    ...clipboard,
    null,
    ["output", "Show git output", chromeIcon("file-text")],
    ["settings", "Open git settings…", chromeIcon("settings")],
    ...(linkedWorktree(git) ? [null, option("remove", "Remove worktree…", spacesIcon("trash-2"))] : []),
  ];
}

// A menu item's action when it is always on.
const ALWAYS = { enabled: true, busy: false, tip: "", hint: "" };
/** @param {MenuOption[]} items @returns {MenuItem[]} */
export const withActions = (items) => items.map(/** @returns {MenuItem} */ (item) => item && [...item, ALWAYS]);

// checkoutMenu's items with their actions: a git item takes `acts`, its
// gitActions, so one that is off keeps its reason; Saved sessions shows ✓
// while `savedShown`; the others are always on.
/** @param {Git} git @param {Actions} acts @param {boolean} savedShown @param {{number: number}} [pr] @returns {MenuItem[]} */
export function checkoutItems(git, acts, savedShown, pr) {
  /** @type {Actions} */
  const actions = {
    ...acts,
    saved: { ...ALWAYS, hint: savedShown ? "✓" : "", checked: savedShown },
    pr: pr && { ...ALWAYS, hint: `#${pr.number}` },
  };
  return checkoutMenu(git, pr).map(/** @returns {MenuItem} */ (item) => item && [...item, actions[item[0]] ?? ALWAYS]);
}

// An open menu's rows from its `items` ([id, label, icon, action] each, null
// for a separator, a string for a group's header): null for a separator, {
// header } for a header, else { key, label, icon, action, said, stop }. ↑
// and ↓ move through every item, also one that is off, at its `stop`;
// `said`, what a screen reader announces, adds ", on" to a checked item and
// the reason, the action's `hint`, to one that is off, which also shows that
// reason at its right.
/** @param {MenuLine[]} items */
export function menuRows(items) {
  let stop = 0;
  return items.map((item) => {
    if (!item) return null;
    if (typeof item === "string") return { header: item };
    const [key, label, icon, action] = item;
    const said = action.checked ? `${label}, on` : !action.enabled || key === "pr" ? `${label}, ${action.hint}` : label;
    return { key, label, icon, action, said, stop: stop++ };
  });
}

// Show the warning beside the counts and the pencil for tracked changes.
/** @param {Git} git @param {boolean} alert */
export const checkoutParts = (git, alert) =>
  [...(alert ? ["alert"] : []), ...(countParts(git).length ? ["counts"] : []), ...(git.dirty ? ["changes"] : [])];

// The tooltip of the place row `x`: its folder, else its label. A `local`
// one, on this computer, also names its branch when that differs from its
// label and says that a held press copies its path.
/** @param {Place} x @param {boolean} local @param {{number: number}} [pr] */
export function placeTip(x, local, pr) {
  const where = x.path ?? x.label;
  if (!local) return x.machine ? [`${x.machine} · ${x.label}`, x.path].filter(Boolean).join("\n") : where;
  return [...(x.branch && x.branch !== x.label ? [x.branch] : []), where, ...(pr ? [`PR #${pr.number}`] : []), "Hold to copy path"].join("\n");
}

// What a screen reader announces for a local checkout or folder row: its
// label, its branch when that differs and its git summary, such as "main, 1
// to push, 3 to pull, uncommitted changes". Enter folds it, as a click does.
/** @param {string} label @param {string} branch @param {Git} git @param {{number: number}} [pr] */
export function placeLabel(label, branch, git, pr) {
  const parts = [label];
  if (branch && branch !== label) parts.push(branch);
  if (git?.detached) parts.push("detached HEAD");
  else if (git && !git.upstream) parts.push("no upstream branch");
  else if (git?.gone) parts.push("upstream branch deleted");
  else if (git) {
    if (git.ahead) parts.push(`${git.ahead} to push`);
    if (git.behind) parts.push(`${git.behind} to pull`);
  }
  if (pr) parts.push(`PR #${pr.number}`);
  if (git?.dirty) parts.push("uncommitted changes");
  return parts.join(", ");
}

// The menu's header line, such as "main → origin/main · ↑1 ↓3 · fetched 12 min ago".
/** @param {Git} git @param {string} fetchedAgo */
export function menuHeader(git, fetchedAgo) {
  if (git.detached) return "Detached HEAD";
  const parts = [git.upstream && !git.gone ? `${git.branch} → ${git.upstream}` : `${git.branch} · ${git.upstream ? "upstream deleted" : "no upstream"}`];
  const chip = countParts(git).join(" ");
  if (chip) parts.push(chip);
  if (fetchedAgo) parts.push(`fetched ${fetchedAgo}`);
  return parts.join(" · ");
}
