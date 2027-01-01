// The files in the notes folder.
import { exists, readdir } from "fs/promises";
import { readTextFile } from "herdr";
import { checkNote, notesFolder } from "../../../shared/notes/folder.js";
import { noteTitle } from "../../../shared/notes/model.js";
import { runScript } from "../../../shared/scripts.js";
import { baseName } from "../../../shared/paths.js";

/** @typedef {{ path: string, at: number }} NoteFile */
/** `words`: what a search looks in. `unsaved`: it has no file yet. `unreadable`: it has one, and no text from it. @typedef {NoteFile & { title: string, words: string, unsaved?: boolean, unreadable?: boolean }} Note */

/** The names in the folder, none without it. */
export const noteFiles = async () => new Set(await exists(notesFolder()) ? await readdir(notesFolder()) : []);

/** Newest first. @returns {Promise<NoteFile[]>} */
export async function listNotes() {
  await checkNote();
  /** @type {NoteFile[]} */
  const files = JSON.parse(await runScript("notes", "notes.py", [notesFolder()]));
  return files.sort((a, b) => b.at - a.at || (a.path < b.path ? 1 : -1));
}

/** Reads all of these at once. @param {NoteFile[]} files @returns {Promise<Note[]>} */
export const readNotes = (files) => Promise.all(files.map(async ({ path, at }) => {
  const name = baseName(path);
  try {
    const text = await readTextFile(path) ?? "";
    return { path, at, title: noteTitle(text) || name, words: `${name}\n${text}` };
  } catch {
    return { path, at, title: name, words: name, unreadable: true };
  }
}));
