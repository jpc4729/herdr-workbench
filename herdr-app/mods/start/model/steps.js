// The words of each step: its title, the keys that work on the row with the cursor, and what it loads.
import { baseName } from "../../../shared/paths.js";
import { hasActions, targetsBranch } from "./rows.js";

/** @import { Lists, Repo, Row, StartProps, Step, Target } from "./rows.js" */
/** @import { Subject } from "./branches.js" */
/** @typedef {"profiles" | "continue" | "combine" | "fork" | "summary"} ProfileStep */

// The step the popup opens at, from its props, which main.js explains. A repo outside <root>/projects has no `repo`,
// so only its actions and its clean up can open.
/** @param {StartProps} p @returns {Step} */
export function firstStep(p) {
  if (p?.folder) return p.step === "continue" || p.step === "combine" || p.step === "fork" || p.step === "summary" ? p.step : "profiles";
  if ((p?.step === "actions" || p?.step === "cleanup") && p.path) return p.step;
  if (!p?.repo) return "repos";
  return p.step === "branch" ? "branch" : "checkouts";
}

/** Whether the project's preference chooses the initial account. @param {Step} step @returns {step is "profiles" | "continue" | "combine"} */
export const usesProject = (step) => step === "profiles" || step === "continue" || step === "combine";

/** Whether the rows of a step are accounts, with their usage. @param {Step} step @returns {step is ProfileStep} */
export const listsProfiles = (step) => usesProject(step) || step === "fork" || step === "summary";

/** The branch of the actions step, else its folder's name. @param {Subject} subject */
const subjectLabel = ({ path, branch }) => branch ?? baseName(path);

/** The place of a new session. @param {Target} target */
const targetLabel = (target) => targetsBranch(target) ? target.base ?? (target.existing ? target.branch : `new ${target.branch}`) : target.label;

/** @param {{ step: Step, repo?: Pick<Repo, "key">, session?: StartProps["session"], target?: Target, subject?: Subject }} popup */
export function titleOf({ step, repo, session, target, subject }) {
  /** @param {...string} parts */
  const inRepo = (...parts) => [...repo ? [repo.key.split("/").pop()] : [], ...parts].join(" › ");
  switch (step) {
    case "repos": return "Start in a repo or folder";
    case "providers": return "Connect an account";
    case "checkouts": return repo.key;
    case "branch": return inRepo("New worktree");
    case "continue": return `Continue “${session.title}”`;
    case "fork": return `Fork “${session.title}”`;
    case "summary": return `New session from “${session.title}”`;
    case "combine": return `New session from ${session.title}`;
    case "actions": return inRepo(subjectLabel(subject));
    case "loss": return inRepo(subjectLabel(subject), subject.path ? "Remove" : "Delete");
    case "cleanup": return inRepo("Clean up merged");
    default: return inRepo(targetLabel(target));
  }
}

// The chords that open the actions of a row and that run the cleanup from any of its rows, with their labels.
export const ACTIONS_KEY = { keystroke: "cmd-k", label: "⌘K" }, RUN_KEY = { keystroke: "cmd-enter", label: "⌘↵" };

/** What Enter does with an account. @type {Record<ProfileStep, string>} */
const STARTS = { profiles: "start", combine: "start", summary: "start", fork: "fork", continue: "continue" };

/** What Enter does with a row, or "" for nothing. @param {Step} step @param {Row | undefined} row */
function enterVerb(step, row) {
  if (step === "branch") return "next";
  if (!row || row.off) return "";
  if (row.action === "retry") return "try again";
  if (row.profile && listsProfiles(step)) return STARTS[step];
  if (row.act === "cleanup") return "remove";
  if (row.prune) return row.checked ? "uncheck" : "check";
  return step === "providers" || step === "loss" ? "choose" : row.act ? "run" : "open";
}

/**
 * The keys that do something now, for the footer. `esc` is what Esc does, and `runs`: the clean up has something to remove.
 * @param {{ step: Step, row?: Row, esc: "clear" | "back" | "close", runs?: boolean }} now
 */
export function keyHints({ step, row, esc, runs = false }) {
  const verb = enterVerb(step, row);
  return [
    verb && `↵ ${verb}`,
    row?.repo && `⌃S ${row.repo.pinned ? "unpin" : "pin"}`,
    step === "profiles" && row?.profile && `⌃S ${row.profile.project ? "stop" : "use"} for this project`,
    step === "checkouts" && hasActions(row) && `${ACTIONS_KEY.label} actions`,
    runs && row?.act !== "cleanup" && `${RUN_KEY.label} remove`,
    `Esc ${esc}`,
  ].filter(Boolean);
}

/** @type {Record<keyof Lists, string>} */
const OBJECTS = { repos: "repos", checkouts: "branches", profiles: "accounts", continue: "accounts", fork: "accounts", summary: "accounts", combine: "accounts", actions: "Git state", cleanup: "merged branches" };

/** @param {keyof Lists} step */
export const loadingText = (step) => `Loading the ${OBJECTS[step]}…`;

/** @param {keyof Lists} step */
export const failedText = (step) => `Cannot load the ${OBJECTS[step]}`;
