// The agents with their sub-agents, the checkout of each one, and what a row says.

import { emptySummary, liveKids, liveTree, tally, topStatus } from "../../shared/sessions/live/agents.js";
import { addSpaceRoot, checkoutName, folderLabel, placeOf, rowName, sessionName, withoutPlace } from "../../shared/sessions/live/place.js";
import { projects } from "../../shared/paths.js";

/** @import { AgentInfo, PaneInfo, SpaceInfo, Status } from "herdr" */
/** @import { Helper, Terminal } from "../../shared/sessions/live/agents.js" */
/** @import { Workers } from "../../shared/sessions/live/runs.js" */
/** `label` is its full name, and `short` what a row has room for. `names` are what the title of a session need not repeat. @typedef {{ key: string, label: string, short: string, names: (string | null)[] }} Checkout */
/** @typedef {import("../../shared/sessions/live/place.js").Space} AgentSpace */
/** `state` is the most urgent one of the agent and its sub-agents. @typedef {{ agent: AgentInfo, state: Status | null, kids: Helper[] }} Item */
/** `live` is the terminal's own title. @typedef {{ label: string, live: string }} Name */

// Each space's first terminal pane, by the order of `ps`.
/** @param {SpaceInfo[]} sp @param {PaneInfo[]} ps */
function firstTerminals(sp, ps) {
  const spaceOfTab = new Map(sp.flatMap((s) => (s.tabs ?? []).map((tab) => [tab.id, s.id])));
  /** @type {Map<string, PaneInfo>} */
  const first = new Map();
  for (const p of ps) {
    const space = spaceOfTab.get(p.tab);
    if (p.terminal && space !== undefined && !first.has(space)) first.set(space, p);
  }
  return first;
}

/** @template K, V @param {Map<K, Set<V>>} sets @param {K} key @param {V} value */
function addTo(sets, key, value) {
  if (!sets.has(key)) sets.set(key, new Set());
  sets.get(key).add(value);
}

// A row has room only for the repo, the folder or the remote space. If agents work in several checkouts
// of it, only its full name tells them apart. Two repos with one name also need their owners.
/** @param {Map<string, { place: ReturnType<typeof placeOf>, branch: string | null }>} found @returns {Map<string, Checkout>} */
function named(found) {
  /** @type {Map<string, Set<string>>} */
  const repos = new Map(), checkouts = new Map();
  for (const { place } of found.values()) if (place.repo) addTo(repos, place.name, place.repo);
  /** @type {Map<string, Checkout>} */
  const at = new Map();
  for (const [address, { place, branch }] of found) {
    const repo = repos.get(place.name)?.size > 1 ? place.repo : place.name, label = checkoutName(place, branch, repo);
    const short = place.repo ? repo : place.label, folder = folderLabel(place);
    at.set(address, { key: place.key, label, short, names: folder ? [branch, folder] : [branch] });
    addTo(checkouts, short, label);
  }
  for (const one of at.values()) if (checkouts.get(one.short).size > 1) one.short = one.label;
  return at;
}

// Each agent's checkout or folder by its address.
// `sp` and `ps` are the app's spaces and panes; `home` has no trailing slash.
/** @param {AgentInfo[]} list @param {SpaceInfo[]} sp @param {PaneInfo[]} ps @param {string} home @param {string} appDir */
export function checkoutsOf(list, sp, ps, home, appDir) {
  const src = projects(appDir);
  const spaceOf = new Map(sp.map((s) => [s.id, s]));
  const paneOf = new Map(ps.map((p) => [p.pane, p]));
  const first = firstTerminals(sp, ps);
  /** @type {Set<string>} */
  const roots = new Set();
  /** @type {Map<string, string | null>} */
  const rootOfSpace = new Map();
  for (const s of sp) rootOfSpace.set(s.id, addSpaceRoot(s, first.get(s.id) ?? null, roots, home));
  /** @type {Parameters<typeof named>[0]} */
  const found = new Map();
  for (const agent of list) {
    /** @type {AgentSpace} */
    const space = spaceOf.get(agent.space) ?? { id: agent.space, name: agent.space_name };
    const pane = paneOf.get(agent.pane) ?? null;
    const e = {
      cwd: pane?.cwd || space.folder || null,
      branch: pane ? pane.branch ?? null : space.branch ?? null,
      root: pane === (first.get(space.id) ?? null) ? rootOfSpace.get(space.id) ?? null : null,
    };
    found.set(agent.address, { place: placeOf(e, space, { src, home, roots }), branch: e.branch });
  }
  return named(found);
}

// Only roots count as sessions, even when a sub-agent also has a pane.
/** @param {AgentInfo[]} list @param {PaneInfo[]} ps @param {Terminal[]} ts @param {Workers} [workers] */
export function agentTree(list, ps, ts, workers) {
  const paneOf = new Map(ps.map((p) => [p.terminal, p]));
  const { nested, kidsOf } = liveTree(list.map((a) => a.address), ts, paneOf, workers);
  const summary = emptySummary();
  /** @type {Item[]} */
  const items = [];
  for (const agent of list) {
    if (nested.has(agent.address)) continue;
    const kids = kidsOf(agent.address);
    items.push({ agent, kids, state: topStatus(kids, agent.status) });
    tally(summary, agent.status, false);
    for (const k of liveKids(kids)) tally(summary, k.status, true);
  }
  return { items, summary };
}

/** The name of each agent by its address. @param {AgentInfo[]} list @param {SpaceInfo[]} sp @param {PaneInfo[]} ps @param {Terminal[]} ts */
export function namesOf(list, sp, ps, ts) {
  const paneOf = new Map(ps.map((pane) => [pane.pane, pane]));
  return new Map(list.map(/** @returns {[string, Name]} */ (a) => {
    const pane = paneOf.get(a.pane);
    return [a.address, pane ? { label: rowName(pane, sp, ps, ts), live: sessionName(pane, sp, ps).live } : { label: a.title || a.program?.name || "", live: "" }];
  }));
}

/**
 * What the row of an agent says. `title` is its name without the branch or folder of its checkout, or that of the program for a bare number. `about` has the full name, the live title
 * that a given name hides, the program, the checkout and the `detail` of its state.
 * @param {Name & { program?: string, detail: string, place: Checkout, pinned?: boolean }} row
 */
export function rowText({ label, live, program, detail, place, pinned = false }) {
  const short = withoutPlace(label, place.names);
  return {
    title: /^\d+$/.test(short) ? program || short : short,
    about: [label, live !== label && live !== program && live, program !== label && program, place.label, detail, pinned && "Pinned"].filter(Boolean).join(" · "),
  };
}
