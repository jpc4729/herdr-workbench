// A saved report, as checks.py of the report-checks skill writes it, with a part of each kind.
import { at } from "../../../support/hosts/session.mjs";

export const SESSION = { tool: "claude", profile: "claude-default", id: "s" };
export const check = (what, more = {}) => ({ text: what, note: null, failed: false, picture: null, command: null, review: null, ...more });
export const command = (run, more = {}) => ({ text: run, step: "call-1", agent: "", at: at(20), end: at(21), folder: "/repo", here: true, exit: 0, ...more });
export const picture = (more = {}) => ({ image: "1.png", width: 1600, height: 800, at: at(20), source: "/tmp/a.png", ...more });
export const review = (more = {}) => ({ name: "Review it", at: at(30), ready: true, reason: "nothing open", report: "P2 A label was missing. Fixed.", ...more });
export const missing = (what, more = {}) => ({ text: what, why: "It can fail there.", blocks: false, ...more });
export const report = (more = {}) => ({
  schema: 1, at: 1, session: SESSION, repo: null, checkout: null, branch: null, commit: null, rate: 8, verdict: "Ready. Try Safari first.", missing: [missing("Safari")],
  groups: [
    { name: "Orders export", checks: [check("The CSV is right", { picture: picture() }), check("A viewer cannot export", { note: "The address answers 403." })] },
    { name: "Project", checks: [check("All tests pass", { command: command("npm test") }), check("The review is ready", { review: review() })] },
  ], ...more,
});
