// Which folder a session belongs to, and what a row shows as its title and folder.
import { baseName } from "../../paths.js";

/** @import { PaneInfo, Program, SpaceInfo, TabInfo } from "herdr" */
/** What the names need of a terminal. @typedef {{ address: string, state?: string, parent?: string, labels?: Record<string, string>, name?: string, title?: string, template?: string, program?: Program }} Titled */
/** @typedef {Pick<SpaceInfo, "id" | "name"> & Partial<SpaceInfo>} Space */

// Herdr names an unnamed space after its first terminal's repo or folder.
// Use the first match below home so aspen/aspen/models stays under aspen.
// Later terminals can share this root, but never inherit home as a root.
/** @param {SpaceInfo} space @param {PaneInfo | null} first @param {Set<string>} roots @param {string} home */
export function addSpaceRoot(space, first, roots, home) {
  if (space.machine || space.named) return null;
  const cwd = first?.cwd || space.folder;
  if (!cwd) return null;
  const parts = cwd.split("/");
  const at = parts.indexOf(space.name, cwd.startsWith(`${home}/`) ? home.split("/").length : 1);
  const root = at > 0 ? parts.slice(0, at + 1).join("/") : cwd;
  if (root && root !== home) roots.add(root);
  return root;
}

// Check the nearest ancestor first, without scanning the other spaces' roots.
/** @param {string} cwd @param {Set<string>} roots */
function knownRoot(cwd, roots) {
  let dir = cwd;
  while (!roots.has(dir)) {
    const slash = dir.lastIndexOf("/");
    if (slash <= 0) return cwd;
    dir = dir.slice(0, slash);
  }
  return dir;
}

// A checkout in src groups by owner, repo and folder. Other local folders
// group by root and branch. Remote spaces and spaces without a folder stay separate.
/**
 * @param {{cwd: string | null, root?: string | null, branch?: string | null}} e
 * @param {Space} s
 * @param {{src: string, home: string, roots: Set<string>}} context
 */
export function placeOf(e, s, { src, home, roots }) {
  if (s.machine || !e.cwd) return { key: `id:${s.id}`, label: s.name, path: s.machine ? e.cwd : null, machine: s.machine ?? "" };
  const parts = e.cwd.startsWith(src) ? e.cwd.slice(src.length).split("/") : [];
  if (parts[0] && parts[1] && parts[2]) {
    const repo = `${parts[0]}/${parts[1]}`;
    return { repo, name: parts[1], key: `repo:${repo}/${parts[2]}`, label: parts[2], path: `${src}${repo}/${parts[2]}`, machine: "" };
  }
  const root = s.named ? e.cwd : e.root ?? knownRoot(e.cwd, roots);
  return { key: `dir:${root}:${e.branch ?? ""}`, label: root === home ? "~" : baseName(root) || root, path: root, machine: "" };
}

// Drop the status glyph or spinner and the separator before a title.
/** @param {string} s */
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// Check for a path before cleaning can strip the leading slash or tilde.
/** @param {string} title @param {string} terminal */
function terminalTitle(title, terminal) {
  const path = /^[~/]|^[A-Za-z]:\\/.test((title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const live = clean(title);
  return path || live.includes("@") || live === terminal ? "" : live;
}

/** @param {Pick<PaneInfo, "program" | "status">} p */
export const hasAgent = (p) => Boolean(p.program?.agent || p.status);

// A tab with one agent can carry its name. Two agents need a name each.
/** @param {PaneInfo} pane @param {PaneInfo[]} panes */
const alone = (pane, panes) => !panes.some((p) => p.pane !== pane.pane && p.tab === pane.tab && hasAgent(p));

/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @returns {TabInfo | undefined} */
function tabOf(pane, spaces) {
  for (const space of spaces) for (const tab of space.tabs ?? []) if (tab.id === pane.tab) return tab;
}

// A tab that opened with a file, a diff or a note has the name of that. An agent that joins it does
// not own the name. The first pane tells, and a file also after a swap: its pane is "<name> · <path>".
/** @param {PaneInfo} pane @param {TabInfo | undefined} tab @param {PaneInfo[]} panes */
function ownsTab(pane, tab, panes) {
  const inTab = panes.filter((p) => p.tab === pane.tab);
  return alone(pane, panes) && Boolean(inTab[0]?.terminal) && !inTab.some((p) => !p.terminal && p.name?.startsWith(`${tab?.name} · `));
}

// The name that a person gave the session in `pane`, or "". Herdr itself names
// a tab after its program or terminal, which says nothing about the session.
/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes */
export function givenName(pane, spaces, panes) {
  if (pane.name) return pane.name;
  const tab = tabOf(pane, spaces), named = tab?.named && tab.name !== pane.program?.name && tab.name !== pane.terminal;
  return named && ownsTab(pane, tab, panes) ? tab.name : "";
}

// What each list shows for the session in `pane`, and `live`, the terminal's own title if that says more than the program.
/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @returns {{ title: string, live: string }} */
export function sessionName(pane, spaces, panes) {
  const { program } = pane, own = terminalTitle(pane.title, pane.terminal);
  const live = own !== program?.name && own.toLowerCase() !== program?.key ? own : "";
  return { title: givenName(pane, spaces, panes) || live || program?.name || "agent", live };
}

// The command that sets givenName. The name of a tab also shows at the top of the window.
/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @returns {[command: string, args: Record<string, string>]} */
export const renameCommand = (pane, spaces, panes) =>
  !pane.name && ownsTab(pane, tabOf(pane, spaces), panes) ? ["tab.rename", { id: pane.tab }] : ["pane.rename", { pane: pane.pane }];

// Whether a terminal is a sub-agent in the lists: a terminal that started it, also a shell, has a pane.
// Such a row never has the name of its tab.
/** @param {string} address @param {Titled[]} terminals @param {PaneInfo[]} panes */
export function isChild(address, terminals, panes) {
  const seen = new Set();
  let at = terminals.find((t) => t.address === address);
  while (at?.parent && !seen.has(at.parent)) {
    const { parent } = at;
    if (panes.some((p) => p.terminal === parent)) return true;
    seen.add(parent);
    at = terminals.find((t) => t.address === parent && t.state === "live");
  }
  return false;
}

// herd.py labels each Workbench worker's terminal with its run folder (`herd`),
// task name and settings. Other terminals keep their own names.
/** @param {Record<string, string> | undefined} labels */
export const workbenchLabels = (labels) => labels?.herd ? labels : null;

// What a child's row shows. A name that a person gave its pane comes first.
/** @param {Titled} k @param {PaneInfo | null} [pane] */
export const childTitle = (k, pane) => pane?.name || workbenchLabels(k.labels)?.name || k.name || k.title || pane?.title || k.template || k.program?.name || k.address;

// Remote rows show the space name, which is not a folder suffix.
/** @param {{path: string | null, machine: string, label: string}} place */
export function folderLabel(place) {
  return place.path && !place.machine ? place.label : null;
}

/**
 * The name of a checkout in each list: the repo with its branch, or the folder outside of a repo. The folder of a checkout only repeats its branch, with - for /, so
 * it shows without a branch. @param {ReturnType<typeof placeOf>} place @param {string | null} [branch] @param {string} [repo] with its owner, if two repos have one name
 */
export function checkoutName(place, branch, repo = place.name) {
  if (place.machine) return `${place.machine} › ${place.path?.replace(/^.*\/(?=[^/]+\/[^/]+$)/, "") || place.label}`;
  if (place.repo) return `${repo} › ${branch || place.label}`;
  return branch ? `${place.label} › ${branch}` : place.label;
}

// Drop the first matching suffix only if the title still has text.
/** @param {string} title @param {(string | null)[]} names */
export function withoutPlace(title, names) {
  for (const name of names) {
    if (!name) continue;
    const suffix = ` | ${name}`;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trimEnd() || title;
  }
  return title;
}

// The name of the row of `pane`, in Spaces and in Agents.
/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {Titled[]} terminals */
export function rowName(pane, spaces, panes, terminals) {
  const term = terminals.find((t) => t.address === pane.terminal);
  return term && isChild(term.address, terminals, panes) ? childTitle(term, pane) : sessionName(pane, spaces, panes).title;
}
