// What the row of the pull request says. read-pr.js reads it from GitHub.
import { short } from "./checks.js";

/** @import { Row } from "./checks.js" */
/** @import { Target } from "../repo-spaces/prs.js" */
/** `none` has no open pull request, and `unknown` says why nobody can tell. @typedef {{ state: "reading" | "none" | "unknown", text: string }} Closed */
/** @typedef {{ state: "open", repo: string, number: number, title: string, commit: string, ci: { state: "failed" | "none" | "done", text: string } }} Open */
/** @typedef {Closed | Open} Pull */

/** The fields of `gh pr list` that `openPull` needs. */
export const FIELDS = "number,title,state,headRefName,headRefOid,isCrossRepository,statusCheckRollup";

/** @type {Closed} */
export const READING = { state: "reading", text: "Reading GitHub…" };
/** Detached, deleted on GitHub or of another host. @type {Closed} */
export const NO_BRANCH = { state: "none", text: "This checkout has no branch on GitHub" };
/** @type {Closed} */
const NO_PULL = { state: "none", text: "No open pull request" };

// As `gh pr checks` sorts them. What is in no list still runs.
const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];

/** A check run, or a commit status, which has only a `state`. @typedef {{ name?: string, workflowName?: string, status?: string, conclusion?: string, state?: string }} Check */
/** @param {Check} check */
const outcome = ({ status, conclusion, state }) => state ?? (status === "COMPLETED" ? conclusion : status) ?? "";

/** @param {Check[]} all @returns {Open["ci"]} */
function ciOf(all) {
  // A newer run of the same check cancels the older one, and both stay in the list.
  const checks = all.filter((check) => outcome(check) !== "CANCELLED"
    || !all.some((other) => outcome(other) !== "CANCELLED" && other.name === check.name && other.workflowName === check.workflowName));
  if (!checks.length) return { state: "none", text: "No CI checks" };
  const failed = checks.filter((check) => FAILED.includes(outcome(check))).length;
  if (failed) return { state: "failed", text: `CI failed in ${failed} of ${checks.length} checks` };
  return checks.every((check) => PASSED.includes(outcome(check))) ? { state: "done", text: "CI passed" } : { state: "none", text: "CI is running" };
}

/** The newest open pull request of the branch, never one of a fork. @param {string} json @param {Target} target @returns {Pull} */
export function openPull(json, { repo, head }) {
  const [pull] = JSON.parse(json).filter((/** @type {any} */ pull) => pull.state === "OPEN" && pull.isCrossRepository === false && pull.headRefName === head)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => b.number - a.number);
  if (!pull) return NO_PULL;
  // The number and the commit go into a prompt.
  if (!Number.isSafeInteger(pull.number) || !/^[0-9a-f]{40,64}$/.test(pull.headRefOid)) return failedPull(0, "");
  return { state: "open", repo, number: pull.number, title: short(String(pull.title)), commit: pull.headRefOid, ci: ciOf(pull.statusCheckRollup ?? []) };
}

/** Why there is no answer. The words of `gh` can have private data, so they do not show. @param {number} code @param {string} error @returns {Closed} */
export function failedPull(code, error) {
  /** @param {string} text @returns {Closed} */
  const unknown = (text) => ({ state: "unknown", text });
  if (/cannot run gh:/.test(error)) return unknown("GitHub CLI (gh) is not installed");
  if (code === 4 || /HTTP 401/.test(error)) return unknown("Not signed in to GitHub. Run gh auth login");
  if (/^Post "|error connecting to|took longer than/m.test(error)) return unknown("GitHub cannot be reached");
  return unknown("GitHub did not give the pull requests of this repo");
}

/** @param {Open} pull */
export const pullUrl = ({ repo, number }) => `https://github.com/${repo}/pull/${number}`;

/** @param {Pull} pull @param {string | null} head the commit of the checkout @returns {Row} */
export function pullRow(pull, head) {
  if (pull.state !== "open") return { id: "pr", name: "Pull request", state: pull.state === "unknown" ? "unknown" : "none", text: pull.text, details: [] };
  const { number, title, commit, ci } = pull, row = { id: "pr", name: `PR #${number}` };
  if (commit === head) return { ...row, state: ci.state, text: ci.text, details: [title] };
  return {
    ...row, state: ci.state === "failed" ? "failed" : "old", text: `${ci.text}, ${ci.state === "done" ? "but " : ""}on another commit`,
    details: [title, `The PR is at ${commit.slice(0, 7)}, and this checkout is at ${head?.slice(0, 7) ?? "no commit"}.`],
  };
}
