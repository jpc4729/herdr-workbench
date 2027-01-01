// The menu of a session or a sub-agent, the same in Spaces, Sessions and Agents, and the questions before one closes.
import { agents, panes, run, spaces, terminals } from "herdr";
import { askName } from "../window/ask.js";
import { REOPENS } from "../tools.js";
import { shortName, total } from "../words.js";
import { ask, busyWith, endWords, endings, helpers, workIn } from "./close.js";
import { chooseSession, sessionChoices } from "./fork.js";
import { childTitle, isChild, renameCommand, rowName, withoutPlace } from "./live/place.js";
import { ICON, chromeIcon, spacesIcon } from "../ui/icon.js";
import { openStart } from "../window/start.js";

/** @import { Context } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { ForkProps } from "./fork.js" */
/** @import { Terminal } from "./live/agents.js" */
/** @import { Item } from "../ui/layout/menu.js" */
/**
 * What the list of the row adds. `opening` runs before an overlay opens, so that the list gets the keyboard back after it. `start` opens the popup of a new session.
 * `kids` is for a row that can show its sub-agents.
 * @typedef {{ opening?: () => void, start?: (props: ForkProps) => void, kids?: { shown: boolean, toggle: (cx: Context) => void } | null }} List
 */

/** What stops with a terminal and its sub-agents, in words. @param {string | null | undefined} status @param {{ agent: boolean, busy: boolean }[]} below */
function stopping(status, below) {
  const kids = below.filter((t) => t.agent), busy = kids.filter((t) => t.busy).length, idle = kids.length - busy, works = status === "working";
  return [
    { working: "It is working.", blocked: "It waits for you.", done: "It is done, and nobody read the result yet.", idle: "It is idle." }[status ?? ""] ?? "It has not reported its state.",
    busy && `Its ${total(busy, "sub-agent")} ${busy === 1 ? "is" : "are"} busy${works ? " too" : ""}.`,
    idle && `Its ${total(idle, "idle sub-agent")} ${idle === 1 ? "ends" : "end"} with it.`,
  ].filter(Boolean).join(" ");
}

/** What a question runs to end a terminal, with its `pane` if that closes. The tab bar gets it, and asks again about work that the question did not name. @param {string} terminal @param {PaneInfo | false} [pane] */
export const endCommand = (terminal, pane = false) => ({ name: `workbench-tabs.end-now:${JSON.stringify({ terminal, named: busyWith(terminal), ...(pane ? { pane: pane.pane } : {}) })}` });

/** A shell or a plain program has no state to tell. An idle shell closes at once, as in the tab bar. @param {PaneInfo} pane @param {string} title */
function closeShell(pane, title) {
  const ends = endings([pane], () => title);
  if (!ends.length) return run("pane.close", { pane: pane.pane });
  ask({ title: `Close “${shortName(title)}”?`, detail: "This stops what runs there.", ends, verb: "Close session", command: endCommand(pane.terminal, pane) });
}

/** What a terminal is in the lists now. `session`: no other terminal there started it. @param {string} address */
function rowOf(address) {
  const all = /** @type {Terminal[]} */ (terminals()), term = all.find((t) => t.address === address), pane = panes().find((p) => p.terminal === address);
  return term || pane ? { all, term, pane, session: !isChild(address, all, panes()), title: pane ? rowName(pane, spaces(), panes(), all) : childTitle(term) } : null;
}

/** Asks before a session closes with its pane, or a sub-agent ends. @param {string} address */
export function askEnd(address) {
  const row = rowOf(address);
  if (!row) return;
  const { term, pane, session, title } = row;
  if (session && pane && !pane.status && !pane.program?.agent) return closeShell(pane, title);
  const below = helpers(address), status = pane ? pane.status : term?.status === "error" ? "blocked" : term?.status;
  const programs = below.filter((t) => !t.agent).map((t) => ({ line: `${shortName(t.name)} is running`, busy: true, work: workIn(t.terminal) }));
  const again = REOPENS[(pane?.program ?? term?.program)?.key] && session && "“Resume a session…” can open it again.";
  ask({
    title: `${session ? "Close" : "End"} “${shortName(title)}”?`, detail: [stopping(status, below), again].filter(Boolean).join(" "), ends: programs, verb: session ? "Close session" : "End agent", command: endCommand(address, session && pane),
  });
}

/**
 * Asks before a space closes. Herdr's own question names neither the row nor the work that stops. The answer goes to the tab bar, which asks again about work that
 * started since. @param {string} id @param {string} title of the row @param {boolean} [session] whether the row is a session
 */
export function closeSpace(id, title, session = true) {
  const space = spaces().find((s) => s.id === id);
  if (!space) return;
  const ids = space.tabs.map((tab) => tab.id);
  if (!ids.length) return run("space.close", { id }); // no tab for the tab bar to close
  const all = panes(), terms = /** @type {Terminal[]} */ (terminals());
  const ends = endings(all.filter((p) => ids.includes(p.tab)), (p) => withoutPlace(rowName(p, [space], all, terms), [p.branch]));
  const detail = `The space “${space.name}” closes with its ${ids.length === 1 ? "only tab" : total(ids.length, "tab")}. ${endWords(ends)}`.trimEnd();
  ask({
    title: `Close the space ${session ? "of " : ""}“${shortName(title)}”?`, detail, ends, verb: "Close space",
    command: { name: `workbench-tabs.close-now:${JSON.stringify({ ids, named: ends.filter((x) => x.busy).map((x) => x.work), space: id })}` },
  });
}

/** Asks for the name of a session. The name of a tab with one agent also shows at the top of the window, so that is the one that changes. @param {PaneInfo} pane @param {string} title @param {boolean} session */
function rename(pane, title, session) {
  // The row of a sub-agent shows the name of its pane, never that of the tab.
  const [name, args] = session ? renameCommand(pane, spaces(), panes()) : ["pane.rename", { pane: pane.pane }];
  askName({ title: `Rename “${shortName(title)}”`, value: title, hint: "Leave it empty to use the title of the tool.", command: { name, args } });
}

/** @param {string} id */
export function renameSpace(id) {
  const name = spaces().find((s) => s.id === id)?.name ?? "";
  askName({ title: `Rename the space “${shortName(name)}”`, value: name, hint: "Leave it empty to use the name of its folder.", command: { name: "space.rename", args: { id } } });
}

/** The groups of the menu of the session or sub-agent in this terminal, as they are now. @param {string} address @param {List} [list] @returns {Item[][]} */
export function sessionMenu(address, { opening = () => {}, start = (props) => { opening(); openStart(props); }, kids = null } = {}) {
  const row = rowOf(address);
  if (!row) return [];
  const { all, term, pane, session, title } = row, agent = agents().find((a) => a.address === address);
  const space = pane && spaces().find((s) => s.tabs.some((tab) => tab.id === pane.tab)), parent = term?.parent && all.some((t) => t.address === term.parent);
  /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} args @returns {Item} */
  const item = (label, icon, command, args) => ({ label, icon, run: () => run(command, args) });
  /** An item that opens an overlay. @param {string} label @param {string} icon @param {() => void} act @returns {Item} */
  const opens = (label, icon, act) => ({ label, icon, run: () => { opening(); act(); } });
  return [
    pane ? [
      item("Show", chromeIcon("square"), "pane.focus", { pane: pane.pane }),
      opens("Rename…", ICON.rename, () => rename(pane, title, session)),
      // Only on another computer does a row show the name of its space.
      ...(space?.machine && session ? [opens("Rename space…", ICON.rename, () => renameSpace(space.id))] : []),
      ...(agent ? [item(agent.pinned ? "Unpin" : "Pin", agent.pinned ? ICON.unpin : ICON.pin, "terminal.pin", { terminal: address, pinned: !agent.pinned })] : []),
      ...(kids ? [{ id: "kids", label: kids.shown ? "Hide sub-agents" : "Show sub-agents", icon: ICON.subagent, run: kids.toggle }] : []),
    ] : [
      item("Peek", spacesIcon("eye"), "terminal.peek", { terminal: address }),
      item("Open in a tab", ICON.ownTab, "terminal.keep", { terminal: address, place: "tab" }),
    ],
    pane ? [
      item("Split right", ICON.splitRight, "pane.split", { direction: "right", pane: pane.pane }),
      item("Split down", ICON.splitDown, "pane.split", { direction: "down", pane: pane.pane }),
      ...(panes().some((p) => p.pane !== pane.pane && p.tab === pane.tab) ? [item("Move to its own tab", ICON.ownTab, `workbench-tabs.own-tab:${pane.pane}`, {})] : []),
      ...(parent ? [item("Send back to parent", ICON.toParent, "terminal.park", { terminal: address })] : []),
    ] : [],
    sessionChoices((pane?.program ?? term?.program)?.key, address.includes("/"))
      .map(/** @returns {Item} */ ({ action, label, icon }) => ({ label, icon, run: (cx) => chooseSession(cx, address, title, action, start) })),
    session && pane ? [
      opens("Close session…", ICON.close, () => askEnd(address)),
      ...(space ? [opens("Close space…", ICON.close, () => closeSpace(space.id, title))] : []),
    ] : [opens("End agent…", ICON.stop, () => askEnd(address))],
  ].filter((group) => group.length);
}
