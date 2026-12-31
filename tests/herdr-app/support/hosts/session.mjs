// What the reader says of a session, for the tests of the panels. The times are minutes after 10:00.
const T = new Date(2026, 0, 2, 10, 0).getTime(), ROOT = "/repo";
/** The time `n` minutes after 10:00. */
export const at = (n) => T + n * 60_000;

/** An edit. A `checkout` of null is a file outside of all of them, with its whole path. */
export const edited = (path, last, added = 40, removed = 0, checkout = ROOT) => ({ path: checkout ? `${checkout}/${path}` : path, checkout, added, removed, edits: 1, last: at(last) });
export const agent = (type, start, end = start + 1, state = "done") => ({ id: `${type}-${start}`, type, name: "", model: "", recorded: true, runs: [{ id: `run-${type}-${start}`, start: at(start), end: end === null ? null : at(end), state, report: "" }] });
/** A command. */
export const step = (start, end) => ({ id: `step-${start}`, agent: "", kind: "command", at: at(start), end: end === null ? null : at(end), state: end === null ? "running" : "done", text: "ls", cwd: ROOT, folder: ROOT, exit: end === null ? null : 0, test: false, masked: false });
export function work({ files = [edited("a.js", 10)], agents = [], steps = [] } = {}) {
  const sums = new Map();
  for (const file of files) {
    const sum = sums.get(file.checkout) ?? { path: file.checkout, files: 0, added: 0, removed: 0, last: 0 };
    sums.set(file.checkout, { ...sum, files: sum.files + 1, added: sum.added + file.added, removed: sum.removed + file.removed, last: Math.max(sum.last, file.last) });
  }
  return { status: "ok", session: { id: "s", tool: "claude", profile: "claude-default", start: at(0), end: at(59) }, steps, files, agents,
    checkouts: [...sums.values()].sort((a, b) => b.last - a.last), cut: { steps: 0, files: 0, agents: 0 } };
}
