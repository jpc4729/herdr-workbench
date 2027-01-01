// The questions to sources.py, which reads the folders of a session and builds the setup.
import { runScript } from "../../../shared/scripts.js";

/** @import { Sources } from "../model.js" */

/** @param {string[]} args */
const output = (...args) => runScript("sources", "sources.py", args, 30_000);

/** @param {{ tool: string, folder: string, pid: number }} session @returns {Promise<Sources>} */
export const readSources = async ({ tool, folder, pid }) => JSON.parse(await output("list", tool, folder, ...pid ? [`${pid}`] : []));

/** @param {string[]} args such as "build" or "off", "flow" */
export const changeSetup = (args) => output(...args);
