// The commands that list and end processes, on macOS and Linux, and what their output says.
import { baseName } from "../../../shared/paths.js";
import { parts } from "../model.js";

/** @import { Reading } from "../model.js" */

/** `start` and `comm` are as `ps` gives them, and `state` too. `cpu` is the share of one core in percent, and `memory` is in bytes. @typedef {{ pid: number, parent: number, uid: number, state: string, cpu: number, memory: number, start: string, comm: string, name: string, block: Block | null }} Process */
/** Why the user cannot end a process here, in a word and in a sentence. @typedef {{ short: string, why: string }} Block */
/** @typedef {"cpu" | "memory"} Sort */

// A program can hide the real `ps` in the user's own folders.
// UTF-8 keeps a name such as Café whole. A system without this locale uses C, with the same numbers and dates.
const SET = "export LC_ALL=C.UTF-8 PATH=/usr/bin:/bin; ";

// The user, this shell, and all processes. Only the names of the programs: an argument can be a key.
export const LIST = `${SET}id -u; echo $$; ps -axwwo pid=,ppid=,uid=,state=,pcpu=,rss=,lstart=,comm=`;

// The system can give the ID of an ended process to another one. So the signal goes out only if the
// process still has the same user, start time and program as in the list.
const SIGNAL = `${SET}set -f; now=$(ps -wwo uid=,lstart=,comm= -p "$1"); [ -n "$now" ] || exit 3; [ "$(printf '%s ' $now)" = "$2 " ] || exit 4; kill -s "$3" "$1"`;

/** What SIGNAL compares: the shell splits only at these spaces. @param {Process} process */
const identity = ({ uid, start, comm }) => `${uid} ${start} ${comm}`.trim().split(/[ \t]+/).join(" ");

/** The arguments of /bin/sh that end a process. @param {Process} process @param {"TERM" | "KILL"} signal */
export const signalArgs = (process, signal) => ["-c", SIGNAL, "sh", `${process.pid}`, identity(process), signal];

/** Why the signal did not go out, or "". @param {{ code: number, stderr: string }} result @param {string} name */
export function signalError({ code }, name) {
  if (code === 0) return "";
  if (code === 3) return `${name} has already ended.`;
  if (code === 4) return `Another program has this process ID now, so nothing was ended.`;
  return `The system did not let you end ${name}.`;
}

/** A process that starts another program in its place is another one. @param {Process} process */
export const keyOf = (process) => `${process.pid} ${identity(process)}`;

const LINE = /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\d+(?:\.\d+)?)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*\S)\s*$/;
const HERDR = /^-?(?:herdr|hc)(?:-[\w-]*)?$/i;
const SESSION = /^(?:loginwindow|systemd|launchd)$/;

/** @satisfies {Record<string, Block>} */
const BLOCKS = {
  system: { short: "System", why: "The system needs it." },
  herdr: { short: "Herdr", why: "Herdr needs it. To stop Herdr, quit the app." },
  other: { short: "Other user", why: "It belongs to another user." },
  session: { short: "Sign-in", why: "It keeps you signed in." },
};

/** @param {string} comm */
const nameOf = (comm) => baseName(comm).replace(/[\p{Cc}\p{Cf}]/gu, " ").trim() || "Unknown";

/** What needs the process, or null. `above` are the processes that this list runs in. @param {Omit<Process, "block">} process @param {number} user @param {Set<number>} above @param {string} core the path of a core that the user chose */
function blockOf({ pid, uid, comm, name }, user, above, core) {
  if (pid <= 1) return BLOCKS.system;
  if (above.has(pid) || HERDR.test(name) || /\/Herdr[^/]*\.app\//.test(comm) || core && comm === core) return BLOCKS.herdr;
  if (uid !== user) return BLOCKS.other;
  if (SESSION.test(name)) return BLOCKS.session;
  return null;
}

/** The processes of the output of LIST, or null if it is not as expected. @param {string} stdout @param {string} [core] @returns {Process[] | null} */
export function processes(stdout, core = "") {
  const [user, shell, ...lines] = stdout.split("\n");
  if (!/^\d+$/.test(user) || !/^\d+$/.test(shell ?? "")) return null;
  const all = lines.flatMap((line) => {
    const m = LINE.exec(line);
    if (!m) return [];
    return [{ pid: Number(m[1]), parent: Number(m[2]), uid: Number(m[3]), state: m[4], cpu: Number(m[5]), memory: Number(m[6]) * 1024, start: m[7], comm: m[8], name: nameOf(m[8]) }];
  });
  if (!all.length) return null;
  const own = Number(shell), parents = new Map(all.map(({ pid, parent }) => [pid, parent]));
  /** @type {Set<number>} */
  const above = new Set();
  for (let pid = own; pid > 0 && !above.has(pid); pid = parents.get(pid) ?? 0) above.add(pid);
  // The shell and `ps` of this list are gone when it shows. A zombie has ended, and only its parent can remove it.
  return all.filter(({ pid, parent, state }) => pid !== own && parent !== own && !state.startsWith("Z")).map((one) => ({ ...one, block: blockOf(one, Number(user), above, core) }));
}

/** The highest first. @param {Process[]} all @param {Sort} sort @returns {Process[]} */
export const sorted = (all, sort) => [...all].sort((a, b) => b[sort] - a[sort] || a.pid - b.pid);

/** What explains a warning: memory if only the RAM has one. @param {Reading} vitals @returns {Sort} */
export function firstSort(vitals) {
  const warns = parts(vitals).filter(({ warn }) => warn).map(({ key }) => key);
  return warns.includes("ram") && !warns.includes("cpu") ? "memory" : "cpu";
}

/** Whether both show the same rows. @param {Process[] | null} a @param {Process[]} b */
export const sameList = (a, b) => a?.length === b.length && b.every((one, i) => one.pid === a[i].pid && one.start === a[i].start && one.uid === a[i].uid
  && one.comm === a[i].comm && one.block === a[i].block && one.cpu === a[i].cpu && one.memory === a[i].memory);

/** As Activity Monitor gives it. @param {number} bytes */
export function memoryText(bytes) {
  const mb = bytes / 2 ** 20;
  return mb < 1024 ? `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
