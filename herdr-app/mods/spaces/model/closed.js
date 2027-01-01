// The recently closed sessions of the sidebar.
import { placeName } from "./places.js";
import { REOPENS, managedId } from "../../../shared/tools.js";

/** @import { Item, Terminal } from "./sidebar.js" */
/** @import { Hit, Session } from "../../../shared/sessions/request.js" */
/** @typedef {{terminal: string, tool: string, title: string, cwd: string, path: string, repo: string, checkout: string, activeAt: number}} Live */
/** `idAt`: when its ID and account were read last, or null. @typedef {Live & { id: string, profile: string, idAt: number, generation: symbol, pid: number, created: number, possible: string }} Tracked */
/** @typedef {ReturnType<typeof closedRecord> & {reopened?: {by: string, at: number}}} Closed */

const CLOSED_PER_REPO = 30;
const CLOSED_FOR = 7 * 24 * 60 * 60_000;
const CLOSED_SHOWN = 5;

// The live Claude, Codex and agy sessions in local places of the sidebar's
// `items` (see build), by terminal: { terminal, tool, title, cwd, path, repo,
// checkout, activeAt }, with `cwd` its live folder, `path` its place's folder,
// `repo` its repo group's key, null outside one, `checkout` its name in the list, and
// `activeAt` when its state last changed, from `since` (each agent terminal's
// AgentInfo.since), else null.
/** @param {Item[]} items @param {Map<string, number>} [since] */
export function liveSessions(items, since = new Map()) {
  /** @type {Map<string, Live>} */
  const live = new Map();
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (!x.path || x.machine) continue;
      for (const e of x.entries) {
        const tool = REOPENS[e.program?.key];
        if (!e.terminal || !tool) continue;
        live.set(e.terminal, { terminal: e.terminal, tool, title: e.title, cwd: e.cwd, path: x.path, repo: group?.key ?? null, checkout: placeName(x), activeAt: since.get(e.terminal) ?? null });
      }
    }
  }
  return live;
}

// A resume argument can hide a possibly live chat, but cannot prove its owner.
/** @param {string} tool @param {Terminal} t */
function possibleResume(tool, t) {
  const flag = tool === "codex" ? "resume" : tool === "agy" ? "--conversation" : null;
  const args = t?.foreground?.argv;
  if (!flag || !Array.isArray(args) || args[0]?.split("/").pop() !== tool) return null;
  const i = args.findIndex((arg) => arg === "--" || arg === flag);
  return i >= 0 && args[i] === flag && /^[a-z0-9][a-z0-9-]*$/i.test(args[i + 1] ?? "") ? args[i + 1] : null;
}

// Moving a terminal to another space preserves its identity. A change of
// process or activity (including /clear) invalidates pending lookups.
/** @param {Map<string, Tracked>} before @param {Map<string, Live>} live @param {Map<string, Terminal>} [raw] */
export function trackSessions(before, live, raw = new Map()) {
  const gone = before ? [...before.values()].filter((s) => !live.has(s.terminal)) : [];
  /** @type {Map<string, Tracked>} */
  const tracked = new Map();
  for (const [terminal, s] of live) {
    const last = before?.get(terminal);
    const t = raw.get(terminal);
    const pid = t?.foreground?.pid ?? null, created = t?.created_ms ?? null;
    const same = last?.tool === s.tool && last.pid === pid && last.created === created;
    const unchanged = same && last.activeAt === s.activeAt;
    // A change of its state alone can give a Claude another session, as after a /clear, and no other tool.
    const { id, profile, idAt } = unchanged || (same && s.tool !== "claude") ? last : { id: null, profile: null, idAt: null };
    tracked.set(terminal, { ...s, id, profile, idAt, pid, created, possible: possibleResume(s.tool, t), generation: unchanged ? last.generation : Symbol() });
  }
  return { tracked, gone };
}

/** @param {Terminal[]} ts @param {Map<string, Tracked>} tracked */
export function toolTerminals(ts, tracked) {
  return ts.filter((t) => t.state === "live" && !t.machine && REOPENS[t.program?.key]).map((t) => ({
    ...(t.parent ? { child: true } : {}),
    terminal: t.address, tool: REOPENS[t.program.key], cwd: t.cwd ?? null, id: tracked.get(t.address)?.id ?? null,
  }));
}

// The ID and the account can be out of date, or of another terminal that runs the same tool in the folder.
/** Whether `snap` surely names the session that closed. @param {Tracked} snap @param {ReturnType<typeof toolTerminals>} [others] */
export function isCertain(snap, others = []) {
  if (!historyKey(snap)) return false;
  if (snap.tool === "claude" && Number.isFinite(snap.activeAt) && !(snap.idAt >= snap.activeAt)) return false;
  return !others.some((s) => s.tool === snap.tool && !s.id && !(s.child && s.tool === "claude") &&
    (!s.cwd || s.cwd === snap.cwd || s.cwd.startsWith(`${snap.cwd}/`)));
}

/** What the sidebar keeps of a closed session: what a resume needs, its title, its place and when it closed. @param {Session} row @param {Tracked} snap @param {number} at */
export const closedRecord = ({ id, tool, profile, name, cwd }, snap, at) => ({
  id, tool, profile, title: name || snap.title, folder: cwd,
  path: snap.path, repo: snap.repo, checkout: snap.checkout, at, terminal: snap.terminal,
});

// The stored records of `list` that are well formed and closed in the last
// 7 days at `now`, newest first.
/** @param {unknown} list @param {number} now @returns {Closed[]} */
export function keptClosed(list, now) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => typeof r?.id === "string" && managedId(r.tool, r.profile) && typeof r.folder === "string" && typeof r.path === "string" && Number.isFinite(r.at) && now - r.at < CLOSED_FOR)
    .sort((a, b) => b.at - a.at);
}

// Imports can give multiple accounts the same ID.
/** @param {Closed | Tracked} session */
export function historyKey(session) {
  return session.profile && session.id ? `${session.profile}:${session.id}` : null;
}

// `list` with `record` first, in place of any record of its session, at most
// CLOSED_PER_REPO per repo, or per folder outside a repo.
/** @param {Closed[]} list @param {Closed} record @param {number} now */
export function addClosed(list, record, now) {
  /** @type {Map<string, number>} */
  const count = new Map();
  const key = historyKey(record);
  return keptClosed([record, ...keptClosed(list, now).filter((r) => historyKey(r) !== key)], now).filter((r) => {
    const bucket = r.repo ?? r.path;
    count.set(bucket, (count.get(bucket) ?? 0) + 1);
    return count.get(bucket) <= CLOSED_PER_REPO;
  });
}

// Keep closed records until the same account resumes them.
/** @param {Closed[]} list @param {Set<string>} keys */
export const dropLive = (list, keys) => list.filter((r) => !keys.has(historyKey(r)));

// The newest records of `list` that a menu shows: those of the folder `path`, or of the repo `repo`.
/** @param {Closed[]} list @param {{path?: string, repo?: string}} scope */
export function closedIn(list, { path = null, repo = null }) {
  const records = [];
  for (const r of list) {
    if (path ? r.path !== path : r.repo !== repo) continue;
    records.push(r);
    if (records.length === CLOSED_SHOWN) break;
  }
  return records;
}

/** A closed session as a search finds it, so that its messages can be read without its folder. @param {Closed} r @returns {Hit} */
export const closedHit = (r) => {
  const sourceKey = historyKey(r);
  return {
    key: sourceKey, sourceKey, tool: r.tool, profile: r.profile, id: r.id, name: r.title, cwd: r.folder, time: r.at, at: 0,
    role: "name", excerpt: "", count: 0, machine: "", process: "", gone: true,
  };
};
