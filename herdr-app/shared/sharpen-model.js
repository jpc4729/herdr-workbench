// The runs of Sharpen as its panel and the Sharpen button of workbench-notes save and share them.

/** @typedef {{ id: string, name: string, efforts: string[] }} Model */
/** @typedef {{ tool: string, name: string, models: Model[] }} Group */
/** @typedef {{ tool: string, model: string, name: string, effort: string }} Choice */
/** A session by its account and ID. `name` is what its terminal showed. @typedef {{ profile: string, id: string, name: string }} Session */
/** `path` is the common Git folder, the same in each worktree. `root` is the checkout. @typedef {{ path: string, root: string, name: string }} Repo */
/** The scope: what the model gets and which prompts the list shows. @typedef {"session" | "repo" | "global"} Mode */
/** With a `session`, the model gets that, and `repo` only says where the prompt belongs. With neither, the run is Global. An entry from before the modes has none, and one from before the titles has no `title`. @typedef {Choice & { session?: Session | null, repo?: Repo | null, id: string, at: number, prompt: string, state: "queued" | "running" | "done" | "failed", result?: string, note?: string, title?: string, error?: string, unsaved?: boolean }} Entry */

export const RECENT = "workbench-sharpen.recent";
/** The shared value that is new when another mod started or ended a run. */
export const CHANGED = "workbench-sharpen.changed";
/** The tool whose account a run uses, as the user knows it. @type {Record<string, string>} */
const NAMES = { claude: "Claude", codex: "Codex", grok: "Grok", agy: "Antigravity" };
/** @type {Choice} */
const FIRST = { tool: "claude", model: "opus", name: "Opus", effort: "low" };

/** The saved choices, newest first. The first one is the current choice. @param {unknown} saved @returns {Choice[]} */
export function choices(saved) {
  const valid = (Array.isArray(saved) ? saved : [])
    .filter((c) => c && ["tool", "model", "name", "effort"].every((key) => typeof c[key] === "string"));
  return valid.length ? valid : [FIRST];
}

/** @param {{ tool: string }} choice */
export const toolName = ({ tool }) => NAMES[tool] ?? tool;

/** @param {number} at */
export const entryId = (at) => `${at}-${Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, "0")}`;
