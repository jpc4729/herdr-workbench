// GPUI images are relative to Herdr's own home. Only normal Herdr needs a display copy.
import { appHome, exec } from "herdr";
import { dataHome, helperPath } from "../paths.js";

/** @param {string} kind @param {string} id @param {string} file */
export function picturePath(kind, id, file) {
  const home = appHome();
  return home === dataHome(home) ? `data/${kind}/${id}/${file}` : `workbench-previews/${kind}-${id}-${file}`;
}

/** @param {string} kind @param {string} id @param {string[]} files */
export async function preview(kind, id, files) {
  const home = appHome();
  if (!files.length || home === dataHome(home)) return;
  const result = await exec("python3", ["-I", helperPath(home, "sets"), kind, id, ...files]);
  if (result.code !== 0) throw Error("Cannot load these pictures into Herdr.");
}
