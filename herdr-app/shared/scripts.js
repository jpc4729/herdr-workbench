// Runs a Python program of a mod or of a skill.
import { appHome, exec } from "herdr";
import { failureOf } from "./errors.js";
import { PYTHON, scriptPath } from "./paths.js";

/** What it prints, or an error with its reason. @param {string} path @param {string[]} args @param {number} [timeout] */
export async function runPython(path, args, timeout) {
  const result = await exec(PYTHON, ["-ISB", path, ...args], { timeout });
  if (result.code !== 0) throw Error(failureOf(result, "The program ended with an error and gave no reason."));
  return result.stdout;
}

/** @param {string} mod @param {string} file @param {string[]} args @param {number} [timeout] */
export const runScript = (mod, file, args, timeout) => runPython(scriptPath(appHome(), mod, file), args, timeout);
