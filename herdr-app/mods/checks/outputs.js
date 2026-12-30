// What the commands of the checks printed. A report has no copy, so this reads it from the session record when a check opens.
import { request } from "../../shared/sessions/search.js";
import { linesOf } from "./text.js";

/** @import { Context } from "gpui-kit" */
/** @import { Shown } from "../../shared/sessions/session.js" */
/** @import { Command } from "./report.js" */
/** The end of what a command printed. `gone`: the record has none, as for a background command. @typedef {{ state: "reading" | "failed" | "gone" | "none" | "done", lines: string[], hidden: number, cut: boolean }} Output */

const MOST = { passed: 8, failed: 16 }; // lines

export class Outputs {
  /** By the session and the step. @type {Map<string, Output>} */
  known = new Map();

  /** null if no session shows. @param {Command} command @param {Shown} shown @param {Context} cx */
  of({ step, exit }, { target, work }, cx) {
    if (work?.status !== "ok") return null;
    const { tool, profile, id } = work.session, key = JSON.stringify([tool, profile, id, step]), known = this.known.get(key);
    if (known) return known;
    /** @type {Output} */
    const output = { state: "reading", lines: [], hidden: 0, cut: false };
    this.known.set(key, output);
    cx.spawn(async (cx) => {
      try {
        const reply = await request(target.machine, { op: "work", live: target.live, output: step });
        // The terminal can show another session by now.
        if (reply.status !== "ok" || reply.session.tool !== tool || reply.session.profile !== profile || reply.session.id !== id) throw Error("no output");
        const text = reply.output?.text;
        if (text?.trim()) Object.assign(output, linesOf(text, exit ? MOST.failed : MOST.passed, true), { state: "done", cut: Boolean(reply.output.cut) });
        else output.state = text === undefined ? "gone" : "none";
      } catch { output.state = "failed"; }
      cx.notify();
    });
    return output;
  }

  /** The next look reads those again that failed. */
  retry() {
    for (const [step, { state }] of this.known) if (state === "failed") this.known.delete(step);
  }
}
