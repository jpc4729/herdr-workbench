// Opens a new note in a tab before its file is there: the first character creates it.
import { notify, panes, setShared, shared } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { checkNote, notesFolder } from "../../../shared/notes/folder.js";
import { NEW_NOTE } from "../../../shared/notes/model.js";
import { EDITOR, fileKey } from "../../../shared/window/files/key.js";
import { showFile } from "../../../shared/window/files/open.js";
import { noteFiles } from "../data/notes.js";
import { noteStamp } from "../model.js";

/** @import { AsyncContext } from "gpui-kit" */

// Shared: the last name given to a new note. Its tab and file show it later.
const LAST = "workbench-editor.last-note";

/** The path of a new note. No file, tab or earlier call has it. */
async function newPath() {
  const files = await noteFiles(), stamp = noteStamp(new Date(Date.now()));
  // From here on nothing waits, so two clicks cannot get the same name.
  const last = /** @type {{ stamp: string, number: number } | null} */ (shared(LAST));
  const open = new Set(panes().filter((p) => p.mod === EDITOR).map((p) => p.name));
  let number = last?.stamp === stamp ? last.number + 1 : 1;
  for (;; number++) {
    const name = `${stamp}${number > 1 ? `-${number}` : ""}.md`, path = `${notesFolder()}/${name}`;
    if (files.has(name) || open.has(fileKey(path))) continue;
    setShared(LAST, { stamp, number });
    return path;
  }
}

/** Opens an empty note in a new tab. @param {string | null} space @param {AsyncContext} cx */
export async function openNote(space, cx) {
  /** @type {string} */
  let path;
  try {
    await checkNote();
    path = await newPath();
  } catch (e) {
    notify({ level: "error", title: "Cannot open a new note", body: errorMessage(e) });
    return;
  }
  await showFile({ real: path, on: null, space, name: NEW_NOTE }, cx);
}
