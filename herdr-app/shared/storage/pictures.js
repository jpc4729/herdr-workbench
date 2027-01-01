// A picture of a saved set needs a copy in the home of Herdr, because GPUI shows a picture only from there.
import { runScript } from "../scripts.js";

/** @param {string} kind @param {string} id @param {string[]} files */
export async function copyPictures(kind, id, files) {
  if (files.length) await runScript("artifacts", "preview.py", [kind, id, ...files]);
}
