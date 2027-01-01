// The accounts that a session can start in, and which of them each step offers. A profile is an account.
import { projectAccounts } from "../../../shared/sessions/accounts.js";
import { nameOf } from "../../../shared/tools.js";

/** @import { Choices, ProjectAccounts, Startable } from "../../../shared/sessions/accounts.js" */
/** `problem` says why an account of the project cannot start. @typedef {{rows: Startable[], picked: number, problem?: string | null}} Profiles */
/** @typedef {ReturnType<typeof forkProfiles>} ForkProfiles */

/** The accounts for a folder. Each has its name before that of its quota, and `picked` is the index of the one that starts first. @param {Choices} choices @returns {Profiles} */
export const profiles = ({ rows, picked, project, problem }) => ({
  rows: rows.map((r) => ({ ...r, label: [nameOf(r.id), r.label].filter(Boolean).join(" · ") })),
  picked: Math.max(0, rows.findIndex((r) => r.id === picked)),
  problem: rows.length ? projectAccounts(project, problem).problem : null,
});

/** `list` after the project got other accounts. @param {Profiles} list @param {ProjectAccounts} accounts @returns {Profiles} */
export const withProject = ({ rows, picked }, { ready, problem }) => ({ rows: rows.map((r) => ({ ...r, project: ready.includes(r.id) })), picked, problem });

/** The other accounts of Claude Code, which can continue a session of `current`. That of the project comes first. @param {Profiles} list @param {string} current @returns {Profiles} */
export function otherClaudeProfiles({ rows: all, picked, problem }, current) {
  const rows = all.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(rows.find((r) => r.project) ?? all[picked])), problem };
}

// The profiles of `list` for a new session from one of profile `current`, which
// comes first, as { rows, picked, exact }. The first `exact` ones can fork it:
// only Claude Code can fork a session of another account.
/** @param {Profiles} list @param {string} current */
export function forkProfiles(list, current) {
  const own = list.rows.find((r) => r.id === current);
  if (!own) return { rows: [], picked: 0, exact: 0 };
  /** @param {Startable} r */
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
