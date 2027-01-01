// What the finder says in place of its rows, and what limits the rows that show.
import { noMatch } from "../../../shared/words.js";

/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Query } from "./query.js" */
/** @import { Found } from "./ripgrep.js" */
/** The last finished text search. @typedef {{ words: string, found: Found[], more: boolean, error: string }} TextSearch */
/** `problem`: why there are no files. `cut`: how many files the list has, if the folder has more. @typedef {{ query: Query, problem: State | null, loading: boolean, searching: boolean, text: TextSearch | null, cut: number }} Facts */

/** @type {State} */
export const NO_FOLDER = { title: "No project folder", text: "Open a terminal in a project folder to find its files." };
const SEARCHING = "Searching…", LOADING = "Loading files…";
/** @param {number} cut */
const tooMany = (cut) => `This folder has too many files. The list has only ${cut} of them.`;

/** Why no row shows. @param {Facts} facts @returns {State} */
export function nothing({ query: { mode, words }, problem, loading, searching, text, cut }) {
  if (problem) return problem;
  if (mode === "text") {
    if (words.length < 2) return { title: "Type at least two letters" };
    if (searching) return { title: SEARCHING, kind: "loading" };
    return text?.error ? { title: "Cannot search the files", text: text.error, kind: "failed" } : { title: noMatch(words) };
  }
  if (loading) return { title: LOADING, kind: "loading" };
  if (!words) return { title: "No open tabs", text: "Type the name of a file." };
  return { title: noMatch(words), text: `${cut ? `${tooMany(cut)} ` : ""}Start with % to look in the text of files.` };
}

/** Below the rows, or "" if they are all. @param {Facts} facts */
export function limitNote({ query: { mode, words }, problem, loading, searching, text, cut }) {
  if (problem) return problem.text;
  if (mode === "text") return searching ? SEARCHING : text?.more ? "At most 100 lines of a file and 500 in all show." : "";
  if (!words) return "";
  return loading ? LOADING : cut ? tooMany(cut) : "";
}
