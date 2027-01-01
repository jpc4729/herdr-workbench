// The lines of the lists: one record for each direct child of the scroll area. What is folded and which line to reveal do
// not depend on what fits on the screen.
import { herdOpen } from "../model/folds.js";
import { urgency } from "../../../../shared/sessions/live/agents.js";
import { HIT_STATES } from "../../../../shared/status.js";
import { byCheckout, sessionGroups, topState } from "../../../../shared/sessions/live/groups.js";

/** @import { Entry, Group, Item, Kid, Place } from "../../model/sidebar.js" */
/** @import { SessionItem } from "../../model/waiting.js" */
/** @import { Group as Members } from "../../../../shared/sessions/live/groups.js" */
/** @import { Machine } from "../../../../shared/sessions/live/agents.js" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { SessionSearch } from "../../../../shared/sessions/search/search.js" */
/** @typedef {{kind: "repo", group: Group} | {kind: "place", place: Place, repo: string} | {kind: "session", entry: Entry, place: Place, open: boolean} | {kind: "kid", kid: Kid}} Content */
/** `last` is the index of the last line below it. @typedef {Content & {id: string, depth: number, last?: number}} Line */
/** @typedef {{kind: "machine", id: string, machine: Machine}} Offline */
/** @typedef {{kind: "result", id: string, item: SessionItem}} LiveResult */
/** The row above a group of Sessions. `selected`: it hides the session that shows. @typedef {{kind: "group", id: string, group: Members<SessionItem>, open: boolean, selected: boolean}} Heading */
/** @typedef {Heading | LiveResult | {kind: "hit", id: string, hit: Hit}} Result */

/** @param {SessionItem} item */
export const resultId = (item) => `result-${item.key}`;

/** The groups of Sessions: by priority, what changed last comes first. @param {SessionItem[]} items @param {Set<string>} pinned terminals */
export function groupsOf(items, pinned) {
  const sorted = byCheckout() ? items : [...items].sort((a, b) => urgency(HIT_STATES[b.state]) - urgency(HIT_STATES[a.state]) || (b.since ?? 0) - (a.since ?? 0));
  return sessionGroups(sorted, {
    pinned: ({ row }) => pinned.has(row.terminal), state: ({ state }) => HIT_STATES[state], checkout: ({ placeKey, checkout }) => ({ key: placeKey, label: checkout }),
  });
}

/** What agent.next and agent.prev follow: each agent with a pane, also one that a filter or a fold hides. @param {Members<SessionItem>[]} groups */
export const agentOrder = (groups) => groups.flatMap(({ members }) => members).filter(({ row }) => row.pane).map(({ row }) => row.terminal);

/** The most urgent state in a group, and how many have it. @param {SessionItem[]} members */
export const groupSummary = (members) => topState(members.map(({ state }) => HIT_STATES[state]));

/**
 * The lines of Sessions. A state filter that leaves only one state needs no heading for it. `target` is a sub-agent that a jump only peeked at.
 * @param {Members<SessionItem>[]} groups @param {{ folded: Set<string>, target: string | null, matches: (item: SessionItem) => boolean, headings: boolean }} view
 */
export function sessionRows(groups, { folded, target, matches, headings }) {
  /** @type {Result[]} */
  const out = [];
  let activeAt = -1, peekAt = -1;
  for (const all of groups) {
    const group = { ...all, members: all.members.filter(matches) }, id = `group-${group.id}`, open = !headings || !folded.has(id);
    if (!group.members.length) continue;
    const selected = !open && group.members.some(({ row }) => row.selected || row.terminal === target);
    if (selected) activeAt = out.length;
    if (headings) out.push({ kind: "group", id, group, open, selected });
    if (!open) continue;
    for (const item of group.members) {
      if (item.row.selected) activeAt = out.length;
      if (target && item.row.terminal === target) peekAt = out.length;
      out.push({ kind: "result", id: resultId(item), item });
    }
  }
  return { out, activeAt: peekAt < 0 ? activeAt : peekAt };
}

/** @param {SessionSearch} search */
export function searchRows(search) {
  /** @type {Result[]} */
  const out = search.rows.map((hit) => ({ kind: "hit", id: `hit-${hit.key}`, hit }));
  return { out, activeAt: search.rows.findIndex((hit) => hit.key === search.selected) };
}

/**
 * The lines of Spaces.
 * @param {Item[]} items @param {{folded: Set<string>, herds: Set<string>, keepShut: string}} state @param {string} target @param {Machine[]} [offline]
 */
export function orderedRows(items, { folded, herds, keepShut }, target, offline = []) {
  /** @type {(Line | Offline)[]} */
  const out = [];
  let activeAt = -1, peekAt = -1;
  /** @param {number} at of the line that ends with the last one so far */
  const close = (at) => { /** @type {Line} */ (out[at]).last = out.length - 1; };
  /** @param {Place} place @param {string} [repo] */
  const addPlace = (place, repo = null) => {
    const depth = repo ? 1 : 0;
    if (place.selected) activeAt = out.length;
    const start = out.length;
    out.push({ kind: "place", id: place.id, place, depth, repo });
    if (folded.has(place.key)) return;
    for (const e of place.entries) {
      const open = herdOpen(e, herds, target, keepShut);
      // A collapsed session is marked when it hides the shown sub-agent.
      const entry = !open && e.kids.some((k) => k.selected) ? { ...e, selected: true } : e;
      if (entry.selected) activeAt = out.length;
      const at = out.length;
      out.push({ kind: "session", id: e.id, entry, place, depth: depth + 1, open });
      if (!open) continue;
      for (const kid of e.kids) {
        if (kid.selected) activeAt = out.length;
        if (kid.terminal === target) peekAt = out.length;
        out.push({ kind: "kid", id: `sub-${kid.terminal}`, kid, depth: depth + 1 });
      }
      close(at);
    }
    close(start);
  };
  for (const { group, place } of items) {
    if (!group) { addPlace(place); continue; }
    if (group.selected) activeAt = out.length;
    const start = out.length;
    out.push({ kind: "repo", id: group.id, group, depth: 0 });
    if (!folded.has(group.key)) for (const x of group.places) addPlace(x, group.key);
    close(start);
  }
  for (const machine of offline) out.push({ kind: "machine", id: `machine-${machine.name}`, machine });
  return { out, activeAt: peekAt < 0 ? activeAt : peekAt };
}
