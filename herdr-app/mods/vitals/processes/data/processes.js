// Lists the processes, and sends a signal to one.
import { exec } from "herdr";
import { TIMEOUT } from "../../data/vitals.js";
import { LIST, processes, signalArgs, signalError } from "../model.js";

/** @import { Process } from "../model.js" */

/** Null if nobody can read them. @param {string} core the path of a core that the user chose, or "" */
export async function listProcesses(core) {
  try {
    const { code, stdout } = await exec("/bin/sh", ["-c", LIST], { timeout: TIMEOUT });
    return code === 0 ? processes(stdout, core) : null;
  } catch {
    return null;
  }
}

/** Ask a process to close, or force it. Gives why the signal did not go out, or "". @param {Process} process @param {boolean} force */
export async function endProcess(process, force) {
  try {
    return signalError(await exec("/bin/sh", signalArgs(process, force ? "KILL" : "TERM"), { timeout: TIMEOUT }), process.name);
  } catch {
    return `Cannot tell if ${process.name} was asked to close. Look at the list.`;
  }
}
