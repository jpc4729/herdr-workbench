// Accounts as `accounts.py list` gives them, at noon of a Friday.

export const HOME = "/Users/me", ROOT = "/Volumes/Test Disk/Private Workbench", APP = `${ROOT}/herdr-app`;
/** 2026-12-18 12:00 UTC, in seconds. */
export const NOW = Date.parse("2026-12-18T12:00:00Z") / 1000;
export const at = (iso) => Date.parse(iso) / 1000;

const NONE = { used: null, resets: null }, FOLDERS = { claude: ".claude", codex: ".codex", agy: ".gemini", grok: ".grok" };
const PAUSE = 300;
/** When a refresh can ask the tool again. */
export const nextAfter = (saved, tried) => Math.max(saved ?? 0, tried ?? 0) + PAUSE;
/** One account. `more` has what differs from a login with no usage. */
export function account(id, more = {}) {
  const tool = id.split("-")[0];
  return { tool, id, home: `${ROOT}/accounts/${id}/${FOLDERS[tool]}`, state: "ok", problem: "", account: "", plan: "", fiveHour: NONE, week: NONE, saved: null, tried: null,
    next: more.status || more.state === "out" || more.state === "unreadable" ? null : nextAfter(more.saved, more.tried), shares: "", pools: [], ...more };
}
/** One that no session may use. One of an own folder has no `home`. */
export const broken = (id, problem, home = "") => account(id, { state: "unreadable", problem, home });
/** One that is not ready. */
export const other = (id, status, sessions = 0, email = "") => account(id, { home: "", state: "out", status, sessions, account: email });

const used = (used, resets = null) => ({ used, resets: resets && at(resets) });
export const list = [
  account("claude-default", { account: "me@example.com", plan: "Max", fiveHour: used(34, "2026-12-18T14:10:00Z"), week: used(92, "2026-12-22T09:00:00Z"), saved: NOW - 180, tried: NOW - 180 }),
  account("claude-team1", { account: "me@example.com", fiveHour: used(0, "2026-12-18T11:00:00Z"), week: used(15, "2026-12-19T08:30:00Z"), saved: NOW - 7200, shares: "claude-default" }),
  account("claude-team2", { state: "out" }),
  account("claude-broken", { state: "unreadable", problem: `Cannot read ${HOME}/.claude-broken/.claude.json` }),
  account("codex-default", { account: "me@work.com", plan: "pro", fiveHour: used(null, "2026-12-18T10:00:00Z"), week: used(61, "2026-12-24T12:00:00Z"), saved: NOW - 4 * 86400 }),
  account("codex-regular", { state: "" }),
  account("agy-default", { account: "me@example.org", saved: NOW - 30, tried: NOW - 30, pools: [
    { label: "Gemini", fiveHour: used(15, "2026-12-18T13:00:00Z"), week: used(17, "2026-12-23T00:00:00Z") }, { label: "Claude/GPT", fiveHour: used(0), week: used(0) },
  ] }),
  account("grok-default", { account: "me@x.com", plan: "SuperGrok", week: used(2, "2026-12-21T12:00:00Z"), saved: NOW - 600, tried: NOW - 600 }),
];
export const byId = (id) => list.find((a) => a.id === id);

/** An account whose usage was saved and last tried this many seconds ago, or null for never. */
export function aged(tool, saved, tried, state = "ok") {
  const [last, ask] = [saved, tried].map((s) => (s == null ? null : NOW - s));
  return { ...byId(`${tool}-default`), state, saved: last, tried: ask, next: state === "ok" || !state || tool === "agy" ? nextAfter(last, ask) : null };
}
