// The lines of the list: one record for each direct child of the scroll area, with all that its row says. rows.js draws them.
import { agents, appHome, focused, home, machines, panes, spaces, terminals } from "herdr";
import { agentTree, checkoutsOf, namesOf, rowText } from "../model.js";
import { byCheckout, sessionGroups, topState } from "../../../shared/sessions/live/groups.js";
import { kidsDetail, liveKids, readyRows, reports, urgency } from "../../../shared/sessions/live/agents.js";
import { countWords } from "../../../shared/sessions/live/status.js";
import { workers } from "../../../shared/sessions/live/runs.js";
import { total } from "../../../shared/words.js";

/** @import { Program, Status } from "herdr" */
/** @import { ChangeTimes } from "../state/changes.js" */
/** @import { Folds } from "../state/folds.js" */
/** @import { Checkout, Item, Name } from "../model.js" */
/** @import { Group } from "../../../shared/sessions/live/groups.js" */
/** @import { Helper, Mark, Terminal } from "../../../shared/sessions/live/agents.js" */
/** The row above a group. `selected`: it hides the agent that shows. `status` is the most urgent one in it, and `count` how many have that. @typedef {{ kind: "group", id: string, group: string, label: string, open: boolean, selected: boolean, about: string, status: Status | null, count: number }} Heading */
/** What an agent and a sub-agent have. `about` is the tooltip. @typedef {{ id: string, address: string, title: string, about: string, program: Program | undefined, status: Status | null, failed: boolean, mark: Mark | null, selected: boolean }} Row */
/** `place` is for a list that does not say it above the row. `open` shows the sub-agents, and `fixed` does so always, because one needs the user. @typedef {Row & { kind: "agent", pane: string, place: string | null, kids: Helper[], open: boolean, fixed: boolean }} AgentLine */
/** `lines` are those of the tree. @typedef {Row & { kind: "kid", hasPane: boolean, lines: string[], exited: boolean }} KidLine */
/** @typedef {Heading | AgentLine | KidLine} Line */
/** What the rows need to know of the others. @typedef {{ report: ReturnType<typeof reports>, places: Map<string, Checkout>, names: Map<string, Name>, folders: Map<string, string>, shown: string | null }} Facts */

/** @param {string} address */
const machine = (address) => address.includes("/") ? address.split("/")[0] : null;

/** @param {Group<Item>} group @param {boolean} open @param {string | null} shown @returns {Heading} */
function heading({ id, label, members, state }, open, shown) {
  const { status, count } = topState(members.map((item) => item.state)), below = members.reduce((sum, { kids }) => sum + liveKids(kids).length, 0);
  // The name of a group of one state already says it.
  const parts = [label, total(members.length, "session"), below > 0 && total(below, "sub-agent"), !state && `${count} ${countWords(status ?? "unreported", count)}`];
  const hides = !open && members.some(({ agent, kids }) => agent.focused || kids.some((kid) => kid.terminal.address === shown));
  return { kind: "group", id: `agent-section-${id}`, group: id, label, open, selected: hides, about: `${parts.filter(Boolean).join(", ")}\nClick to ${open ? "fold" : "unfold"}`, status, count };
}

/** @param {Item} item @param {{ open: boolean, fixed: boolean }} fold @param {boolean} grouped by checkout, whose name is above the row @param {Facts} facts @returns {AgentLine} */
function agentLine({ agent, kids }, { open, fixed }, grouped, { report, places, names, folders, shown }) {
  const { address, status, pinned } = agent, place = places.get(address), { app, detail, mark, failed } = report(address, status);
  const text = rowText({ ...names.get(address), program: app, detail, place, pinned });
  return {
    kind: "agent", id: `agent-${address}`, address, pane: agent.pane, program: agent.program, status, failed, mark, title: text.title,
    about: [text.about, machine(address), folders.get(address), kidsDetail(kids)].filter(Boolean).join("\n"),
    place: grouped && !pinned ? null : place.short, kids, open, fixed,
    // As in Spaces, a folded agent has the mark of the sub-agent that shows.
    selected: agent.focused || (!open && kids.some((kid) => kid.terminal.address === shown)),
  };
}

/** @param {string} parent @param {Helper} kid @param {Facts} facts @returns {KidLine} */
function kidLine(parent, { terminal, pane, title, workbench, status, lines, exited }, { report, places, folders, shown }) {
  const { address } = terminal, { app, detail, mark, failed, lines: more } = report(address, status, !pane);
  // `more` has the folder of an exited worker.
  const where = exited ? null : pane?.cwd || terminal.cwd || folders.get(parent) || places.get(parent)?.label;
  return {
    kind: "kid", id: `helper-${parent}-${address}`, address, hasPane: Boolean(pane), program: pane?.program ?? terminal.program, status, failed, mark, title, lines, exited, selected: address === shown,
    about: [[title, workbench, pane?.program?.name || app, machine(address), where, pane?.branch, detail].filter(Boolean).join(" · "), ...more].join("\n"),
  };
}

/** What the list has now. `order` is for agent.next and agent.prev: each agent and sub-agent with a pane, also one that a fold hides. @param {ChangeTimes} times @param {Folds} folds */
export function outline(times, folds) {
  const now = readyRows(machines(), spaces(), panes(), /** @type {Terminal[]} */ (terminals()), agents()), list = now.agents, grouped = byCheckout();
  const { items, summary } = agentTree(list, now.panes, now.terminals, workers());
  times.track(list, Date.now());
  if (!grouped) items.sort((a, b) => urgency(b.state) - urgency(a.state) || times.at(b.agent.address) - times.at(a.agent.address) || b.agent.seq - a.agent.seq);
  const places = checkoutsOf(list, now.spaces, now.panes, home(), appHome());
  const groups = sessionGroups(items, { pinned: ({ agent }) => agent.pinned, state: ({ state }) => state, checkout: ({ agent }) => places.get(agent.address) });
  /** @type {Facts} */
  const facts = {
    report: reports(list, now.terminals, workers()), places, names: namesOf(list, now.spaces, now.panes, now.terminals),
    folders: new Map(now.panes.map((p) => [p.terminal, p.cwd])), shown: focused()?.agent ?? null,
  };
  const folded = folds.kidsFolded();
  /** @type {Line[]} */
  const lines = [];
  for (const group of groups) {
    const open = folds.groupOpen(group.id);
    lines.push(heading(group, open, facts.shown));
    if (open) for (const item of group.members) {
      const { agent: { address }, kids } = item, fixed = kids.some((kid) => kid.status === "blocked"), shows = fixed || !kids.length || !folded(address);
      lines.push(agentLine(item, { open: shows, fixed }, grouped, facts));
      if (shows) for (const kid of kids) lines.push(kidLine(address, kid, facts));
    }
  }
  const order = groups.flatMap(({ members }) => members).flatMap(({ agent, kids }) => [agent.address, ...kids.map((kid) => kid.terminal.address).filter((address) => places.has(address))]);
  return { lines, order, summary, shown: facts.shown };
}
