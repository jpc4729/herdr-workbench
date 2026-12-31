// Reads CPU, RAM and disk, for the bar and the dialog.
import { exceptionMessage } from "../../shared/errors.js";
import { exec } from "herdr";
import { SCRIPT, parse } from "./model.js";

/** @import { Reading } from "./model.js" */

export const TIMEOUT = 5000;

/** The reading, or why there is none. @returns {Promise<{ vitals: Reading | null, error: string }>} */
export async function readVitals() {
  try {
    const { code, stdout, stderr } = await exec("/bin/sh", ["-c", SCRIPT], { timeout: TIMEOUT });
    const vitals = code === 0 ? parse(stdout) : null;
    return { vitals, error: vitals ? "" : stderr.trim().split("\n")[0] || (code === 0 ? "the numbers are incomplete" : `exit ${code}`) };
  } catch (e) {
    return { vitals: null, error: exceptionMessage(e) };
  }
}
