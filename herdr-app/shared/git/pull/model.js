// What GitHub says of the pull request of a branch. read.js reads it, and the Git panel shows it.
import { total } from "../../words.js";

/** @import { Target } from "./list.js" */
/** `url`: its page, or null. @typedef {{ name: string, url: string | null }} FailedCheck */
/** `failed` has the first failed checks, and `more` counts the others. @typedef {{ text: string, failed: FailedCheck[], more: number }} Ci */
/** @typedef {{ state: "open", repo: string, number: number, title: string, commit: string, ci: Ci }} Open */
/** `unknown` says why nobody can tell. @typedef {{ state: "unknown", text: string }} Unknown */
/** `none`: no open pull request, or no branch on GitHub. @typedef {{ state: "reading" | "none" } | Unknown | Open} Pull */

/** The fields of `gh pr list` that `openPull` needs. */
export const FIELDS = "number,title,state,headRefName,headRefOid,isCrossRepository,statusCheckRollup";
/** The most failed checks that a panel names. */
export const MAX_FAILED = 5;
const LONGEST = 160; // characters of a name or title

/** @type {Pull} */
export const READING = { state: "reading" };
/** @type {Pull} */
export const NONE = { state: "none" };

// As `gh pr checks` sorts them. What is in no list still runs.
const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];

/** A check run, or a commit status, which has a `context`, a `state` and a `targetUrl`. @typedef {{ name?: string, workflowName?: string, status?: string, conclusion?: string, detailsUrl?: string, context?: string, state?: string, targetUrl?: string }} Check */
/** @param {Check} check */
const outcome = ({ status, conclusion, state }) => state ?? (status === "COMPLETED" ? conclusion : status) ?? "";

/** A text of GitHub on one line, not too long, and with no signs that control or turn the text. @param {unknown} text */
function oneLine(text) {
  const signs = [...String(text ?? "").replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim()];
  return signs.length > LONGEST ? `${signs.slice(0, LONGEST - 1).join("")}…` : signs.join("");
}

/** @param {Check} check @returns {FailedCheck} */
function failedCheck({ workflowName, name, context, detailsUrl, targetUrl }) {
  const url = detailsUrl ?? targetUrl;
  return {
    name: [workflowName, name ?? context].map(oneLine).filter(Boolean).join(" / ") || "A check with no name",
    url: typeof url === "string" && /^https:\/\/[^\s\p{Cc}]+$/u.test(url) ? url : null,
  };
}

/** @param {Check[]} all @returns {Ci} */
function ciOf(all) {
  // A newer run of the same check cancels the older one, and both stay in the list.
  const checks = all.filter((check) => outcome(check) !== "CANCELLED"
    || !all.some((other) => outcome(other) !== "CANCELLED" && other.name === check.name && other.workflowName === check.workflowName));
  const failed = checks.filter((check) => FAILED.includes(outcome(check)));
  const text = !checks.length ? "No CI checks" : failed.length ? `CI: ${failed.length} of ${total(checks.length, "check")} failed`
    : checks.every((check) => PASSED.includes(outcome(check))) ? "CI passed" : "CI is running";
  return { text, failed: failed.slice(0, MAX_FAILED).map(failedCheck), more: Math.max(0, failed.length - MAX_FAILED) };
}

/** The newest open pull request of the branch, never one of a fork. @param {string} json @param {Target} target @returns {Pull} */
export function openPull(json, { repo, head }) {
  const [pull] = JSON.parse(json).filter((/** @type {any} */ pull) => pull.state === "OPEN" && pull.isCrossRepository === false && pull.headRefName === head)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => b.number - a.number);
  if (!pull) return NONE;
  // The number goes into a URL.
  if (!Number.isSafeInteger(pull.number) || !/^[0-9a-f]{40,64}$/.test(pull.headRefOid)) return failedPull(0, "");
  return { state: "open", repo, number: pull.number, title: oneLine(pull.title), commit: pull.headRefOid, ci: ciOf(pull.statusCheckRollup ?? []) };
}

/** Why there is no answer. The words of `gh` can have private data, so they do not show. @param {number} code @param {string} error @returns {Unknown} */
export function failedPull(code, error) {
  /** @param {string} text @returns {Unknown} */
  const unknown = (text) => ({ state: "unknown", text });
  if (/cannot run gh:/.test(error)) return unknown("GitHub CLI (gh) is not installed");
  if (code === 4 || /HTTP 401/.test(error)) return unknown("Not signed in to GitHub. Run gh auth login");
  if (/^Post "|error connecting to|took longer than/m.test(error)) return unknown("GitHub cannot be reached");
  return unknown("GitHub did not give the pull requests of this repo");
}

/** @param {Open} pull */
export const pullUrl = ({ repo, number }) => `https://github.com/${repo}/pull/${number}`;
