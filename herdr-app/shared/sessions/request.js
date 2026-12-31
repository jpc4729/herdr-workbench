// Requests shared by search, history, Checks, Insights and the terminal tools.
import { appHome, exec, machines } from "herdr";
import { workbenchPath } from "../paths.js";

/** @typedef {{tool: string, profile: string, id: string, name: string, time: number, cwd: string}} Session */
/** @typedef {Session & {terminal: string, state: string, pid: number, terminalPid: number, created: number}} Live */
/** @typedef {Session & {key: string, role: "name" | "user" | "assistant", nameMatch?: boolean, excerpt: string, at: number, count: number, terminal?: string, state?: string, closed?: number, gone?: boolean}} Match */
/** @typedef {Match & {machine: string, sourceKey: string, process: string, anchor?: string, byte?: number, sessionRevision?: string, turn?: string, savedTime?: number}} Hit */

/** @param {string} machine */
export const machineReady = (machine) => machines().some((m) => (m.name ?? "") === machine && m.layout === "ready");

// A machine's exec starts in its own home. Never send the local home path to it.
/** @param {string} machine @param {{op: string} & Record<string, unknown>} input */
export async function request(machine, input) {
  if (!machineReady(machine)) throw new Error("Machine offline.");
  const cmd = machine ? "workbench-search" : workbenchPath(appHome()) + "-search";
  let data;
  try {
    const result = await exec(cmd, [JSON.stringify(input)], {
      on: machine || null, timeout: input.op === "refresh" ? 600_000 : 30_000,
    });
    if (result.code === 0) data = JSON.parse(result.stdout);
  } catch {
    // An exec error may quote the private argument. Never display it.
  }
  if (!data || typeof data !== "object") throw new Error("Session history is unavailable.");
  if (data.error) throw Object.assign(new Error(data.error), { code: data.code });
  return data;
}

// Older helpers and live-only titles remain searchable. A saved session can
// also have a terminal, so check the source identity, not the pane status.
/** @param {Omit<Hit, "excerpt">} [hit] */
export function canAnalyze(hit) {
  if (!hit || typeof hit.machine !== "string" || typeof hit.sourceKey !== "string" || !hit.sourceKey
    || hit.sourceKey.startsWith("live:") || typeof hit.sessionRevision !== "string" || !hit.sessionRevision) return false;
  if (hit.role === "name") return hit.turn === undefined && hit.anchor === undefined && hit.byte === undefined;
  return (hit.role === "user" || hit.role === "assistant")
    && Number.isSafeInteger(hit.at) && hit.at >= 0
    && (hit.byte === undefined || Number.isSafeInteger(hit.byte) && hit.byte >= 0)
    && typeof hit.turn === "string" && hit.turn.length > 0 && typeof hit.anchor === "string" && hit.anchor.length > 0;
}
