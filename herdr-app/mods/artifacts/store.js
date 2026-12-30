// What artifact.py saved: which documents there are, and which ones a session has.
import { unknownNote } from "../../shared/sessions/record.js";
import { savedSets } from "../../shared/saved-sets.js";

/** @import { Shown } from "../../shared/sessions/session.js" */
/** @import { State } from "../../shared/ui/state.js" */
/** @typedef {{ tool: string, profile: string, id: string }} Owner */
/** `name` is the file that the agent wrote: a new save with it replaces the older one. `text` has all words. `owner` is null if the set cannot be read. @typedef {{ id: string, owner: Owner | null, name: string, title: string, text: string, format: boolean }} Artifact */

const SCHEMA = 1;

/** @param {string} id @param {string} json @returns {Artifact} */
export function readArtifact(id, json) {
  /** @type {Artifact} */
  const none = { id, owner: null, name: "", title: "", text: "", format: true };
  /** @type {any} */
  let data;
  try { data = JSON.parse(json); } catch { return none; }
  const { tool, profile, id: session } = data?.session ?? {}, { name, title, text } = data ?? {};
  if (![tool, profile, session].every((value) => value && typeof value === "string")) return none;
  const owner = { tool, profile, id: session };
  if (data.schema !== SCHEMA) return { ...none, owner, format: false };
  return [name, title, text].every((value) => typeof value === "string") && name && title ? { id, owner, name, title, text, format: true } : { ...none, owner };
}

export const SavedArtifacts = savedSets("artifacts", readArtifact);

/** The documents of the shown session, newest first, or why there are none.
 * @param {{ sets: Artifact[] | null, failed: boolean }} saved @param {Pick<Shown, "target" | "work">} shown @returns {{ artifacts: Artifact[], why: State }} */
export function artifactsOf({ sets, failed }, { target, work }) {
  /** @param {string} title @param {string} [text] @param {State["kind"]} [kind] @returns {{ artifacts: Artifact[], why: State }} */
  const none = (title, text, kind) => ({ artifacts: [], why: { title, text, kind } });
  if (!target) return none("No session beside this", "Artifacts shows the documents of a Claude Code or Codex session.");
  if (target.machine) return none(`This session runs on ${target.machine}`, "Artifacts shows only what a session on this computer saved.");
  if (!work || !sets && !failed) return none("Reading the session…", "", "loading");
  if (work.status !== "ok") return { artifacts: [], why: unknownNote(work) };
  if (failed) return none("Cannot read the saved artifacts", "Check the permissions of their folder.", "failed");
  const { tool, profile, id } = work.session;
  const own = sets.filter(({ owner }) => owner && owner.tool === tool && owner.profile === profile && owner.id === id), artifacts = own.filter(({ title }) => title);
  if (artifacts.length) return { artifacts, why: { title: "" } };
  if (own.some(({ format }) => !format)) return none("Cannot read this artifact", "A newer version of Workbench saved it. Install that version to read it.", "failed");
  if (own.length) return none("Cannot read this artifact", "The saved file is damaged. Ask the session to save it again.", "failed");
  return none("No artifacts yet", "The agent makes one when a document helps, or when you ask, such as “make an artifact of the new flow”.");
}
