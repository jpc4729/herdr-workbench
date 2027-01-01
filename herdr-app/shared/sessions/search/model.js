// The rules of a search in the sessions: how it sorts, what makes two sessions the same, and what it finds with no history.
import { projects } from "../../paths.js";

/** @import { Hit, Live, Session } from "../request.js" */
/** @typedef {{at: number, role: string, text: string}} Message */
/** @typedef {{offset: number, byte: number, reverse: boolean}} Cursor */
/** @typedef {{hit: Hit, messages: Message[], prompts: boolean, cursor?: Cursor, prev?: Cursor, next?: Cursor, loading: boolean, acting: boolean, error: string}} Detail */

// Shared: the sessions that closed on this computer in the last days. Spaces writes them.
export const CLOSED_KEY = "workbench-spaces.closed";
export const SORTS = new Map([["best", "Best match"], ["recent", "Most recent"], ["oldest", "Oldest"], ["name", "Name"]]);
// Of the list of recent sessions, which has only those that are not open.
export const RECENT_SORTS = new Map([["closed", "Last closed"], ["best", "Best match"], ["name", "Name"]]);
/** @param {string} current @param {Map<string, string>} [sorts] */
export function nextSort(current, sorts = SORTS) {
  const order = [...sorts.keys()];
  return order[(order.indexOf(current) + 1) % order.length];
}

// The filter for the sessions in `folder`, a path or the key of a repo.
/** @param {string} folder @param {string} appDir */
export function folderFilter(folder, appDir) {
  const src = projects(appDir);
  const part = `${folder.startsWith(src) ? folder.slice(src.length) : folder}/`;
  return `repo:${/\s/.test(part) ? `"${part}"` : part} `;
}

// When a session closed, else its last message. It can go on elsewhere after its terminal closed.
/** @param {Hit} hit */
export const lastOpen = (hit) => Math.max(hit.closed ?? 0, hit.time);

/** @param {Hit} hit */
const rank = (hit) => hit.nameMatch || hit.role === "name" ? 0 : hit.role === "user" ? 1 : 2;

export const totals = () => ({ all: 0, running: 0, blocked: 0, completed: 0, idle: 0 });
/** @typedef {keyof ReturnType<typeof totals>} Status */

export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Only send a known resume ID. A prompt or a different tool's arguments
// must never be part of a lookup. Codex's argv alone cannot prove its home.
/** @param {string} tool @param {{pid?: number, name?: string, argv?: string[]}} fg */
export function resumed(tool, fg) {
  const flags = { codex: ["resume"], agy: ["--conversation"], grok: ["--resume", "-r"] }[tool];
  const args = fg?.argv;
  if (!Array.isArray(flags) || !fg.pid || (fg.name && fg.name !== tool) || args?.[0]?.split("/").pop() !== tool) return "";
  if (args.includes("--fork-session")) return ""; // That ID is of the original.
  const i = args.findIndex((arg) => arg === "--" || flags.includes(arg));
  const id = i >= 0 && args[i] !== "--" ? args[i + 1] : "";
  return UUID.test(id) ? id : "";
}

/** @param {Live} s */
export const processKey = (s) => s && JSON.stringify([s.tool, s.terminal, s.pid, s.terminalPid, s.created, s.cwd, s.id, s.pid ? null : [s.time, s.name]]);

// A new title alone waits for the running query, so frequent changes cannot starve it.
/** @param {Live[]} live */
export const statusKey = (live) => JSON.stringify(live.map((s) => [processKey(s), s.state]));

/** @param {Hit} hit @param {Session} target */
export const sameSession = (hit, target) => target && target.tool === hit.tool && (!hit.profile || target.profile === hit.profile) && target.id === hit.id;

/** @param {string} a @param {string} b */
const compare = (a, b) => a === b ? 0 : a < b ? -1 : 1;
// The helper sorts names with to_ascii_lowercase, so fold only ASCII here too.
/** @param {string} name */
const lower = (name) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** @param {string} sort @param {Hit} a @param {Hit} b */
export function order(sort, a, b) {
  const first = sort === "name" ? compare(lower(a.name), lower(b.name))
    : sort === "best" ? rank(a) - rank(b) : sort === "closed" ? lastOpen(b) - lastOpen(a) : 0;
  return first || (sort === "oldest" ? a.time - b.time : b.time - a.time)
    || compare(a.sourceKey, b.sourceKey) || compare(a.machine, b.machine);
}

// While the history cannot be read, the titles of the open sessions are still known. A filter such as "tool:" needs the history.
/** @param {Live[]} live @param {string} machine @param {string} query @returns {Hit[]} */
export function openHits(live, machine, query) {
  const words = lower(query.replaceAll('"', "")).split(/\s+/).filter(Boolean);
  if (words.some((word) => /^-?\w+:/.test(word))) return [];
  return live.filter(({ name }) => words.every((word) => lower(name).includes(word))).map((s) => {
    const { terminal, tool, name, cwd, time, state } = s, sourceKey = `live:${terminal}`;
    // Without an ID, a jump to it needs no history either.
    return { key: JSON.stringify([machine, sourceKey]), sourceKey, machine, terminal, tool, name, cwd, time, state, id: "", profile: "", role: "name", excerpt: "", at: 0, count: 0, process: processKey(s) };
  });
}
