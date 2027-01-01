// What the session reader says of a session, and the small rules for it that the panels share.

/** @import { State } from "../ui/layout/state.js" */
/** @typedef {{ start: number, end: number | null, state: "done" | "running" | "stopped" }} Run */
/** `type` and `name` can be "", and `runs` has the newest 50. @typedef {{ type: string, name: string, runs: Run[] }} Agent */
/** @typedef {{ at: number, end: number | null, state: Run["state"] }} Timed */
/** `names` has each word of its text once, and a path as its parts. @typedef {Timed & { kind: "command", names: string }} Command */
/** Another step than a command is there only while it runs. @typedef {Command | Timed & { kind: "edit" | "tool" }} Step */
/** `last`: when the last edit ended. @typedef {{ path: string, checkout: string | null, last: number }} Edited */
/** @typedef {{ id: string, tool: string, profile: string, start: number | null }} Session */
/** What work.py answers. The last edited files come first. `cut` counts what had no space. @typedef {{ status: "ok", session: Session, steps: Step[], files: Edited[], agents: Agent[], cut: { agents: number, steps: number } }} Work */
/** The newest finished run of a command. `folder` is the real path where it ran, or null if the record does not tell, and `masked` says that its exit code can hide a failure. @typedef {{ id: string, agent: string, at: number, end: number, folder: string | null, exit: number, masked: boolean }} CommandRun */
/** `here`: it ran in the checkout that was asked for. `mixed`: it passed in one folder of it and failed in another one. `later`: a newer run has no result. @typedef {{ status: "ok", session: Session, step: CommandRun | null, here: boolean, mixed: boolean, later: "running" | "stopped" | null }} CommandAnswer */
/** The end of what a command printed, or null if the record does not have it. @typedef {{ status: "ok", session: Session, output: { text: string, cut: boolean } | null }} OutputAnswer */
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
export function checkoutOf({ files }, top) {
  const edited = files.flatMap(({ checkout }) => checkout === null ? [] : [checkout]);
  return top !== null && edited.includes(top) ? top : edited[0] ?? top;
}

/** @typedef {{ tool: string, profile: string, id: string }} Owner */
/** The same ID in another account is a different session. @param {Owner | null} owner @param {Owner} session */
export const belongsTo = (owner, session) => !!owner && owner.tool === session.tool && owner.profile === session.profile && owner.id === session.id;
