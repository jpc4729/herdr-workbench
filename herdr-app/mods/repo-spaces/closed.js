// The recently closed sessions of the workbench-spaces sidebar, with no UI and no
// herdr import, so that node can test it.

import { sessionId, validOwner } from "./model.js";
import { HISTORY_ICON } from "./menus.js";
import { managedId } from "../../shared/paths.js";

/** @import { Item, Saved, Terminal } from "./model.js" */
/** @import { MenuItem, MenuLine } from "./menus.js" */
/** @typedef {{terminal: string, tool: string, title: string, cwd: string, path: string, repo: string, checkout: string, activeAt: number}} Live */
/** @typedef {{id: string, folder: string, home: string, profile: string}} Identity */
/** @typedef {Live & Identity & {idAt: number, generation: symbol, pid: number, created: number, profile: string, possible: string, verification: "unknown" | "verified" | "withdrawn"}} Tracked */
/** @typedef {ReturnType<typeof closedRecord> & {reopened?: {by: string, at: number}}} Closed */

// Claude's PID file identifies its config home. For Codex and agy the
// recovery snapshot identifies both the session and its managed account.
const CLOSED_PER_REPO = 30;
const CLOSED_FOR = 7 * 24 * 60 * 60_000;
const CLOSED_SHOWN = 5;
export const CLOSED_HEADER = "Recently closed";
// The tool of workbench --list sessions that each followed program runs, by its key in Herdr's program table.
/** @type {Record<string, string>} */
const TOOLS = { claude: "claude", codex: "codex", antigravity: "agy" };

// The live Claude, Codex and agy sessions in local places of the sidebar's
// `items` (see build), by terminal: { terminal, tool, title, cwd, path, repo,
// checkout, activeAt }, with `cwd` its live folder, `path` its place's folder,
// `repo` its repo group's key, null outside one, `checkout` its label, and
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
        const tool = TOOLS[e.program?.key];
        if (!e.terminal || !tool) continue;
        live.set(e.terminal, { terminal: e.terminal, tool, title: e.title, cwd: e.cwd, path: x.path, repo: group?.key ?? null, checkout: x.label, activeAt: since.get(e.terminal) ?? null });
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
    // A status change alone cannot move a verified Codex or agy session.
    const keep = unchanged || (same && s.tool !== "claude" && last.verification === "verified");
    const identity = keep ? last : { id: null, profile: null, folder: null, home: null, idAt: null, verification: "unknown" };
    tracked.set(terminal, { ...identity, ...s, pid, created, possible: possibleResume(s.tool, t), generation: unchanged ? last.generation : Symbol() });
  }
  return { tracked, gone };
}

/** @param {Terminal[]} ts @param {Map<string, Tracked>} tracked */
export function toolTerminals(ts, tracked) {
  return ts.filter((t) => t.state === "live" && !t.machine && TOOLS[t.program?.key]).map((t) => ({
    ...(t.parent ? { child: true } : {}),
    terminal: t.address, tool: TOOLS[t.program.key], cwd: t.cwd ?? null, id: tracked.get(t.address)?.id ?? null,
  }));
}

// Only Claude has a per-process session file. Codex and Antigravity
// supply their session and account together through the recovery helper.
/** @param {string} out */
export function sessionIds(out) {
  /** @type {Map<string, Identity>} */
  const ids = new Map();
  const ambiguous = new Set();
  for (const line of out.split("\n")) {
    const [terminal, kind, ...rest] = line.split("\t");
    if (!terminal) continue;
    const [home, id, cwd, profile, extra] = rest;
    if (kind !== "claude" || extra !== undefined || !id || !managedId("claude", profile) || !home?.startsWith("/") || !cwd?.startsWith("/")) continue;
    if (ids.has(terminal)) ambiguous.add(terminal);
    ids.set(terminal, { id, home, folder: cwd, profile });
  }
  for (const terminal of ambiguous) ids.delete(terminal);
  return ids;
}

// One batch of terminal/PID pairs. Ask hc only when the PID is empty.
export const SESSION_IDS = `root=$1
shift
while (( $# >= 2 )); do
  t=$1 pid=$2
  shift 2
  if [[ -z $pid ]]; then
    j=$(hc get "$t" --json 2>/dev/null) || continue
    pid=$(jq -r '.foreground | select(.name == "claude" or (.argv[0] // "" | split("/") | last) == "claude") | .pid // empty' <<< "$j" 2>/dev/null)
  fi
  [[ $pid == <1-> ]] || continue
  [[ ! -L $root/accounts ]] || continue
  files=()
  for account in "$root"/accounts/claude-*(N/); do
    config=$account/.claude
    # An account can use a folder of the user, such as ~/.claude.
    [[ ! -L $account/.linked && -f $account/.linked ]] && config=$(<"$account/.linked")
    f=$config/sessions/$pid.json
    [[ ! -L $config && ! -L $config/sessions && ! -L $f && -f $f ]] || continue
    files+=("$f")
    profile=\${account:t}
  done
  # A stale PID file in another account makes the owner ambiguous.
  (( $#files == 1 )) || continue
  jq -r --arg t "$t" --arg h "\${files[1]:h:h}" --arg p "$profile" --argjson pid "$pid" '
    select(.pid == $pid and (.kind // "interactive") == "interactive" and (.entrypoint // "cli") == "cli")
    | [$t, "claude", $h, .sessionId, .cwd, $p] | @tsv' "$files[1]" 2>/dev/null
done`;

// A provider can omit a busy account from its saved session list. Even
// one matching ID cannot identify the account without the live snapshot.
/** @param {Saved[]} rows @param {Tracked} snap @param {ReturnType<typeof toolTerminals>} [others] */
export function closedRow(rows, snap, others = []) {
  if (!snap.id || snap.verification === "withdrawn") return null;
  if (snap.tool === "claude") {
    if ((!snap.home && !snap.profile) || (Number.isFinite(snap.activeAt) && !(snap.idAt >= snap.activeAt))) return null;
  } else if (!snap.profile) return null;
  const exactClaude = snap.tool === "claude" && snap.verification === "verified";
  if (others.some((s) => s.tool === snap.tool && !s.id && !(exactClaude && s.child) &&
    (!s.cwd || s.cwd === snap.cwd || s.cwd.startsWith(`${snap.cwd}/`)))) return null;
  const found = rows.filter((s) => s.tool === snap.tool && sessionId(s) === snap.id &&
    (!snap.profile || s.profile === snap.profile) && (!snap.home || s.target.startsWith(`${snap.home}/`)));
  return found.length === 1 ? found[0] : null;
}

// What the sidebar keeps of the closed session `snap` with its saved session
// `row`: what resumeArgs needs, its title, where it resumes, its place and when it closed.
/** @param {Saved} row @param {Tracked} snap @param {number} now */
export function closedRecord(row, snap, now) {
  return {
    id: snap.id ?? sessionId(row), kind: row.kind, target: row.target, tool: row.tool, profile: row.profile,
    title: row.title || snap.title, folder: row.folder || snap.folder || snap.cwd,
    path: snap.path, repo: snap.repo, checkout: snap.checkout, at: now, terminal: snap.terminal,
  };
}

// The stored records of `list` that are well formed and closed in the last
// 7 days at `now`, newest first.
/** @param {unknown} list @param {number} now @returns {Closed[]} */
export function keptClosed(list, now) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => typeof r?.id === "string" && validOwner(r.kind, r.tool, r.profile) && typeof r.target === "string" && typeof r.folder === "string" && typeof r.path === "string" && Number.isFinite(r.at) && now - r.at < CLOSED_FOR)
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

// How long ago `at` (ms) was at `now`, as workbench gives a saved session's age: "now", "12m", "3h" or "2d".
/** @param {number} at @param {number} now */
function shortAgo(at, now) {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The menu items of the closed sessions `records`: each resumes its session,
// with its age as its meta, after its checkout's label on a `repo` row's
// menu. One whose folder is in `missing` is off with the reason "folder removed".
/** @param {Closed[]} records @param {{now: number, missing?: Set<string>, repo?: boolean}} options @returns {MenuItem[]} */
export function closedItems(records, { now, missing = new Set(), repo = false }) {
  return records.map(/** @returns {MenuItem} */ (r) => {
    const age = shortAgo(r.at, now);
    const owner = r.profile;
    const removed = missing.has(r.folder);
    const tip = removed ? `${r.folder} was removed` : `Resume “${r.title}”${owner ? ` in ${owner}` : ""} in a new space`;
    return [`closed:${historyKey(r)}`, r.title, HISTORY_ICON, { enabled: !removed, busy: false, tip, hint: removed ? "folder removed" : repo ? `${r.checkout} · ${age}` : age }];
  });
}

// A menu's `items` with the group of `closed` (see closedItems) under its
// header after their first group, the starts; none when `closed` is empty.
/** @param {MenuItem[]} items @param {MenuItem[]} closed @returns {MenuLine[]} */
export function withClosed(items, closed) {
  if (!closed.length) return items;
  const at = items.includes(null) ? items.indexOf(null) : items.length;
  return [...items.slice(0, at), null, CLOSED_HEADER, ...closed, ...items.slice(at)];
}
