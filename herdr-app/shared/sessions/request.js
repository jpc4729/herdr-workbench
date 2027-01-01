// What search.py and work.py of the Accounts mod say of the sessions, on this computer or on another one.
import { appHome, exec, machines } from "herdr";
import { scriptArgv } from "../paths.js";

/** @typedef {{tool: string, profile: string, id: string, name: string, time: number, cwd: string}} Session */
/** @typedef {Session & {terminal: string, state: string, pid: number, terminalPid: number, created: number, label: string}} Live */
/** @typedef {Session & {key: string, role: "name" | "user" | "assistant", nameMatch?: boolean, excerpt: string, at: number, count: number, terminal?: string, state?: string, closed?: number, gone?: boolean}} Match */
/** @typedef {Match & {machine: string, sourceKey: string, process: string, anchor?: string, byte?: number, sessionRevision?: string, turn?: string, savedTime?: number}} Hit */

/** @param {string} machine */
export const machineReady = (machine) => machines().some((m) => (m.name ?? "") === machine && m.layout === "ready");

/** @param {string} machine @param {{op: string} & Record<string, unknown>} input */
export const request = (machine, input) => ask(machine, input, "search.py");

/** The session that each of these terminals has at this moment, and null for one that nothing proves: not a title, and not an old answer. @param {string} machine @param {object[]} live @returns {Promise<({ id: string, profile: string } | null)[]>} */
export async function identify(machine, live) {
  const { live: found } = await request(machine, { op: "identify", live });
  return live.map((_, i) => {
    const { id, profile } = found?.[i] ?? {};
    return typeof id === "string" && id && typeof profile === "string" && profile ? { id, profile } : null;
  });
}

/** What the session of a terminal did. @param {string} machine @param {{live: unknown, output?: string, since?: number}} input */
export const askWork = (machine, input) => ask(machine, input, "work.py");

// Another computer has the programs in the home of its own user. Never send it a path of the home here.
const THERE = 'exec /usr/bin/python3 -ISB "$HOME/.config/herdr-app/mods/workbench-accounts/scripts/$1" "$2"';

/** @param {string} machine @param {{op?: string} & Record<string, unknown>} input @param {string} file the program */
async function ask(machine, input, file) {
  if (!machineReady(machine)) throw new Error("Machine offline.");
  const text = JSON.stringify(input);
  const [cmd, ...args] = machine ? ["sh", "-c", THERE, "sh", file, text] : scriptArgv(appHome(), "accounts", file, text);
  let data;
  try {
    const result = await exec(cmd, args, {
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

/** Whether Insights can show it: a terminal without a saved session has no revision. @param {Omit<Hit, "excerpt">} [hit] */
export const canAnalyze = (hit) => Boolean(hit?.sessionRevision);
