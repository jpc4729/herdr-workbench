// Notes are the files in the app's notes folder. A new note's tab opens before its file is
// there: the first character creates it. workbench-notes links to this module.
import { appHome, exec, notify, panes, setShared, shared } from "herdr";
import { EDITOR, fileKey, showFile } from "../window/files/open.js";
import { errorMessage } from "../errors.js";

/** @import { AsyncContext } from "gpui-kit" */

export const NEW_NOTE = "New note";
// Shared: the last name given to a new note. Its tab and file show it later.
const LAST = "workbench-editor.last-note";
const TITLE_LIMIT = 80;

export const notesFolder = () => `${appHome()}/notes`;

// The folder can be missing on first use. Never follow a link to a different
// folder or a file outside Workbench, including after the note opened.
/** @param {string} [path] */
export async function checkNote(path) {
  const folder = notesFolder();
  const args = ["!", "-L", folder];
  if (path) {
    const name = path.slice(folder.length + 1);
    if (!path.startsWith(folder + "/") || !name || name === "." || name === ".." || name.includes("/")) {
      throw Error("The note must be directly in the Workbench notes folder.");
    }
    args.push("-a", "!", "-L", path);
  }
  const { code } = await exec("test", args);
  if (code !== 0) throw Error("Workbench cannot use a symbolic link for a note or its folder.");
}

/** Creates the folder, which only its owner can read. */
export async function makeFolder() {
  await checkNote();
  const { code, stderr } = await exec("mkdir", ["-p", "-m", "700", notesFolder()]);
  if (code !== 0) throw Error(stderr.trim() || "Cannot create the notes folder");
}

/** The first line with text, without its `#`. @param {string} text */
export function noteTitle(text) {
  const line = /\S.*/.exec(text)?.[0] ?? "";
  return [...line.replace(/^#+/, "").replace(/\s+/g, " ").trim()].slice(0, TITLE_LIMIT).join("").trim();
}

/** @param {number} value */
const two = (value) => String(value).padStart(2, "0");

/** The path of a new note. No file, tab or earlier call has it. @param {string} folder */
async function newPath(folder) {
  const { stdout } = await exec("ls", ["-A", folder]); // no output without the folder
  const files = new Set(stdout.split("\n"));
  const now = new Date(Date.now());
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-");
  const stamp = `${day}-${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("")}`;
  // From here on nothing waits, so two clicks cannot get the same name.
  const last = /** @type {{ stamp: string, number: number } | null} */ (shared(LAST));
  const open = new Set(panes().filter((p) => p.mod === EDITOR).map((p) => p.name));
  let number = last?.stamp === stamp ? last.number + 1 : 1;
  for (;; number++) {
    const name = `${stamp}${number > 1 ? `-${number}` : ""}.md`, path = `${folder}/${name}`;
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
    path = await newPath(notesFolder());
  } catch (e) {
    notify({ level: "error", title: "Cannot open a new note", body: errorMessage(e) });
    return;
  }
  await showFile({ real: path, on: null, space, name: NEW_NOTE }, cx);
}
