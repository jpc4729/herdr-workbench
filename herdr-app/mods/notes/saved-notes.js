// The notes of the folder, newest first, and how one goes to the Trash.
import { exec, notify, panes, readTextFile, run, shared } from "herdr";
import { errorMessage } from "../../shared/errors.js";
import { checkNote, noteTitle, notesFolder } from "../../shared/storage/notes.js";
import { DIRTY, EDITOR, baseName, fileKey, keyPath, setGlobal } from "../../shared/window/files/open.js";

/** @import { AsyncContext } from "gpui-kit" */
/** `words`: what a search looks in. `unsaved`: it has no file yet. @typedef {{ path: string, title: string, at: number, words: string, unsaved?: boolean }} Note */

const dirty = () => /** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {};

/** @param {string} path */
export const hasEdits = (path) => Boolean(dirty()[fileKey(path)]);

// A new note that could not save has only a draft, which its editor shows again.
/** @param {string} folder @param {{ path: string }[]} files @returns {Note[]} */
function unsaved(folder, files) {
  const there = new Set(files.map((file) => file.path));
  return Object.keys(dirty()).flatMap((key) => {
    const path = keyPath(key), name = baseName(path);
    if (key !== fileKey(path) || path !== `${folder}/${name}` || there.has(path)) return [];
    return [{ path, at: Date.now(), title: `${name} (not saved)`, words: name, unsaved: true }];
  });
}

// BSD and GNU stat format file names and timestamps differently. Return each
// full path in JSON so spaces and line breaks survive the listing.
const LIST = `
import json, os, sys
try:
    with os.scandir(sys.argv[1]) as entries:
        rows = [{"path": f.path, "at": f.stat(follow_symlinks=False).st_mtime_ns // 1000000}
                for f in entries if not f.name.startswith(".") and f.name.lower().endswith((".md", ".markdown"))
                and f.is_file(follow_symlinks=False)]
except FileNotFoundError:
    rows = []
print(json.dumps(rows))
`;

/** @returns {Promise<Note[]>} */
export async function readNotes() {
  const folder = notesFolder();
  await checkNote();
  const { code, stdout } = await exec("python3", ["-IS", "-c", LIST, folder]);
  if (code !== 0) throw Error("Python could not list the notes folder.");
  /** @type {{ path: string, at: number }[]} */
  const files = JSON.parse(stdout);
  files.sort((a, b) => b.at - a.at || (a.path < b.path ? 1 : -1));
  const notes = await Promise.all(files.map(async ({ path, at }) => {
    const text = await readTextFile(path).catch(/** @returns {string} */ () => "") ?? "", name = baseName(path);
    return { path, at, title: noteTitle(text) || name, words: `${name}\n${text}` };
  }));
  return [...unsaved(folder, files), ...notes];
}

/** The notes on their way to the Trash. The copy of each window gets the command. @type {Set<string>} */
const trashing = new Set();

/** @param {string} path @param {AsyncContext} cx */
export function trashNote(path, cx) {
  if (trashing.has(path)) return;
  trashing.add(path);
  cx.spawn(async () => {
    try {
      await checkNote(path);
      const { code, stderr } = await exec("/usr/bin/trash", [path]);
      if (code !== 0) throw Error(stderr.trim() || "The Trash did not take it.");
      // The next character in its tab would make the note again. A tab with unsaved edits has the last copy of them.
      if (!hasEdits(path)) {
        for (const { pane, mod, name } of panes()) if (mod === EDITOR && name === fileKey(path)) run("pane.close", { pane });
        setGlobal(fileKey(path), null);
      }
    } catch (e) {
      notify({ level: "error", title: "Cannot move this note to the Trash", body: errorMessage(e) });
    }
    trashing.delete(path);
  });
}
