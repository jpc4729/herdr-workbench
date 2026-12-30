// The data of the workbench-git dialog, with no UI and no herdr import, so that
// node can test it. Settings combines Git config and Workbench preferences.
// Output reads the log that workbench-spaces writes, one JSON object per line:
// at, repo, path, argv, code, ms, stdout and stderr.

import { tilde } from "../../shared/paths.js";
import { elapsed } from "../../shared/time.js";

/**
 * @typedef {keyof Choices} Field
 * @typedef {{strategy: keyof typeof STRATEGIES, prune: boolean, autofetch: boolean, minutes: number}} Choices
 * @typedef {string | null | undefined} ConfigValue
 * @typedef {ReturnType<typeof parseConfig>[number]} ConfigEntry
 * @typedef {ConfigEntry & {index: number}} IndexedEntry
 * @typedef {{
 *   value: ReturnType<typeof fieldValue> | number, values?: Record<string, ConfigValue>,
 *   origin?: IndexedEntry | null, overridden: boolean, winner?: IndexedEntry | null, workbench?: boolean
 * }} Setting
 * @typedef {{at: number | string, repo: string, path: string, argv: string[], code: number, ms: number, stdout: string, stderr: string}} LogEntry
 */

// A sidebar can miss a render between writes. Link stamps so it can detect
// the gap even when two dialogs save in the same millisecond.
/** @param {string} commonDir @param {unknown} last @param {number} now */
export function configChange(commonDir, last, now) {
  const value = last && typeof last === "object" && "at" in last ? last.at : last;
  const previous = typeof value === "number" && Number.isSafeInteger(value) ? value : null;
  return { scope: "repo", commonDir, previous, at: Math.max(now, previous + 1) };
}

// The values each pull strategy writes, both keys at the same scope.
/** @satisfies {Record<string, Record<string, string>>} */
const STRATEGIES = {
  merge: { "pull.rebase": "false", "pull.ff": "true" },
  rebase: { "pull.rebase": "true", "pull.ff": "true" },
  "ff-only": { "pull.rebase": "false", "pull.ff": "only" },
};

// The dialog's tabs, in order: [id, label].
/** @typedef {"settings" | "output"} TabId */
/** @type {[TabId, string][]} */
export const TABS = [["settings", "Settings"], ["output", "Output"]];

export const INTERVALS = [5, 10, 15, 30, 60];
const DEFAULT_MINUTES = 10;

// The git config keys of each field of the dialog.
/** @typedef {"strategy" | "prune"} GitField */
/** @type {Record<GitField, string[]>} */
const FIELDS = {
  strategy: ["pull.rebase", "pull.ff"],
  prune: ["fetch.prune"],
};

// Git prints and matches key names in lower case.
const KEYS = Object.values(FIELDS).flat();
const PATTERN = `^(${KEYS.map((k) => k.replace(".", "\\.")).join("|")})$`;

// Arguments for `exec("env", …)`: git never waits for a password.
/** @param {string[]} args */
export const gitArgs = (...args) => ["GIT_TERMINAL_PROMPT=0", "git", ...args];

// Every value of the keys in every scope that applies to `checkout`, in the
// order Git reads them. Only the local repository settings can change.
/** @param {string} checkout */
export function readArgs(checkout) {
  return gitArgs("-C", checkout, "config", "--show-origin", "--show-scope", "-z", "--get-regexp", PATTERN);
}

/** @param {string} checkout @param {string} key @param {string | null} value */
export function writeArgs(checkout, key, value) {
  const at = ["-C", checkout, "config", "--local"];
  return gitArgs(...at, ...(value == null ? ["--unset-all", key] : ["--replace-all", key, value]));
}

// --unset-all exits with 5 when the key was not set there, which is no failure.
/** @param {number} code @param {string | null} value */
export const writeFailed = (code, value) => code !== 0 && !(value == null && code === 5);

// Only native Git settings produce [key, value] writes. Null resets a field.
/** @param {Field} field @param {Choices[Field] | null} choice @returns {[string, string | null][]} */
export function fieldWrites(field, choice) {
  if (field === "autofetch" || field === "minutes") return [];
  if (choice == null) return FIELDS[field].map((key) => /** @type {[string, null]} */ ([key, null]));
  if (field === "strategy") return Object.entries(STRATEGIES[/** @type {Choices["strategy"]} */ (choice)]);
  return [[FIELDS[field][0], choice ? "true" : "false"]];
}

// The output of readArgs: { scope, origin, key, value } in git's order, with
// value null for a key written with no "=" (true for a boolean).
/** @param {string | null | undefined} out */
export function parseConfig(out) {
  const parts = (out ?? "").split("\0");
  const entries = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const [scope, origin, item] = parts.slice(i, i + 3);
    const nl = item.indexOf("\n");
    const name = nl < 0 ? item : item.slice(0, nl);
    entries.push({ scope, origin, key: name, value: nl < 0 ? null : item.slice(nl + 1) });
  }
  return entries;
}

// A git boolean: undefined (unset) gives `fallback`, null (no "=") true, and a
// word that is no boolean null.
/** @param {ConfigValue} value @param {boolean} fallback @returns {boolean | null} */
function gitBool(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null) return true;
  const v = value.trim().toLowerCase();
  if (["true", "yes", "on", "1"].includes(v)) return true;
  if (["false", "no", "off", "0", ""].includes(v)) return false;
  return null;
}

// The strategy that pull.rebase and pull.ff make, else null, as for
// pull.rebase=merges or when neither is set and git stops on diverged branches.
/** @param {ConfigValue} rebase @param {ConfigValue} ff @returns {Choices["strategy"] | null} */
export function strategyOf(rebase, ff) {
  if (rebase === undefined && ff === undefined) return null;
  const r = gitBool(rebase, false);
  const f = ff != null && ff.trim().toLowerCase() === "only" ? "only" : gitBool(ff, true);
  if (r === true && f === true) return "rebase";
  if (r === false && f === true) return "merge";
  if (r === false && f === "only") return "ff-only";
  return null;
}

// What the dialog says for a pair that is none of the strategies, else "".
/** @param {ConfigValue} rebase @param {ConfigValue} ff */
export function strategyNote(rebase, ff) {
  const set = [["pull.rebase", rebase], ["pull.ff", ff]].filter(([, v]) => v !== undefined);
  if (strategyOf(rebase, ff) !== null) return "";
  return set.length ? `Other: ${set.map(([k, v]) => `${k}=${v ?? "true"}`).join(", ")}, set outside this window`
    : "Not set: Git pulls only if it can fast-forward, and stops if both sides have commits.";
}

// What a field shows from its keys' values, by key, with undefined for unset.
/** @param {GitField} field @param {Record<string, ConfigValue>} values */
export function fieldValue(field, values) {
  if (field === "strategy") return strategyOf(values["pull.rebase"], values["pull.ff"]);
  return gitBool(values[FIELDS[field][0]], false) === true;
}

const REPO = ["system", "global", "local"];
const EVERY = [...REPO, "worktree", "command"];

// The last entry for `key` among `scopes`, with its place in git's order.
/** @param {ConfigEntry[]} entries @param {string} key @param {string[]} scopes @returns {IndexedEntry | null} */
function last(entries, key, scopes) {
  let found = null;
  entries.forEach((e, index) => {
    if (e.key === key && scopes.includes(e.scope)) found = { ...e, index };
  });
  return found;
}

/** @param {(IndexedEntry | null)[]} list */
const latest = (list) => list.reduce((a, b) => (b && (!a || b.index > a.index) ? b : a), null);

// A repository can inherit settings. A worktree or command can still override them.
/** @param {ConfigEntry[]} entries @param {{autofetch?: boolean, minutes?: number}} [preferences] */
export function settings(entries, preferences) {
  const minutes = preferences?.minutes;
  const hasInterval = Number.isInteger(minutes) && minutes > 0;
  /** @type {Record<string, Setting>} */
  const result = {
    autofetch: { workbench: true, value: preferences?.autofetch === true, overridden: typeof preferences?.autofetch === "boolean" },
    minutes: { workbench: true, value: hasInterval ? minutes : DEFAULT_MINUTES, overridden: hasInterval },
  };
  for (const field of /** @type {GitField[]} */ (Object.keys(FIELDS))) {
    const keys = FIELDS[field];
    const picked = keys.map((k) => last(entries, k, REPO));
    const values = Object.fromEntries(keys.map((k, i) => [k, picked[i] ? picked[i].value : undefined]));
    const inEffect = latest(keys.map((k) => last(entries, k, EVERY)));
    const overridden = keys.some((k) => last(entries, k, ["local"]));
    result[field] = {
      value: fieldValue(field, values),
      values,
      origin: latest(picked),
      overridden,
      winner: inEffect && !REPO.includes(inEffect.scope) ? inEffect : null,
    };
  }
  return result;
}

// Where an entry from readArgs comes from, for the line under its field.
/** @param {ConfigEntry | null | undefined} entry @param {string} homeDir */
export function originLabel(entry, homeDir) {
  if (!entry) return "Not set: the default";
  if (entry.scope === "local") return "Set for this repo";
  if (entry.scope === "worktree") return "Set for this checkout only (worktree config)";
  if (entry.scope === "command") return "Set on git's command line";
  const shown = tilde(entry.origin.replace(/^file:/, ""), homeDir);
  if (entry.scope === "system") return `Set for this computer in ${shown}`;
  return `Set in ${shown}`;
}

// The checkouts that `git worktree list --porcelain` lists, without a bare entry.
/** @param {string} porcelain */
export const checkoutCount = (porcelain) => (porcelain ?? "").split(/\n\s*\n/)
  .filter((block) => /^worktree /m.test(block) && !/^bare$/m.test(block)).length;

// The log's entries, newest first. A line cut short by a write in progress is
// not JSON, and is left out.
/** @param {string | null} text @returns {LogEntry[]} */
export function logEntries(text) {
  const rows = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e && Array.isArray(e.argv)) rows.push(e);
  }
  return rows.reverse();
}

const MAX_SHOWN = 100;

// The entries to show: those of the checkout `path`, or all for null.
/** @param {LogEntry[]} entries @param {string | null} path */
export const shownEntries = (entries, path) => (path ? entries.filter((e) => e.path === path) : entries).slice(0, MAX_SHOWN);

/** @param {string} arg */
const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`);

// The words of a command, without the `env NAME=value` in front.
/** @param {string[]} argv */
function words(argv) {
  let i = argv[0] === "env" ? 1 : 0;
  while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i])) i++;
  return argv.slice(i);
}

// The command as typed in a shell.
/** @param {string[]} argv */
export const commandLine = (argv) => words(argv).map(quote).join(" ");

// The same without the settings that Workbench gives with -c, which hide what ran.
/** @param {string[]} argv */
export function shortCommand(argv) {
  const [git, ...rest] = words(argv);
  while (rest[0] === "-c") rest.splice(0, 2);
  return [git, ...rest].map(quote).join(" ");
}

/** @param {number} ms */
export function duration(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : elapsed(ms);
}

// The command's output as a Markdown code block, with a fence longer than any
// run of backticks in it, or null when it printed nothing.
/** @param {Pick<LogEntry, "stdout" | "stderr">} entry */
export function outputMarkdown({ stdout, stderr }) {
  const text = [stdout, stderr].filter((s) => s?.trim()).map((s) => s.replace(/\s+$/, "")).join("\n");
  if (!text) return null;
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}\n${fence}`;
}

