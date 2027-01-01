// A note on its way to the Trash: the question, then the move. Each window has a rail, and the rail of each one gets the answer.
import { notify, panes, run } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { checkNote } from "../../../shared/notes/folder.js";
import { askFirst } from "../../../shared/window/ask.js";
import { shortName } from "../../../shared/words.js";
import { isDirty, setGlobal } from "../../../shared/window/files/editors.js";
import { EDITOR, fileKey } from "../../../shared/window/files/key.js";
import { moveToTrash } from "../../../shared/window/files/outside.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { Note } from "../data/notes.js" */

/** The command that moves a note to the Trash, with `:` and its path. */
export const TRASH = "trash-note";

/** As the Explorer asks. Only unsaved edits cannot come back. @param {Note} note */
export function askTrash({ path, title }) {
  const edits = isDirty(fileKey(path));
  askFirst({
    title: `Move “${shortName(title)}” to the Trash?`, detail: "You can put it back from the Trash.", lines: edits ? ["It has unsaved edits"] : [],
    verb: "Move to Trash", destructive: edits, command: { name: `workbench-notes.${TRASH}:${path}` },
  });
}

/** The copy of each window gets the command. @type {Set<string>} */
const moving = new Set();

/** @param {string} path @param {AsyncContext} cx */
export function trashNote(path, cx) {
  if (moving.has(path)) return;
  moving.add(path);
  cx.spawn(async () => {
    try {
      await checkNote(path);
      await moveToTrash(path);
      // The next character in its tab would make the note again. A tab with unsaved edits has the last copy of them.
      if (!isDirty(fileKey(path))) {
        for (const { pane, mod, name } of panes()) if (mod === EDITOR && name === fileKey(path)) run("pane.close", { pane });
        setGlobal(fileKey(path), null);
      }
    } catch (e) {
      notify({ level: "error", title: "Cannot move this note to the Trash", body: errorMessage(e) });
    }
    moving.delete(path);
  });
}
