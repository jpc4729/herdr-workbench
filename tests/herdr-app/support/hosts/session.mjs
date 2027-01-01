// What the reader says of a session, for the tests of the panels. The times are minutes after 10:00.
const T = new Date(2026, 0, 2, 10, 0).getTime(), ROOT = "/repo";
/** The time `n` minutes after 10:00. */
export const at = (n) => T + n * 60_000;

/** Whether a command is the reader, on this computer or on another one. */
export const reads = ([, args]) => Boolean(args.at(-2)?.endsWith("work.py"));
/** An edit. A `checkout` of null is a file outside of all of them, with its whole path. */
export const edited = (path, last, checkout = ROOT) => ({ path: checkout ? `${checkout}/${path}` : path, checkout, last: at(last) });
export const agent = (type, start, end = start + 1, state = "done") => ({ type, name: "", runs: [{ start: at(start), end: end === null ? null : at(end), state }] });
/** A command. */
export const step = (start, end) => ({ kind: "command", at: at(start), end: end === null ? null : at(end), state: end === null ? "running" : "done", names: "ls" });
/** The files come in the order of the answer, the last edited first. */
export function work({ files = [edited("a.js", 10)], agents = [], steps = [] } = {}) {
  const sorted = [...files].sort((a, b) => b.last - a.last);
  return { status: "ok", session: { id: "s", tool: "claude", profile: "claude-default", start: at(0) }, steps, files: sorted, agents,
    cut: { agents: 0, steps: 0 } };
}
