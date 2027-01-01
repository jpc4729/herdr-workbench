// The questions to connections.py, which reads the files of the tools and runs their commands. Only a check connects to an MCP server.
import { appHome } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { scriptArgv } from "../../../shared/paths.js";
import { runScript } from "../../../shared/scripts.js";
import { safeText } from "../model/server.js";

export const LONG_WAIT = 200_000; // the script stops a tool after 90 seconds, and reads the files around it

/** For a terminal, where the tool talks with the user. @param {string[]} args */
export const terminalArgv = (...args) => scriptArgv(appHome(), "connections", "connections.py", "terminal", ...args);

/** The answer, or a `Failure`. What the script says itself has no key in it, but an error that nobody expects can quote one. @param {string[]} args @param {number} [timeout] */
export async function ask(args, timeout = 30_000) {
  let said;
  try { said = JSON.parse(await runScript("connections", "connections.py", args, timeout)); }
  catch (cause) { throw Error(safeText(errorMessage(cause)), { cause }); }
  const { error, ...more } = said;
  if (error) throw Object.assign(Error(error), more);
  return said;
}
