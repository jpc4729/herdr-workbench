// The accounts that a session can start in, from `workbench --list profiles`, and which of them each step offers. It has
// no UI and no herdr import, so that node can test it. The launcher calls an account a profile.
import { accountName } from "../../shared/tools.js";
import { lines } from "./branches.js";

/** @typedef {{label: string, tool: string, fiveHour: number | null, week: number | null, resets: string | null}} Usage */
/** @typedef {Usage & {id: string, pools: Usage[], project?: boolean}} Profile */
/** @typedef {{rows: Profile[], picked: number, problem?: string | null}} Profiles */
/** @typedef {ReturnType<typeof import("../../shared/accounts.js").projectAccounts>} ProjectAccounts */
/** @typedef {ReturnType<typeof forkProfiles>} ForkProfiles */

/** “Claude Code · work” for the ID claude-work. @param {string} id */
export const nameOf = (id) => accountName(id.split("-")[0], id);

// A usage percent, null when the column is empty or not a number.
/** @param {string} s */
const percent = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);

// The profiles of `workbench --list profiles`, whose columns are id, label, tool, the
// 5-hour and weekly percents used, the reset time, and picked ("1" for the one
// workbench would preselect). A row with no id is a second pool of the profile above,
// as agy has Gemini and Claude/GPT: it goes in that profile's `pools`, since
// it cannot start a session of its own. Gives { rows, picked }, with `picked`
// the index of the preselected row, else 0. This is the only reader of that
// format.
/** @param {string} tsv */
export function profiles(tsv) {
  /** @type {Profile[]} */
  const rows = [];
  const seen = new Set();
  /** @type {Usage[]} */
  let extraPool = null;
  let picked = 0;
  for (const [id, label = "", tool = "", fiveHour, week, resets = "", pick] of lines(tsv)) {
    const usage = { label, tool, fiveHour: percent(fiveHour), week: percent(week), resets: resets || null };
    if (!id) extraPool?.push(usage);
    extraPool = null;
    if (!id.startsWith(`${tool}-`) || id.length <= tool.length + 1 || seen.has(id)) continue;
    seen.add(id);
    if (pick === "1") picked = rows.length;
    // The label of the launcher has the name of the quota pool after the tool.
    const pool = label.indexOf(" · ");
    rows.push({ id, ...usage, label: pool < 0 ? nameOf(id) : nameOf(id) + label.slice(pool), pools: [] });
    if (tool === "agy") extraPool = rows.at(-1).pools;
  }
  return { rows, picked };
}

// The highest known usage of a profile, else Infinity.
/** @param {Profile} p */
const used = ({ fiveHour, week }) => (fiveHour == null && week == null ? Infinity : Math.max(fiveHour ?? 0, week ?? 0));

// `list` with the accounts of the project of its folder. The one with the lowest usage is
// picked, as `workbench --here` does. `problem` says why another one cannot start.
/** @param {Profiles} list @param {ProjectAccounts} accounts @returns {Profiles} */
export function withProject(list, { ready, problem }) {
  const rows = list.rows.map((r) => ({ ...r, project: ready.includes(r.id) }));
  // The sort is stable: the first one wins a tie.
  const [first] = rows.filter((r) => r.project).sort((a, b) => (used(a) < used(b) ? -1 : used(a) > used(b) ? 1 : 0));
  // The sidebar snapshot can predate the project's account. Never default to a different one.
  if (!first && ready.length) problem ??= "The project account is missing from this list.";
  return { rows, picked: first ? rows.indexOf(first) : list.picked, problem };
}

// The profiles of `list` that can continue a Claude session of profile
// `current`: the other Claude ones, as { rows, picked }, with `picked` on workbench's
// preselected row when it is among them, else on the first.
/** @param {Profiles} list @param {string} current */
export function otherClaudeProfiles(list, current) {
  const preselected = list.rows[list.picked];
  const rows = list.rows.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(preselected)) };
}

// The profiles of `list` for a new session from one of profile `current`, which
// comes first, as { rows, picked, exact }. The first `exact` ones can fork it:
// only Claude Code can fork a session of another account.
/** @param {Profiles} list @param {string} current */
export function forkProfiles(list, current) {
  const own = list.rows.find((r) => r.id === current);
  if (!own) return { rows: [], picked: 0, exact: 0 };
  /** @param {Profile} r */
  const forks = (r) => own.tool === "claude" && r.tool === "claude";
  const others = list.rows.filter((r) => r !== own), exact = [own, ...others.filter(forks)];
  return { rows: [...exact, ...others.filter((r) => !forks(r))], picked: 0, exact: exact.length };
}

/**
 * What a fork in each account gets: `how` is for a screen reader, and `header` starts a group of the list. Codex has other accounts of the same tool in the
 * last group. @param {ForkProfiles} list
 */
export function forkGroups({ rows, exact }) {
  const reads = rows.slice(exact).some((r) => r.tool === rows[0].tool) ? "Other account or tool" : "Other tool";
  return rows.map((_profile, i) => {
    const [header, how] = i === 0 ? ["Same account", "an exact fork"]
      : i < exact ? ["Other account, same history", "an exact fork, and this account gets a copy of the history"]
        : [`${reads}, reads the history (uses quota)`, "reads the history, which uses the quota of this account at once"];
    return { how, ...(i < 2 || i === exact) && { header } };
  });
}
