// The names of a machine and of an account in Insights.
import { accountName, toolName } from "../../shared/tools.js";

export const ALL = "*"; // the filter for all machines

/** @param {string} name of a machine, "" for this Mac */
export const hostName = (name) => name === ALL ? "All machines" : name || "This Mac";

/** The first account of a tool has no name of its own. @param {string} tool @param {string} id */
export const sourceName = (tool, id) => !id || id === tool || id === `${tool}-default` ? toolName(tool) : accountName(tool, id);
