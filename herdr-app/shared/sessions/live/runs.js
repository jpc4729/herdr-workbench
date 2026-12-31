// What `herd.py view` knows about the Workbench workers on this computer: what a
// report needs, the owned paths, the time in a state and the workers that exited.
// Herdr gives a mod no finished terminal, and its `status_ms` can be old.
import { appHome, exec, terminals, window } from "herdr";
import { workbenchRoot } from "../../paths.js";

/** @import { Context } from "gpui-kit" */
/** @import { Terminal } from "./agents.js" */
/** `needs`: what the coordinator has to do about the report. @typedef {{ parent: string | null, labels: Record<string, string>, state: string, exit_code: number | null, status: string | null, status_ms: number | null, released?: boolean, needs?: "verify" | "answer" | "job" | "report" | null, report?: string | null, owns?: string[] }} Worker */
/** By terminal address. @typedef {Map<string, Worker>} Workers */
/** `key`: the workers that the last read was for. `out`: what it gave, and null after a failure. @typedef {{ task?: import("gpui-kit").Task, key: string, at: number, out: string | null, failed?: boolean, workers: Workers }} Store */

// herd.py ends a silent hc after 15 s, so it needs more time than that, or its hc stays behind.
const TICK = 1000, EVERY = 30_000, TIMEOUT = 20_000;

// All mods share one VM, so one process serves each copy of Spaces and Agents.
/** @type {Store} */
const store = (/** @type {any} */ (globalThis))[Symbol.for("workbench.runs.v1")] ??= { key: "[]", at: 0, out: null, workers: new Map() };

/** The last facts, empty when herd.py gave none. */
export const workers = () => store.workers;

// An `ack` or a removed terminal changes nothing here, so EVERY covers those.
const stateKey = () => JSON.stringify((/** @type {Terminal[]} */ (terminals()))
  .filter((t) => t.state === "live" && !t.machine && t.labels?.herd)
  .map((t) => [t.address, t.status, t.turn, t.labels]));

/** @param {string} out @returns {Workers} */
function parse(out) {
  const found = JSON.parse(out).workers;
  if (!found || typeof found !== "object") throw Error("herd.py gave no workers");
  return new Map(Object.entries(found));
}

async function read() {
  const root = workbenchRoot(appHome());
  try {
    const { code, stdout } = await exec("env", [`WORKBENCH_MAIN_CONFIG=${root}/config`,
      "python3", "-I", `${root}/skills/workbench/scripts/herd.py`, "view"], { timeout: TIMEOUT });
    if (code === 0) return { out: stdout, workers: parse(stdout) };
  } catch {}
  return { out: /** @type {null} */ (null), workers: new Map() }; // the rows then show only what Herdr reports
}

/** @param {Context} cx */
function refresh(cx) {
  if (store.task && !store.task.is_done()) return;
  const key = stateKey(), changed = key !== store.key;
  // One read at the start finds a worker that exited before. Its row stays until its
  // coordinator removes the terminal, and after a failed read nobody knows if there is one.
  const first = !store.at && key === "[]";
  const idle = !first && key === "[]" && !store.failed && ![...store.workers.values()].some((w) => w.state === "finished");
  if (!changed && (idle || Date.now() - store.at < EVERY)) return;
  store.at = Date.now();
  store.task = cx.spawn(async () => {
    const result = await read();
    // Only now, so that another copy reads again if this one closed.
    Object.assign(store, { key, at: Date.now(), failed: result.out === null && !first });
    if (result.out !== store.out) Object.assign(store, result);
  });
}

/** Keep the facts fresh while this copy lives, and draw it again when they change. @param {Context} cx */
export function followRuns(cx) {
  let drawn = store.workers;
  cx.timer.every(TICK, (cx) => {
    if (!window()?.visible) return;
    refresh(cx);
    if (drawn === store.workers) return;
    drawn = store.workers;
    cx.notify();
  });
}
