// Starts scripts/listen.py, which starts the listener on this Mac. The card and the listener talk through the files of a folder: see scripts/listen.swift.
import { exists } from "fs/promises";
import { appHome, readTextFile, writeTextFile } from "herdr";
import { workbenchRoot } from "../../../shared/paths.js";
import { runScript } from "../../../shared/scripts.js";

/** @import { Live } from "../model.js" */

const LONGEST = 600_000; // ms

const cache = () => `${workbenchRoot(appHome())}/cache/voice`;

/** The folder of a recording. @param {string} id */
export const folderOf = (id) => `${cache()}/${id}`;

/** Listen until the user is done. It gives the final state. @param {string} id @param {string} language @returns {Promise<Live>} */
export const listen = async (id, language) => JSON.parse(await runScript("voice", "listen.py", [cache(), id, language], LONGEST));

/** The JSON of what the user said until now, or null before the start. @param {string} folder */
export const readLive = (folder) => readTextFile(`${folder}/live.json`).catch(/** @returns {null} */ () => null);

/** A file of this name tells the program what to do, also before it starts. @param {string} folder @param {string} name */
export async function tell(folder, name) {
  const path = `${folder}/${name}`;
  try { await writeTextFile(path, "", null); }
  catch (e) { if (!await exists(path)) throw e; } // the same answer can be there already
}
