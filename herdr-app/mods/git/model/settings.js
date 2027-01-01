// The Git settings that the dialog shows: the config that Git prints, joined with the preferences of Workbench, and what a choice writes.
import { tilde } from "../../../shared/paths.js";

/**
 * @typedef {keyof Choices} Field
 * @typedef {{strategy: keyof typeof STRATEGIES, prune: boolean, autofetch: boolean, minutes: number}} Choices
 * @typedef {string | null | undefined} ConfigValue
 * @typedef {ReturnType<typeof parseConfig>[number]} ConfigEntry
 * @typedef {{
 *   value: ReturnType<typeof fieldValue> | number, values?: Record<string, ConfigValue>,
 *   origin?: ConfigEntry | null, overridden: boolean, winner?: ConfigEntry | null, workbench?: boolean
 * }} Setting
 */

/** A sidebar can miss a render between writes. Link stamps so it can detect the gap even when two dialogs save in the same millisecond. @param {string} commonDir @param {unknown} last @param {number} now */
export function configChange(commonDir, last, now) {
  const value = last && typeof last === "object" && "at" in last ? last.at : last;
  const previous = typeof value === "number" && Number.isSafeInteger(value) ? value : null;
  return { scope: "repo", commonDir, previous, at: Math.max(now, previous + 1) };
}

/** The values each pull strategy writes, both keys at the same scope. @satisfies {Record<string, Record<string, string>>} */
const STRATEGIES = {
  merge: { "pull.rebase": "false", "pull.ff": "true" },
  rebase: { "pull.rebase": "true", "pull.ff": "true" },
  "ff-only": { "pull.rebase": "false", "pull.ff": "only" },
};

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

/** Every value of the keys in every scope that applies to `checkout`, in the order Git reads them. Only the local repository settings can change. @param {string} checkout */
export function readArgs(checkout) {
  return ["-C", checkout, "config", "--show-origin", "--show-scope", "-z", "--get-regexp", PATTERN];
}

/** @param {string} checkout @param {string} key @param {string | null} value */
export function writeArgs(checkout, key, value) {
  return ["-C", checkout, "config", "--local", ...(value == null ? ["--unset-all", key] : ["--replace-all", key, value])];
}

/** --unset-all exits with 5 when the key was not set there, which is no failure. @param {number} code @param {string | null} value */
export const writeFailed = (code, value) => code !== 0 && !(value == null && code === 5);

/** Only native Git settings produce [key, value] writes. Null resets a field. @param {Field} field @param {Choices[Field] | null} choice @returns {[string, string | null][]} */
export function fieldWrites(field, choice) {
  if (field === "autofetch" || field === "minutes") return [];
  if (choice == null) return FIELDS[field].map((key) => /** @type {[string, null]} */ ([key, null]));
  if (field === "strategy") return Object.entries(STRATEGIES[/** @type {Choices["strategy"]} */ (choice)]);
  return [[FIELDS[field][0], choice ? "true" : "false"]];
}

/** The output of readArgs: { scope, origin, key, value } in git's order, with value null for a key written with no "=" (true for a boolean). @param {string | null | undefined} out */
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

/** A git boolean: undefined (unset) gives `fallback`, null (no "=") true, and a word that is no boolean null. @param {ConfigValue} value @param {boolean} fallback @returns {boolean | null} */
function gitBool(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null) return true;
  const v = value.trim().toLowerCase();
  if (["true", "yes", "on", "1"].includes(v)) return true;
  if (["false", "no", "off", "0", ""].includes(v)) return false;
  return null;
}

/** The strategy that pull.rebase and pull.ff make, else null, as for pull.rebase=merges or when neither is set and git stops on diverged branches. @param {ConfigValue} rebase @param {ConfigValue} ff @returns {Choices["strategy"] | null} */
function strategyOf(rebase, ff) {
  if (rebase === undefined && ff === undefined) return null;
  const r = gitBool(rebase, false);
  const f = ff != null && ff.trim().toLowerCase() === "only" ? "only" : gitBool(ff, true);
  if (r === true && f === true) return "rebase";
  if (r === false && f === true) return "merge";
  if (r === false && f === "only") return "ff-only";
  return null;
}

/** What the dialog says for a pair that is none of the strategies, else "". @param {ConfigValue} rebase @param {ConfigValue} ff */
export function strategyNote(rebase, ff) {
  const set = [["pull.rebase", rebase], ["pull.ff", ff]].filter(([, v]) => v !== undefined);
  if (strategyOf(rebase, ff) !== null) return "";
  return set.length ? `Other: ${set.map(([k, v]) => `${k}=${v ?? "true"}`).join(", ")}, set outside this window`
    : "Not set: Git pulls only if it can fast-forward, and stops if both sides have commits.";
}

/** What a field shows from its keys' values, by key, with undefined for unset. @param {GitField} field @param {Record<string, ConfigValue>} values */
function fieldValue(field, values) {
  if (field === "strategy") return strategyOf(values["pull.rebase"], values["pull.ff"]);
  return gitBool(values[FIELDS[field][0]], false) === true;
}

const REPO = ["system", "global", "local"];
const EVERY = [...REPO, "worktree", "command"];

/** The last entry of these keys among `scopes`, which is the one that Git uses. @param {ConfigEntry[]} entries @param {string[]} keys @param {string[]} scopes */
const last = (entries, keys, scopes) => entries.findLast((e) => keys.includes(e.key) && scopes.includes(e.scope)) ?? null;

/** A repository can inherit settings. A worktree or command can still override them. @param {ConfigEntry[]} entries @param {{autofetch?: boolean, minutes?: number}} [preferences] */
export function settings(entries, preferences) {
  const minutes = preferences?.minutes;
  const hasInterval = Number.isInteger(minutes) && minutes > 0;
  /** @type {Record<string, Setting>} */
  const result = {
    autofetch: { workbench: true, value: preferences?.autofetch === true, overridden: typeof preferences?.autofetch === "boolean" },
    minutes: { workbench: true, value: hasInterval ? minutes : DEFAULT_MINUTES, overridden: hasInterval },
  };
  for (const field of /** @type {GitField[]} */ (Object.keys(FIELDS))) {
    const keys = FIELDS[field], values = Object.fromEntries(keys.map((key) => [key, last(entries, [key], REPO)?.value])), inEffect = last(entries, keys, EVERY);
    result[field] = {
      value: fieldValue(field, values), values,
      origin: last(entries, keys, REPO),
      overridden: Boolean(last(entries, keys, ["local"])),
      winner: inEffect && !REPO.includes(inEffect.scope) ? inEffect : null,
    };
  }
  return result;
}

/** What to write to a key to have the repo's own value of `entries` again, or null if it had none. @param {ConfigEntry[]} entries @param {string} key */
export function localValue(entries, key) {
  const own = last(entries, [key], ["local"]);
  return own && (own.value ?? "true"); // a key with no "=" is true
}

/** Where an entry from readArgs comes from, for the line under its field. @param {ConfigEntry | null | undefined} entry @param {string} homeDir */
export function originLabel(entry, homeDir) {
  if (!entry) return "Not set: the default";
  if (entry.scope === "local") return "Set for this repo";
  if (entry.scope === "worktree") return "Set for this checkout only (worktree config)";
  if (entry.scope === "command") return "Set on git's command line";
  const shown = tilde(entry.origin.replace(/^file:/, ""), homeDir);
  if (entry.scope === "system") return `Set for this computer in ${shown}`;
  return `Set in ${shown}`;
}
