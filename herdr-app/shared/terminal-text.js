// What a program printed for a terminal, as plain text.

// The codes for colors, links and the like, which only a terminal needs.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;

/** @param {string} text */
export const withoutCodes = (text) => text.replace(CODES, "");

/** A progress bar writes over its line, so only the last state counts. @param {string} line */
export const lastState = (line) => line.slice(line.lastIndexOf("\r") + 1).replaceAll("\t", "    ");
