// Runs insights.py, which counts the tokens of the sessions on this Mac.
import { runScript } from "../../../../shared/scripts.js";

/** @import { Report } from "../model/numbers.js" */

const REFRESH_LIMIT = 600_000;

/** @param {string[]} args @param {number} [timeout] */
const helper = async (args, timeout) => JSON.parse(await runScript("prompt-insights", "insights.py", args, timeout));

/** Counts the new sessions. */
export const refresh = () => helper(["refresh"], REFRESH_LIMIT);

/** @param {{ days: number, tool: string }} filter `days` is 0 for all dates @param {string} project or "" for all @returns {Promise<Report>} */
export const readReport = ({ days, tool }, project) =>
  // A project name can start with a dash.
  helper(["report", "--days", String(days), ...(tool ? ["--tool", tool] : []), ...(project ? ["--project=" + project] : [])]);
