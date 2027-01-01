// Gives a file or a link to a program outside Herdr.
import { exec } from "herdr";
import { failureOf } from "../../errors.js";
import { onMac } from "../platform.js";

/** `open` of macOS. @param {string[]} args */
export async function openOutside(...args) {
  const result = await exec("/usr/bin/open", args);
  if (result.code !== 0) throw Error(failureOf(result, "macOS did not open it."));
}

/** Shows a file in Finder, or on Linux its folder in the file manager. @param {string} path @param {string} folder */
export async function reveal(path, folder) {
  if (onMac()) return openOutside("-R", path);
  const result = await exec("xdg-open", [folder]);
  if (result.code !== 0) throw Error(failureOf(result, "The file manager did not open."));
}

/** Only on macOS. A link goes alone: its target stays. `trash` prints a line of the log of macOS, and the user needs the sentence in it. @param {string} path */
export async function moveToTrash(path) {
  const { code, stderr } = await exec("/usr/bin/trash", [path]);
  if (code !== 0) throw Error(/ Code=-?\d+ "(.*?)" UserInfo=/s.exec(stderr)?.[1] ?? "macOS did not move it.");
}
