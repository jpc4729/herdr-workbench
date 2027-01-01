// Finds the sessions of a report in the search index by their exact IDs.
import { request } from "../../../../shared/sessions/request.js";
import { sessionKey } from "../model/numbers.js";

/** @import { Selection } from "../../history/model/pages.js" */
/** @import { Session } from "../model/numbers.js" */

const PAGE = 100;

/** @param {Session[]} sessions @param {number} days @param {() => boolean} current */
export async function findSessions(sessions, days, current) {
  const wanted = new Set(sessions.map(sessionKey));
  // The index can lack a session, so never look further back than the oldest one.
  const oldest = Math.min(...sessions.map((session) => Date.parse(session.last)));
  days ||= Number.isFinite(oldest) ? Math.max(1, Math.ceil((Date.now() - oldest) / 86400_000)) : 0;
  /** @type {Map<string, Selection>} */
  const found = new Map();
  let offset = 0, more = wanted.size > 0;
  while (more && found.size < wanted.size && current()) {
    // The index and the totals can date a session one day apart.
    const data = await request("", { op: "query", q: days ? `after:${days + 2}d` : "", sort: "recent", offset, limit: PAGE });
    for (const row of data.rows) {
      const key = sessionKey(row);
      if (!wanted.has(key) || !row.sessionRevision) continue;
      const { tool, profile, id, cwd, name, time, sessionRevision } = row;
      found.set(key, { machine: "", sourceKey: row.key, key: "look-" + row.key, tool, profile, id, cwd, name, time, sessionRevision });
    }
    offset += data.rows.length;
    more = data.more && data.rows.length > 0;
  }
  return found;
}
