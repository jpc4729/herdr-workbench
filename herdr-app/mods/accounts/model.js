// The data of the Accounts dialog, with no UI and no herdr import, so that
// node can test it. `workbench --list accounts` gives the accounts of each tool, their
// login state and the usage Workbench saved, of any age. Times are in seconds.

/**
 * @typedef {Awaited<ReturnType<typeof import("herdr").knownAgents>>[number]} KnownAgent
 * @typedef {ReturnType<typeof usage>} Usage
 * @typedef {{fiveHour: Usage, week: Usage}} Windows
 * @typedef {"pending" | "removing" | "removed"} Status the status of an account that is not ready
 * @typedef {{tool: string, id?: string, name?: string, connect?: true, status?: Status}} LoginTarget
 * @typedef {Windows & {
 *   tool: string, id: string, home: string, status?: Status, state: string, account: string, plan: string, saved: number | null, tried: number | null,
 *   shares: string, pools: (Windows & {label: string})[], sessions?: number
 * }} Account
 * @typedef {ReturnType<typeof sections>[number]} Section
 * @typedef {{tool: string, row: "connect" | "kept", state?: never, status?: never, tried?: never}} ToolRow
 * @typedef {Account | ToolRow} CursorRow
 * @typedef {ReturnType<typeof removalFacts>} RemovalFacts
 * @typedef {{act: "keep" | "delete" | "finish" | "again" | "cancel", label: string, hint?: string}} Choice
 * @typedef {ReturnType<typeof loginStatus>} LoginStatus
 * @typedef {LoginStatus | "connected"} LoginResult
 * @typedef {ReturnType<typeof ageState> | "refreshing"} RefreshState
 */

// Claude Code and Codex accept a name, and `placeholder` is the one that their
// name step suggests. Workbench numbers the other accounts.
export const TOOLS = [
  { tool: "claude", name: "Claude Code", connect: { placeholder: "work" } },
  { tool: "codex", name: "Codex", connect: { placeholder: "work" } },
  { tool: "agy", name: "Antigravity" },
  { tool: "grok", name: "Grok" },
];

/** @param {string} s */
const number = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);
/** @param {string} used @param {string} resets */
const usage = (used, resets) => ({ used: number(used), resets: number(resets) });
/** @type {Usage} */
const NONE = { used: null, resets: null };
/** @type {Windows & Pick<Account, "plan" | "saved" | "tried" | "shares" | "pools">} */
const NO_USAGE = { plan: "", fiveHour: NONE, week: NONE, saved: null, tried: null, shares: "", pools: [] };

// The accounts of `workbench --list accounts`, in its order. Its 14 tab-separated
// fields are tool, id, pool, home, state (ok, out, unreadable or empty before
// the first probe), account, plan, the 5-hour percent and reset, the weekly
// percent and reset, saved, tried and shares (another Claude account with the
// same login). Each gives { tool, id, home, state, account, plan, fiveHour, week,
// saved, tried, shares, pools }, with each window as { used, resets }. A line
// with a pool, as agy has Gemini and Claude/GPT, goes in `pools` of its
// account as { label, fiveHour, week }, and the account's own windows stay
// empty. An account that is not logged in shows no usage.
/** @param {string} tsv */
export function accounts(tsv) {
  /** @type {Account[]} */
  const list = [];
  for (const line of (tsv ?? "").split("\n")) {
    if (!line.trim()) continue;
    const [tool, id, pool, home, state, account, plan, fiveUsed, fiveResets, weekUsed, weekResets, saved, tried, shares] = line.split("\t");
    if (!id?.startsWith(`${tool}-`) || id.length <= tool.length + 1) continue;
    const out = state === "out";
    const windows = {
      fiveHour: out ? NONE : usage(fiveUsed, fiveResets),
      week: out ? NONE : usage(weekUsed, weekResets),
    };
    const last = list.at(-1);
    if (pool && last?.tool === tool && last.id === id) {
      last.pools.push({ label: pool, ...windows });
      continue;
    }
    list.push({
      tool, id, home: home ?? "", state: state ?? "", account: account ?? "", plan: plan ?? "",
      ...(pool ? { fiveHour: NONE, week: NONE } : windows),
      saved: number(saved), tried: number(tried), shares: shares ?? "",
      pools: pool ? [{ label: pool, ...windows }] : [],
    });
  }
  return list;
}

// `list` with the lines of `workbench --list not-ready`, each an account's ID,
// status, email and number of sessions. `workbench --list accounts` leaves these out.
/** @param {Account[]} list @param {string} tsv */
export function withStatus(list, tsv) {
  const all = [...list];
  for (const line of tsv.split("\n").filter(Boolean)) {
    const [account, status, email, sessions] = line.split("\t");
    const tool = account.split("-", 1)[0], at = all.findIndex((a) => a.id === account);
    const known = at < 0 ? { tool, id: account, home: "", state: "out", account: email, ...NO_USAGE } : all[at];
    all.splice(at < 0 ? all.length : at, 1, { ...known, status: /** @type {Status} */ (status), sessions: Number(sessions) });
  }
  return all;
}

// The tools of TOOLS that knownAgents() reports installed, as a Set. The app
// knows claude and codex by key, and agy by the command that starts it.
/** @param {KnownAgent[]} agents */
export function installedTools(agents) {
  /** @param {string} tool */
  const installed = (tool) => agents.some((a) => (a.key === tool || a.run?.[0] === tool) && a.installed);
  return new Set(TOOLS.map((t) => t.tool).filter(installed));
}

// One section per tool that is `installed` (a Set, null while unknown) or has
// an account in `list`, in TOOLS order: { tool, name, accounts, kept }, with
// `accounts` null until `list` is read, and the removed ones in `kept`.
/** @param {Account[] | null} list @param {Set<string> | null} installed */
export function sections(list, installed) {
  return TOOLS.filter(({ tool }) => installed?.has(tool) || list?.some((a) => a.tool === tool))
    .map((s) => ({
      ...s,
      accounts: list ? list.filter((a) => a.tool === s.tool && a.status !== "removed") : null,
      kept: (list ?? []).filter((a) => a.tool === s.tool && a.status === "removed"),
    }));
}

// The rows the cursor moves through, in display order, once the accounts are
// read: for each tool its accounts, the connect row, and the line of its
// removed accounts, which follow when the Set `open` has the tool.
/** @param {Section[]} shown @param {Set<string>} open @returns {CursorRow[]} */
export const cursorRows = (shown, open) => shown.flatMap(({ tool, accounts, kept }) => {
  /** @type {{tool: string, row: "connect"}[]} */
  const connects = accounts ? [{ tool, row: "connect" }] : [];
  /** @type {{tool: string, row: "kept"}[]} */
  const lines = kept.length ? [{ tool, row: "kept" }] : [];
  return [...(accounts ?? []), ...connects, ...lines, ...(open.has(tool) ? kept : [])];
});

/** @param {CursorRow} a */
const needsAction = (a) => a.state === "out" || a.state === "unreadable";

// Where the cursor starts: the first account that needs a login or a retry, as
// one that `loginOf(a)` says has an "expired" login, else the first account,
// else the first row. A removal that stopped waits for the user to select it.
/** @param {CursorRow[]} rows @param {(row: CursorRow) => LoginStatus} [loginOf] */
export function firstCursor(rows, loginOf = () => null) {
  const action = rows.findIndex((a) => a.status === "pending" || (!a.status && (needsAction(a) || loginOf(a) === "expired")));
  return Math.max(0, action >= 0 ? action : rows.findIndex((a) => !("row" in a)));
}

/** @param {Account} a */
const loggedIn = (a) => !needsAction(a);

// The line of a section that has accounts but none logged in, else null.
/** @param {Section} section */
export function emptyNote({ name, accounts: rows }) {
  if (!rows || rows.some(loggedIn)) return null;
  return `No ${name} account is logged in`;
}

// The row's key: an account's ID, or the tool and "/connect" or "/kept", which no
// account ID can hold.
/** @param {{id: string} | ToolRow} a */
export const keyOf = (a) => ("row" in a ? `${a.tool}/${a.row}` : a.id);

// Whether the row can remove `a`: a Claude Code or Codex account that a removal has
// not started. Workbench has no safe logout for the others, and needs none for
// a folder of the user that it only uses.
/** @param {CursorRow} a */
export const removable = (a) => !("row" in a) && (["claude", "codex"].includes(a.tool) || !a.home.includes(`/accounts/${a.id}/`)) && a.status !== "removing";

// Workbench probes an account at most once in this many seconds.
const REFRESH_EVERY = 300;
// Usage older than this many seconds shows a clock.
const STALE_AFTER = 900;
// A Claude probe touches its stamp before it runs, and Workbench stops it after 22
// seconds: until then a try that has saved nothing yet may still be running.
const PROBE_LIMIT = 25;

// Claude needs a readable login. Only agy can use the OS keyring when signed out.
/** @param {Account} a */
const probed = (a) => !a.status && (a.tool === "claude" ? a.state === "ok" : a.tool === "agy" || a.state !== "out");
/** @param {number | null} t @param {number} now */
const recent = (t, now) => t != null && now - t < REFRESH_EVERY;

// Whether Workbench would probe `a` now: no save and no try in the last 5 minutes.
/** @param {Account} a @param {number} now */
export const due = (a, now) => probed(a) && !recent(a.saved, now) && !recent(a.tried, now);

// The seconds until the first account of `list` is due, 0 when one is, null
// when Workbench probes none of them.
/** @param {Account[]} list @param {number} now */
export function nextDueIn(list, now) {
  const waits = list.filter(probed).map((a) => Math.max(0, Math.max(a.saved ?? -Infinity, a.tried ?? -Infinity) + REFRESH_EVERY - now));
  return waits.length ? Math.min(...waits) : null;
}

// The Refresh button's tooltip: what it would refresh, else when it can.
/** @param {Account[]} list @param {number} now */
export function refreshTip(list, now) {
  const wait = nextDueIn(list, now);
  if (wait === null) return "No account to refresh";
  if (wait === 0) return "Refresh the accounts not updated in the last 5 minutes (Ctrl-R)";
  return `All accounts updated in the last 5 minutes · next in ${Math.ceil(wait / 60)} min`;
}

// The age cell's mark: "failed" when the last try, done by now, saved no
// usage, "stale" past 15 minutes, else "fresh". `ended` says that the refresh
// that tried it has ended, so its try is done.
/** @param {Account} a @param {number} now */
export function ageState(a, now, ended = false) {
  if (!probed(a)) return "fresh";
  const done = ended || now - a.tried > PROBE_LIMIT;
  if (a.tried != null && done && (a.saved == null || a.tried > a.saved)) return "failed";
  return a.saved != null && now - a.saved > STALE_AFTER ? "stale" : "fresh";
}

// The tooltip of a failed refresh, with its `reason` when known.
/** @param {Pick<Account, "saved">} a @param {number} now */
export function failTip(a, now, reason = "the last try got no usage") {
  const age = ageText(a.saved, now);
  const shown = a.saved == null ? "No usage saved yet." : `Showing data from ${age === "now" ? "just now" : `${age} ago`}.`;
  return `Couldn't refresh usage: ${reason}. ${shown}`;
}

/** @param {number | null} used */
export const nearLimit = (used) => used != null && used >= 90;

/** @param {number | null} used */
export const percentText = (used) => (used == null ? "–" : `${Math.round(used)}%`);

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY = 86400;

// The hours and minutes until `resets`, at least one minute.
/** @param {number} resets @param {number} now */
function until(resets, now) {
  const minutes = Math.max(1, Math.ceil((resets - now) / 60));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

// When the window resets: empty when unknown, "reset" once passed, "2h 10m"
// within a day, else the local weekday and time, "Tue 09:00".
/** @param {number | null} resets @param {number} now */
export function resetText(resets, now) {
  if (resets == null) return "";
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
  }
  const d = new Date(resets * 1000);
  return `${DAYS[d.getDay()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// The age of the usage that Workbench saved at `saved`: now, 4m, 2h or 3d.
/** @param {number | null} saved @param {number} now */
export function ageText(saved, now) {
  if (saved == null) return "–";
  const s = Math.max(0, now - saved);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < DAY) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / DAY)}d`;
}

/** @param {string} path @param {string} homeDir */
export const tilde = (path, homeDir) => (path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

// The row's second line: its account and plan, or what keeps it from showing them.
/** @param {Account} a @param {string} homeDir @param {LoginResult} [login] */
export function detailLine(a, homeDir, login = null) {
  if (!a.state && !login) return "Login unknown";
  if (a.state === "out" || (login === "expired" && !a.account)) return "Not logged in";
  if (a.state === "unreadable") return `Can't read ${tilde(a.home, homeDir)}/.claude.json`;
  return [a.account || "Logged in", a.plan].filter(Boolean).join(" · ");
}

/** @param {Account} a */
export const shareNote = (a) => (a.shares ? `Same login as ${a.shares}: these accounts share limits.` : null);

// The tooltip of an empty usage cell `w` of `a`, where it needs one.
/** @param {Account} a @param {Usage} w */
export function missingTip(a, w) {
  if (a.tool !== "grok" || a.state !== "ok" || w.used != null || w.resets != null) return null;
  return "Grok reports no 5-hour or weekly limit";
}

/** @param {number} n @param {string} unit */
const count = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;

// What a removal keeps or deletes: the email, the number of sessions and, when
// known, the size.
/** @param {{email: string, sessions: number, size?: string}} facts */
export const historyLine = ({ email, sessions, size }) => [email, count(sessions, "session"), size].filter(Boolean).join(" · ");

/** @param {number} resets @param {number} now */
function spokenReset(resets, now) {
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return `resets in ${[h && count(h, "hour"), m && count(m, "minute")].filter(Boolean).join(" ")}`;
  }
  const d = new Date(resets * 1000);
  return `resets ${DAY_NAMES[d.getDay()]} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** @param {string} title @param {Usage} w @param {number} now */
function spokenWindow(title, w, now) {
  if (w.used == null && w.resets == null) return `${title} unknown.`;
  const parts = [`${title} ${w.used == null ? "unknown" : `${Math.round(w.used)} percent`}`];
  if (nearLimit(w.used)) parts.push("near the limit");
  if (w.resets != null) parts.push(spokenReset(w.resets, now));
  return `${parts.join(", ")}.`;
}

/** @param {number | null} saved @param {number} now */
function spokenAge(saved, now) {
  if (saved == null) return "Never updated.";
  const s = Math.max(0, now - saved);
  if (s < 60) return "Updated just now.";
  if (s < 3600) return `Updated ${count(Math.floor(s / 60), "minute")} ago.`;
  if (s < DAY) return `Updated ${count(Math.floor(s / 3600), "hour")} ago.`;
  return `Updated ${count(Math.floor(s / DAY), "day")} ago.`;
}

// What the row of an account that is not ready says.
/** @type {Partial<Record<Status, string>>} */
export const STATUS_TEXT = { pending: "Setup not finished.", removing: "Removal not finished." };

/** @type {Partial<Record<RefreshState | LoginResult, string>>} */
const SPOKEN = { refreshing: "Refreshing.", failed: "Couldn't refresh usage.", expired: "Login expired.", connected: "Connected." };

// What a screen reader announces for the account row `a` of the tool `name`,
// with its refresh and the result of the latest login check, if any.
/**
 * @param {Account} a @param {string} name @param {number} now @param {string} homeDir
 * @param {{refresh?: RefreshState, login?: LoginResult}} [status]
 */
export function rowLabel(a, name, now, homeDir, { refresh = null, login = null } = {}) {
  const who = `${name}, ${a.id}`;
  if (a.status === "removed") return `${who}, ${historyLine({ email: a.account, sessions: a.sessions }).replace(" · ", ", ")}.`;
  const head = `${who}, ${detailLine(a, homeDir, login).replace(" · ", ", ")}.`;
  if (a.status) return `${head} ${STATUS_TEXT[a.status]}`;
  if (needsAction(a)) return head;
  const windows = a.pools.length
    ? a.pools.flatMap((p) => [spokenWindow(`${p.label} 5-hour`, p.fiveHour, now), spokenWindow(`${p.label} week`, p.week, now)])
    : [spokenWindow("5-hour", a.fiveHour, now), spokenWindow("Week", a.week, now)];
  return [head, ...windows, spokenAge(a.saved, now), SPOKEN[refresh], SPOKEN[login], shareNote(a)].filter(Boolean).join(" ");
}

// The row's action: "retry", "finish" or "reconnect" for an account that is not
// ready, "login" when it is not logged in, "relogin" when its `login`, from
// loginStatus, has "expired", else null. agy can always restore its original
// identity, also when a shared keyring prevents the usage probe from running.
/** @param {Account} a @param {LoginStatus} login */
export function actionOf(a, login) {
  if (a.status) return /** @type {const} */ ({ pending: "retry", removing: "finish", removed: "reconnect" })[a.status];
  if (a.state === "out") return "login";
  if (a.state !== "unreadable" && (login === "expired" || a.tool === "agy")) return "relogin";
  return null;
}

// The button text of each action, and what a screen reader says before the
// account's ID.
/** @type {Record<Exclude<ReturnType<typeof actionOf>, null>, [string, string]>} */
export const ACTIONS = {
  login: ["Log in", "Log in to"],
  relogin: ["Log in again", "Log in again to"],
  retry: ["Retry", "Retry the setup of"],
  finish: ["Finish", "Finish the removal of"],
  reconnect: ["Reconnect", "Reconnect"],
};

// Pass only the managed ID. Workbench validates the home and isolates the tool.
// An ordinary command failure is ambiguous. Only 3 means an explicit sign-out.
/** @param {Account} a @param {string} command */
export const statusArgv = (a, command) => [command, "--account-helper", a.id, "status"];
/** @param {number} code */
export const loginStatus = (code) => (code === 0 ? "ok" : code === 3 ? "expired" : null);

/** @param {string} text @returns {Record<string, unknown> | null} */
const json = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

// The space.new arguments that log `a` in: a new account, else one that has a
// folder, also a removed one. An existing core can have a different app home. Pass
// ours as $0, outside the Workbench arguments in "$@", to reopen the dialog only on success.
/** @param {LoginTarget} a @param {string} command @param {string} folder @param {string} appDir */
export function loginSpace(a, command, folder, appDir) {
  const action = a.connect ? ["--connect", a.tool, ...(a.name ? [a.name] : [])] : ["--relogin", a.id];
  const argv = ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', appDir, command, ...action];
  return { name: `Log in · ${a.id ?? a.tool}`, folder, machine: "", argv };
}

// The account that connecting `name` for `tool` makes, as Workbench names it.
/** @param {string} tool @param {string} name */
export const newAccount = (tool, name) => ({ tool, id: `${tool}-${name}`, name, connect: /** @type {const} */ (true) });

// Why `name`, not empty, cannot name a new account, else null.
/** @param {string} name */
export function nameError(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) return "Use up to 32 lowercase letters, digits, - or _. Start with a letter or digit.";
  if (name === "default") return "Workbench reserves default for the first automatic login.";
  return null;
}

// The row of `list` for the new account `a`, else null. macOS folder names ignore case.
/** @param {{id: string}} a @param {Account[]} list */
export const listedRow = (a, list) => list.find((r) => r.id.toLowerCase() === a.id.toLowerCase()) ?? null;

// The facts that `workbench --remove-account <account> --show` prints, with its
// answers as a list, and in `users` the programs that have the account open.
/** @param {string} tsv */
export function removalFacts(tsv) {
  const [, status, email, sessions, size, answers, users] = tsv.replace(/\n$/, "").split("\t");
  return { status, email, sessions: Number(sessions), size, answers: answers.split(",").filter(Boolean), users };
}

/** @type {Choice} */
const CANCEL = { act: "cancel", label: "Cancel" };

// What the Remove step offers for `facts`, null while it reads them, or after
// an `error`. The first choice is the default, and it never deletes.
/** @param {RemovalFacts | null} facts @param {string | null} error @returns {Choice[]} */
export function choices(facts, error) {
  if (error) return [{ act: "again", label: "Try again" }, CANCEL];
  if (!facts) return [];
  if (facts.users) return [{ act: "again", label: "Check again" }, CANCEL];
  if (facts.answers.includes("unlink")) return [{ act: "keep", label: "Stop using it here", hint: "Its login and history do not change" }, CANCEL];
  const keep = facts.answers.includes("keep"), size = facts.size && ` and uses ${facts.size}`;
  if (facts.status === "removing") return [{ act: "finish", label: "Finish removal", hint: `The history ${keep ? "stays on this computer" : "goes to the Trash"}` }, CANCEL];
  /** @type {Choice[]} */
  const list = facts.answers.includes("delete") ? [{ act: "delete", label: "Delete history", hint: "Moves to the Trash" }] : [];
  return keep ? [{ act: "keep", label: "Keep history", hint: `Stays on this computer${size}` }, ...list, CANCEL] : [CANCEL, ...list];
}

// What the step asks or says over its choices.
/** @param {RemovalFacts} facts @param {string} account */
export function removalText(facts, account) {
  if (facts.users) return `${account} is open in ${facts.users}. Close it, then check again.`;
  if (facts.status === "removing") return "This removal did not finish. Finish it now?";
  if (facts.answers.includes("unlink")) return `Remove ${account} from Workbench? It is your own folder, so nothing in it changes.`;
  const fixed = facts.answers.includes("delete") ? "" : "Its history cannot be deleted here, because this system has no Trash.";
  if (facts.answers.includes("keep")) return `Keep the session history, so that you can reconnect this account later? ${fixed}`.trimEnd();
  return fixed || `Delete the session history of ${account}?`;
}

// The command that ends once no removal of `account` runs, also one that an
// earlier window started: each locks this file until its end. A program with a
// file open in the account folder would stop the removal.
/** @param {string} account @param {string} root */
export const waitArgv = (account, root) => [
  "python3", "-IS", "-c", "import fcntl, os, sys; fcntl.flock(os.open(sys.argv[1], os.O_RDONLY), fcntl.LOCK_SH)", `${root}/state/workbench/removals/${account}.lock`,
];

// A login started this long ago, in seconds, no longer marks its row.
const CONNECTING_FOR = 1800;

// The account of `list` that the saved `entry`, the JSON { tool, id, at } of a
// login started from the dialog, names, while it is recent, else null.
/** @param {string | null} entry @param {Account[]} list @param {number} now */
export function connecting(entry, list, now) {
  const c = json(entry ?? "");
  if (!c || typeof c.at !== "number" || now - c.at > CONNECTING_FOR) return null;
  return list.find((a) => a.tool === c.tool && a.id === c.id) ?? null;
}
