// What the session reader says of a session, and the small rules for it that the panels share.

/** @import { State } from "../ui/layout/state.js" */
/** @typedef {{ id: string, start: number, end: number | null, state: "done" | "running" | "stopped", report?: string }} Run */
/** `recorded`: its own steps are in the record. @typedef {{ id: string, type: string, name: string, model: string, recorded: boolean, runs: Run[] }} Agent */
/** `agent` is "" for the main session. @typedef {{ id: string, agent: string, at: number, end: number | null, state: Run["state"] }} Recorded */
/** `cut`: `text` is only its start. @typedef {Recorded & { kind: "prompt", text: string, cut?: boolean, images: number }} Prompt */
/** `more` counts the files that the reply left out. @typedef {Recorded & { kind: "edit", files: { path: string, added: number, removed: number }[], more?: number }} FileEdit */
/** `masked`: the shell hid the exit code. `folder` is the real path where the command ran, or null if the reader cannot tell. @typedef {Recorded & { kind: "command", text: string, cut?: boolean, cwd: string, folder: string | null, exit: number | null, test: boolean, masked: boolean }} Command */
/** @typedef {Recorded & { kind: "image", path: string }} ImageView */
/** @typedef {Recorded & { kind: "tool", name: string, text: string, cut?: boolean, images: number }} ToolCall */
/** @typedef {Prompt | FileEdit | Command | ImageView | ToolCall} Step */
/** `last`: when the last edit ended. @typedef {{ path: string, checkout: string | null, added: number, removed: number, edits: number, last: number }} Edited */
/** All edits in one checkout, or outside of all of them. @typedef {{ path: string | null, files: number, added: number, removed: number, last: number }} Checkout */
/** The reply of `work` in workbench-search. @typedef {{ status: "ok", session: { id: string, tool: string, profile: string, start: number | null, end: number | null }, steps: Step[], files: Edited[], checkouts: Checkout[], agents: Agent[], cut: { steps: number, files: number, agents: number } }} Work */
/** Why there is no reply. @typedef {{ status: "unknown", reason: string }} Unknown */
/** The files of a checkout that changed since the session started. `path` is in the checkout, and `changed` when it changed last. @typedef {{ root: string, files: { path: string, changed: number }[] }} Tree */

/** What a panel says if the reader could not read the session, by the reason. @type {Map<string, State>} */
const NOTES = new Map([
  ["tool", { title: "Only for Claude Code and Codex", text: "Workbench cannot read the sessions of other tools." }],
  ["session", { title: "Session not known yet", text: "Workbench cannot tell which session this terminal shows. A new one has an ID only after its first message." }],
  ["unreadable", { title: "Cannot read the record of this session", kind: "failed" }],
]);
/** @param {Unknown} unknown @returns {State} */
export const unknownNote = ({ reason }) => NOTES.get(reason) ?? { title: "Cannot read this session", text: reason, kind: "failed" };

/** The checkout to compare: the terminal's, unless the session edited only others. @param {Work} work @param {string | null} top the checkout of the terminal's folder */
export function checkoutOf({ checkouts }, top) {
  const edited = checkouts.flatMap(({ path }) => path === null ? [] : [path]);
  return top !== null && edited.includes(top) ? top : edited[0] ?? top;
}

const nameOf = (/** @type {string} */ path) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The files in a checkout that the session changed after `at`, by their paths. A file with no edit in the record counts
 * only if it changed during a command that names it, because another session can work in the same checkout.
 * @param {Work} work @param {Tree | null} tree @param {number} at @returns {string[]}
 */
export function changedAfter({ files, steps }, tree, at) {
  const edited = files.filter(({ checkout, last }) => checkout !== null && last > at).map(({ path }) => path);
  const commands = steps.flatMap((step) => step.kind === "command" && (step.end ?? Infinity) > at ? [step] : []);
  const found = (tree?.files ?? []).filter(({ path, changed }) => changed > at
    && commands.some(({ at: from, end, text }) => from <= changed && changed <= (end ?? Infinity) && text.includes(nameOf(path))));
  return [...new Set([...edited, ...found.map(({ path }) => `${tree.root}/${path}`)])];
}
