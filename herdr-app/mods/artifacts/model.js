// The documents of a session: what artifact.py saved of each, which ones a session has, and the look that a page gets.
import { unknownNote } from "../../shared/sessions/record.js";

/** @import { Color } from "gpui-kit" */
/** @import { Shown } from "../../shared/sessions/session.js" */
/** @import { State } from "../../shared/ui/layout/state.js" */
/** @import { Owner } from "../../shared/sessions/record.js" */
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

/** Its WebKit draws the pages. @type {State} */
export const NEEDS_MAC = { title: "Artifacts need macOS", text: "It draws the pages." };

/** Why no document shows, or null. `own` is what the session saved, the newest first. `failed` says that the folder cannot be read, and `incomplete` that a set in it cannot.
 * @param {{ own: Artifact[], failed: boolean, incomplete: boolean, loading: boolean }} saved @param {Pick<Shown, "target" | "work">} shown @returns {State | null} */
export function nothing({ own, failed, incomplete, loading }, { target, work }) {
  if (!target) return { title: "No session beside this", text: "Artifacts shows the documents of a Claude Code or Codex session." };
  if (target.machine) return { title: `This session runs on ${target.machine}`, text: "Artifacts shows only what a session on this computer saved." };
  if (!work || loading && !failed) return { title: "Reading the session…", kind: "loading" };
  if (work.status !== "ok") return unknownNote(work);
  if (failed || incomplete && !own.length) return { title: `Cannot read ${failed ? "the" : "some"} saved artifacts`, text: "Check the permissions of their folder.", kind: "failed" };
  if (!own.length) return { title: "No artifacts yet", text: "The agent makes one when a document helps, or when you ask, such as “make an artifact of the new flow”." };
  return own.some(({ title }) => title) ? null : {
    title: "Cannot read this artifact", kind: "failed",
    text: own.every(({ format }) => format) ? "The saved file is damaged. Ask the session to save it again." : "A newer version of Workbench saved it. Install that version to read it.",
  };
}

/** The font, the size and the colors of the terminal, as artifact.py wants them. @param {Record<string, Color>} t @param {Record<string, unknown>} settings of the window @param {number} zoom */
export const lookOf = (t, { font_family: font, font_size: size, terminal_line_height: line }, zoom) => JSON.stringify({
  // Two pixels for each point of a Retina display, and more if the window is enlarged.
  font, size, line, scale: Math.min(6, 2 * zoom),
  colors: {
    background: t.background, foreground: t.terminal_foreground ?? t.foreground, muted: t.muted, border: t.border, raised: t.raised, accent: t.accent, green: t.ansi2, red: t.ansi9, yellow: t.ansi3,
  },
});
