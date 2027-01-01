// Notes are the files in the notes folder of the app.
import { appHome, exec } from "herdr";
import { failureOf } from "../errors.js";

export const notesFolder = () => `${appHome()}/notes`;

/** The folder can be missing on first use. Never follow a link to a different folder or a file outside Workbench, including after the note opened. @param {string} [path] */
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
  const made = await exec("mkdir", ["-p", "-m", "700", notesFolder()]);
  if (made.code !== 0) throw Error(failureOf(made, "Cannot create the notes folder"));
}
