// The menus of the rows of Spaces and Sessions, but for the items of a session, which shared/sessions/menu.js has.
import { idleIn, show } from "../../host.js";
import { openFinish } from "../../git/finish/run.js";
import { openActions } from "../../git/worktree/run.js";
import { copyPath, openResume, startIn, terminalIn, toggleKept } from "../actions.js";
import { closedHit, historyKey } from "../sessions/closed.js";
import { idleQuestion } from "../sessions/idle.js";
import { question } from "../../../../shared/window/ask.js";
import { copyText } from "../../../../shared/window/copy.js";
import { GIT_ACTIONS, gitItems } from "../../../../shared/git/menu.js";
import { spacesIcon } from "../../../../shared/paths.js";
import { sessionChoices } from "../../../../shared/sessions/fork.js";
import { closeSpace, renameSpace, sessionMenu } from "../../../../shared/sessions/menu.js";
import { age } from "../../../../shared/time.js";
import { ICON, chromeIcon } from "../../../../shared/ui/icon.js";
import { total } from "../../../../shared/words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Git } from "../../git/checkout/commands.js" */
/** @import { GitEngine } from "../../git/engine.js" */
/** @import { Closed } from "../sessions/closed.js" */
/** @import { Group as Repo, Place, Row } from "../model.js" */
/** @import { View } from "./rows.js" */
/** @import { Start } from "../../main.js" */
/** @import { GitOp } from "../../../../shared/git/menu.js" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { Group, Item } from "../../../../shared/ui/layout/menu.js" */
/** @typedef {ReturnType<GitEngine["prOf"]>} Pr */

/** The sessions of a repo or a folder that are not open, of all tools. @param {View} view @param {string} folder @returns {Item} */
const resume = (view, folder) => ({ id: "resume", label: "Resume a session…", icon: ICON.history, run: () => openResume(view, folder) });

/** A session that closed. One without its folder cannot resume, but its messages are still there to read. @param {View} view @param {Closed} r @param {boolean} repo @returns {Item} */
function closedItem(view, r, repo) {
  const { sessions } = view, item = { id: `closed:${historyKey(r)}`, label: r.title, icon: ICON.history }, past = age(r.at, Date.now());
  if (sessions.missing.has(r.folder)) return { ...item, hint: "folder removed", about: `${r.folder} was removed. Read “${r.title}”`, run: () => view.openSearch(closedHit(r)) };
  return { ...item, hint: repo ? `${r.checkout} · ${past}` : past, about: `Resume “${r.title}” in ${r.profile}, in a new space`, run: (cx) => sessions.reopen(r, cx) };
}

/** @param {View} view @param {boolean} repo @returns {Group[]} */
function closedGroup(view, repo) {
  const records = view.sessions.history?.records ?? [];
  return records.length ? [[{ heading: "Recently closed" }, ...records.map((r) => closedItem(view, r, repo))]] : [];
}

/** @param {View} view @param {Repo} g @param {boolean} kept whether the user keeps it in the list @returns {Group[]} */
export function repoGroups(view, g, kept) {
  const { engine } = view, at = { repo: g.key, path: g.path };
  return [
    [
      { id: "new", label: "New session…", icon: ICON.add, run: () => view.openStart(at) },
      { id: "worktree", label: "New worktree…", icon: ICON.newWorktree, run: () => view.openStart({ ...at, step: "branch" }) },
      resume(view, g.key),
    ],
    ...closedGroup(view, true),
    [
      { id: "fetch", ...GIT_ACTIONS.fetch, run: (cx) => { cx.spawn((cx) => engine.request("fetch", g.path, cx)); } },
      { id: "cleanup", label: "Clean up merged worktrees…", icon: ICON.remove, run: () => view.openStart({ ...at, step: "cleanup" }) },
      { id: "settings", ...GIT_ACTIONS.settings, run: () => engine.openGitFor("settings", g.path) },
    ],
    [
      { id: "pin", label: "Keep in list", icon: ICON.pin, about: "The repo stays here when it has no session", chosen: kept, run: (cx) => toggleKept(view, g.key, kept, cx) },
      { id: "copy-path", label: "Copy repo path", icon: ICON.copy, run: (cx) => { cx.spawn((cx) => engine.copyRepoPath(g.path, cx)); } },
    ],
  ];
}

/** What Git can do in a checkout. The state is of the draw, so that a click acts on what the user saw. @param {View} view @param {Place} x @param {Git} git @returns {Group[]} */
function gitGroups(view, x, git) {
  const { engine, facts } = view;
  /** @param {GitOp} op @param {Context} cx */
  const choose = (op, cx) => {
    if (op === "settings") engine.openGitFor("settings", x.path);
    else if (op === "conflicts") view.host.openConflict(x.path, cx);
    else if (op === "finish") cx.spawn(() => openFinish(engine, { folder: x.path, branch: x.branch ?? git.branch, git }));
    else cx.spawn((cx) => engine.request(op, x.path, cx, { git, stashSha: facts?.stashSha }));
  };
  return [gitItems({ conflict: git.conflict, acts: engine.actionsOf(x.path, git, facts), choose }).flat()];
}

/** The Git folder of a primary checkout is that of its repo. @param {Git} git */
const linkedWorktree = (git) => Boolean(git.gitDir && git.common && git.gitDir !== git.common);

/** The menu of a checkout or a folder. @param {View} view @param {Place} x @param {Git | null} git null outside of Git and until the first read @param {Pr} pr @param {string | null} repo @returns {Group[]} */
export function placeGroups(view, x, git, pr, repo) {
  const { engine } = view, idle = idleIn(x);
  /** @type {Item[]} */
  const elsewhere = [
    { id: "code", label: "Open in VS Code", icon: ICON.outside, run: (cx) => { cx.spawn(() => engine.openInCode(x.path)); } },
    ...(pr ? [{ id: "pr", label: "View PR on GitHub", icon: ICON.pullRequest, hint: `#${pr.number}`, run: (/** @type {Context} */ cx) => { cx.spawn(() => engine.viewPr(x.path, pr)); } }] : []),
  ];
  return [
    [
      { id: "new", label: "New session…", icon: ICON.add, run: () => startIn(view, x, repo) },
      { id: "terminal", label: "New terminal here", icon: ICON.terminal, run: () => terminalIn(x) },
      resume(view, x.path),
      ...(idle.length ? [{ id: "close-idle", label: `Close ${total(idle.length, "idle session")}…`, icon: ICON.close, run: () => view.showOverlay(question(idleQuestion(x, idle))) }] : []),
    ],
    ...closedGroup(view, false),
    ...(git ? gitGroups(view, x, git) : []),
    [
      ...(git ? elsewhere : []),
      { id: "copy-path", label: "Copy path", icon: ICON.copy, run: (cx) => copyPath(view, x, cx) },
      { id: "copy-name", label: "Copy name", icon: ICON.copy, run: (cx) => copyPath(view, x, cx, true) },
    ],
    ...(git && linkedWorktree(git) ? [[{ id: "remove", label: "Remove worktree…", icon: ICON.remove, run: (/** @type {Context} */ cx) => { cx.spawn(() => openActions(engine, x.path)); } }]] : []),
  ];
}

/** The menu of a folder on another computer. @param {View} view @param {Place} x @returns {Group[]} */
export const remoteGroups = (view, x) => [
  [
    { id: "new", label: "New or saved session…", icon: ICON.add, run: () => startIn(view, x) },
    { id: "terminal", label: `New terminal on ${x.machine}`, icon: ICON.terminal, run: () => terminalIn(x) },
  ],
  [{ id: "copy-path", label: "Copy path", icon: ICON.copy, run: (cx) => copyText(cx, "path", x.path) }],
];

/** What the list adds to the menu of a session. @param {View} view */
const listOf = (view) => ({ opening: () => view.focus.overlayOpening(), start: (/** @type {Start} */ props) => view.openStart(props) });

/** The menu of a session or a sub-agent. `kids` is for a row that can show its sub-agents. @param {View} view @param {Row} x @param {{ shown: boolean, toggle: (cx: Context) => void } | null} [kids] @returns {Group[]} */
export function sessionGroups(view, x, kids = null) {
  if (x.terminal) return sessionMenu(x.terminal, { ...listOf(view), kids });
  const { opening } = listOf(view);
  // A space without a terminal has no session that the others are about.
  return [
    [
      { label: "Show", icon: chromeIcon("square"), run: () => show(x) },
      { label: "Rename space…", icon: ICON.rename, run: () => { opening(); renameSpace(x.space); } },
    ],
    [{ label: "Close space…", icon: ICON.close, run: () => { opening(); closeSpace(x.space, x.title, false); } }],
  ];
}

const SHOWS = "⌘↵";
/** The menu of a session that a search found: a click reads it, and this first shows or resumes it. @param {View} view @param {Hit} hit @returns {Group[]} */
export function hitGroups(view, hit) {
  const { search } = view, title = hit.name || hit.id, { tool, cwd, id, profile } = hit;
  /** @type {Item} */
  const read = { id: "read", label: "Read session", icon: spacesIcon("eye"), run: (cx) => search.readHit(hit, cx) };
  /** @param {Partial<Item>} item @returns {Item} */
  const open = (item) => ({ id: "open", label: "Resume in a new space", icon: ICON.history, hint: SHOWS, ...item, run: (cx) => search.showHit(hit, cx) });
  if (hit.terminal) {
    const [first, ...more] = sessionMenu(hit.terminal, listOf(view));
    return first ? [[open(first[0]), read, ...first.slice(1)], ...more] : [[read]];
  }
  // The popup and the accounts are only on this computer.
  const choices = id && profile ? sessionChoices(tool, Boolean(hit.machine) || !cwd.startsWith("/")) : [];
  /** @type {Item[]} */
  const from = choices.map(({ action, label, icon }) => ({
    label, icon, run: (cx) => { if (action === "copy-id") copyText(cx, "session ID", id); else view.openStart({ step: action, folder: cwd, session: { id, title, profile } }); },
  }));
  return [[open(hit.gone ? { off: "folder removed", hint: "folder removed" } : {}), read], ...(from.length ? [from] : [])];
}
