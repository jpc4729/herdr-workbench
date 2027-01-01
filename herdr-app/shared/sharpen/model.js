// The runs of Sharpen, and what one can read, for its panel and for the Sharpen button of Notes.
import { TOOL_OF } from "../tools.js";

/** @import { Target } from "../sessions/live/target.js" */

/** @typedef {{ id: string, name: string, efforts: string[] }} Model */
/** @typedef {{ tool: string, models: Model[] }} Group */
/** @typedef {{ tool: string, model: string, name: string, effort: string }} Choice */
/** A session by its account and ID. `name` is what its terminal showed. @typedef {{ profile: string, id: string, name: string }} Session */
/** `path` is the common Git folder, the same in each worktree. `root` is the checkout. @typedef {{ path: string, root: string, name: string }} Repo */
/** With a `session`, the model gets that, and `repo` only says where the prompt belongs. With neither, it gets only the text. `thread` is the ID of the first entry of its thread, which has none itself. An old entry can have no `title`. @typedef {Choice & { thread?: string | null, session?: Session | null, repo?: Repo | null, id: string, at: number, prompt: string, state: "queued" | "running" | "done" | "failed", result?: string, note?: string, title?: string, error?: string, unsaved?: boolean }} Entry */
/** `none`: no agent in the terminal. `new`: no reply yet. `closed`: Sharpen cannot read it, and `reason` says why. `last` is the last prompt of the session, because two sessions can have one name. It is only for the screen. @typedef {{ state: "none" | "looking" | "ready" | "new" | "closed", session: Session | null, reason: string, last: string }} Found */
/** @typedef {{ state: "none" | "looking" | "ready", repo: Repo | null }} FoundRepo */
/** What a run gets beside the text: the session if there is one, else the repo. @typedef {{ session?: Session | null, repo?: Repo | null }} Reads */

export const RECENT = "workbench-sharpen.recent";
/** The shared value that is new when another mod started or ended a run. */
export const CHANGED = "workbench-sharpen.changed";
/** @type {Choice} */
const FIRST = { tool: "claude", model: "opus", name: "Opus", effort: "low" };

/** The saved choices, newest first. The first one is the current choice. @param {unknown} saved @returns {Choice[]} */
export function choices(saved) {
  const valid = (Array.isArray(saved) ? saved : [])
    .filter((c) => c && ["tool", "model", "name", "effort"].every((key) => typeof c[key] === "string"));
  return valid.length ? valid : [FIRST];
}

/** @param {number} at */
export const entryId = (at) => `${at}-${Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, "0")}`;

/** The tools whose sessions sharpen.py reads. */
const READS = ["claude", "codex"];

/** @param {Found["state"]} state @param {string} [reason] @param {Session | null} [session] @param {string} [last] @returns {Found} */
export const found = (state, reason = "", session = null, last = "") => ({ state, session, reason, last });

/** A name that the helper takes, with no cut inside an emoji. @param {string} name */
export const shortLabel = (name) => [...name.replace(/[\x00-\x1f]+/g, " ")].slice(0, 200).join("");

/** What the program alone tells. @param {Target | null} target @returns {Found | null} */
export function known(target) {
  if (!target) return found("none");
  const { machine, program, agent, live: { tool } } = target;
  if (!agent && !TOOL_OF[tool]) return found("none"); // Herdr does not say of each tool that it is an agent
  if (!READS.includes(tool)) return found("closed", `Sharpen cannot read ${program} sessions, only those of Claude Code and Codex.`);
  if (machine) return found("closed", `This session is on ${machine}. Sharpen reads only sessions on this Mac.`);
  return null;
}

/** What the next run gets beside the text: the session if Sharpen can read it, else the repo, else nothing. `without` is the ID of a session that the user left out. `reason`: why it is not the session of the terminal. @param {Found} session @param {FoundRepo} repo @returns {Reads & { looking: boolean, reason: string }} */
export function readsOf({ state, session, reason }, repo, without = "") {
  const left = Boolean(session) && session.id === without;
  // The prompt of a session belongs to a repo too, so wait for it.
  return { session: left ? null : session, repo: repo.repo, looking: state === "looking" || repo.state === "looking", reason: state === "new" || state === "closed" ? reason : "" };
}

/** What a run gets, in full. @param {Reads} reads */
export const contentOf = ({ session, repo }) => session ? `the session “${session.name}”` : repo ? `the instructions, README and file names of ${repo.name}` : "";
