// Short-lived display data. Operations always read directly from Git.
// Store only completed answers. Herdr cancels an unfinished task when its view closes.
/** @import { ExecResult } from "herdr" */
import { exec } from "herdr";
import { gitState, trackArgs } from "./state.js";
import { githubRemote } from "../pull/github.js";

const LIMIT = 128, FRESH = 2000;
/** @typedef {{ at: number, top?: ExecResult, repo?: string | null, refs?: ReturnType<typeof gitState> }} Fact */
/** @type {Map<string, Fact>} */
const facts = (/** @type {any} */ (globalThis))[Symbol.for("workbench.git.facts")] ??= new Map();

// Each read fills only its own entry, even when two start in the same millisecond.
/** @param {string} cwd @param {string | null} on @param {"top" | "repo" | "refs"} kind @param {number} after @param {string} [remote] */
function entry(cwd, on, kind, after, remote = "") {
  const key = JSON.stringify([on, cwd, kind, remote]), at = Date.now(), old = facts.get(key);
  if (old?.[kind] !== undefined && old.at >= after && at >= old.at && at - old.at < FRESH) return old;
  facts.delete(key);
  if (facts.size >= LIMIT) facts.delete(facts.keys().next().value);
  /** @type {Fact} */
  const next = { at };
  facts.set(key, next);
  return next;
}

/** @param {string} cwd @param {string | null} on @param {boolean} [fresh] */
export async function topOf(cwd, on, fresh = false) {
  const fact = entry(cwd, on, "top", fresh ? Infinity : 0);
  if (fact.top) return fact.top;
  const result = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
  if (!result.code) fact.top = result;
  return result;
}

/** @param {string} cwd @param {string | null} on */
export async function checkoutRoot(cwd, on) {
  const top = await topOf(cwd, on).catch(/** @returns {null} */ () => null);
  return top?.code === 0 ? top.stdout.replace(/\n$/, "") : null;
}

/** The GitHub destination for a hint. Never return the actual URL, which can hold credentials.
 * @param {string} cwd @param {string} remote @param {string | null} [on] @param {boolean} [fresh] */
export async function remoteHint(cwd, remote, on = null, fresh = false) {
  const fact = entry(cwd, on, "repo", fresh ? Infinity : 0, remote);
  if (fact.repo !== undefined) return fact.repo;
  /** @type {typeof exec} */
  const run = (command, args, options) => exec(command, args, { ...options, on });
  fact.repo = await githubRemote(run, cwd, remote);
  return fact.repo;
}

/** Only background views may reuse a read that started after their last event.
 * @param {string} cwd @param {string | null} on @param {(args: string[]) => Promise<ExecResult>} git @param {number} [after] */
export async function branchState(cwd, on, git, after = Infinity) {
  const fact = entry(cwd, on, "refs", after);
  if (fact.refs) return fact.refs;
  const head = await git(["symbolic-ref", "-q", "HEAD"]), ref = head.stdout.trim();
  if (head.code !== 1 && (head.code !== 0 || !ref)) return null;
  const track = ref ? await git(trackArgs(ref)) : null;
  if (track && track.code !== 0) return null;
  fact.refs = gitState(ref, track?.stdout ?? "");
  return fact.refs;
}
