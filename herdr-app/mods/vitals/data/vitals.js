// Reads CPU, RAM and disk, for the bar and the dialog.
import { exec } from "herdr";
import { exceptionMessage, failureOf } from "../../../shared/errors.js";
import { SCRIPT, parse } from "../model.js";

/** @import { Reading } from "../model.js" */

export const TIMEOUT = 5000;

/** The reading, or why there is none. @returns {Promise<{ vitals: Reading | null, error: string }>} */
export async function readVitals() {
  try {
    const read = await exec("/bin/sh", ["-c", SCRIPT], { timeout: TIMEOUT }), vitals = read.code === 0 ? parse(read.stdout) : null;
    return { vitals, error: vitals ? "" : failureOf(read, read.code === 0 ? "the numbers are incomplete" : `exit ${read.code}`) };
  } catch (e) {
    return { vitals: null, error: exceptionMessage(e) };
  }
}
