// Which sessions show their sub-agents.

/** @import { Entry, Row } from "../../model/sidebar.js" */

// Whether the session `e` has the sub-agent with the terminal `target`.
/** @param {Entry} e @param {string} target */
export const hasKid = (e, target) => target != null && e.kids.some((k) => k.terminal === target);

// Whether the session `e` shows its sub-agents. `shut` holds the ids of the
// collapsed sessions. A collapsed session shows them while `target` is one of
// them, unless its chip shut it again on that target (`keepShut`).
/** @param {Entry} e @param {Set<string>} shut @param {string} target @param {string} keepShut */
export const herdOpen = (e, shut, target, keepShut) =>
  !shut.has(e.id) || (hasKid(e, target) && target !== keepShut);

// The stored list keeps at most this many collapsed sessions, the last ones.
const HERDS_MAX = 100;

// The ids of the collapsed sessions after a click on the chip of the session
// `id`: with `collapse` it joins `ids`, else it leaves. When `ready`, every
// machine's layout is known, so `rows` (from build) has every live session row
// and the ids of the other sessions go. The ids keep their insertion order.
/** @param {Set<string>} ids @param {string} id @param {boolean} collapse @param {Row[]} rows @param {boolean} ready */
export function toggleHerds(ids, id, collapse, rows, ready) {
  const next = new Set(ids);
  if (collapse) next.add(id);
  else next.delete(id);
  const live = new Set(rows.filter((r) => r.kids).map((r) => r.id));
  const kept = ready ? [...next].filter((x) => live.has(x)) : [...next];
  return kept.slice(-HERDS_MAX);
}
