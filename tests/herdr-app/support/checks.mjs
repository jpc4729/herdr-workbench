// A session, its agents, its tests and its pull request, for the tests of Checks. The times are minutes after 10:00.
export const T = new Date(2026, 0, 2, 10, 0).getTime(), min = 60_000;
/** The time `n` minutes after 10:00. */
export const at = (n) => T + n * min;
export const ROOT = "/repo";

export const edited = (path, last, added = 40, removed = 0, checkout = ROOT) => ({ path: checkout ? `${checkout}/${path}` : path, checkout, added, removed, edits: 1, last: at(last) });
export const agent = (type, start, end = start + 1, state = "done", more = {}, report = "VERDICT: ready | All checks passed") => ({ id: `${type}-${start}`, type, name: "", model: "", recorded: true, runs: [{ id: `run-${type}-${start}`, start: at(start), end: end === null ? null : at(end), state, report }], ...more });
/** A run of a test by the session. */
export const testRun = (start, exit = 0, more = {}) => ({ id: `test-${start}`, agent: "", kind: "command", at: at(start), end: at(start + 1), state: "done", text: "cargo test", cwd: "/", folder: ROOT, exit, test: true, masked: false, ...more });
export const step = (start, end, kind = "command") => ({ id: `step-${start}`, agent: "", kind, at: at(start), end: end === null ? null : at(end), state: end === null ? "running" : "done", ...kind === "command" ? { text: "ls", cwd: ROOT, folder: ROOT, exit: end === null ? null : 0, test: false, masked: false } : {} });
export function work({ files = [edited("a.js", 10)], agents = [], tests = [], steps = [], cut = {}, checkouts } = {}) {
  const sums = new Map();
  for (const file of files) {
    const sum = sums.get(file.checkout) ?? { path: file.checkout, files: 0, added: 0, removed: 0, last: 0 };
    sums.set(file.checkout, { ...sum, files: sum.files + 1, added: sum.added + file.added, removed: sum.removed + file.removed, last: Math.max(sum.last, file.last) });
  }
  return { status: "ok", session: { id: "s", tool: "claude", profile: "claude-default", start: at(0), end: at(59) }, steps: [...steps, ...tests].sort((a, b) => a.at - b.at), files, agents, tests,
    checkouts: checkouts ?? [...sums.values()].sort((a, b) => b.last - a.last), cut: { steps: 0, files: 0, agents: 0, tests: 0, ...cut } };
}
export const tree = (...files) => ({ root: ROOT, head: "abc", ref: "refs/heads/main", files, nested: [] });
export const changed = (path, when, added = 40, removed = 0) => ({ path, added, removed, changed: at(when) });
export const A = changed("a.js", 10);

export const COMMIT = "1234567".padEnd(40, "0"), OTHER = "89abcde".padEnd(40, "0");
/** A pull request as `gh pr list` gives it. */
export const pull = (more = {}) => ({ number: 142, title: "Fit the invoice table", state: "OPEN", headRefName: "feat/x", headRefOid: COMMIT, isCrossRepository: false, statusCheckRollup: [ran()], ...more });
export const ran = (conclusion = "SUCCESS", name = "test", status = "COMPLETED") => ({ name, workflowName: "CI", status, conclusion });
