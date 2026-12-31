// Load only the open proofs of the current report, a few at a time and after the frame.
import { appHome } from "herdr";
import { dataHome } from "../../shared/paths.js";
import { preview } from "../../shared/storage/previews.js";
import { request } from "../../shared/sessions/request.js";
import { shownTarget, targetKey } from "../../shared/sessions/live/target.js";
import { linesOf } from "./text.js";

/** @import { Context } from "gpui-kit" */
/** @import { Shown } from "../../shared/sessions/session.js" */
/** @import { Check, Command, Current } from "./report.js" */
/** `gone`: the record has no output, as for a background command. @typedef {{ state: "reading" | "failed" | "gone" | "none" | "done", lines?: string[], hidden?: number, cut?: boolean }} Output */

const MOST = { passed: 8, failed: 16 }; // lines
const READS = 3; // helpers at once, including those still finishing for a previous report

/** @param {Command} command @param {Shown} shown @returns {Promise<Output>} */
async function read({ step, exit }, { target, work }) {
  const reply = await request(target.machine, { op: "work", live: target.live, output: step });
  // The terminal can show another session by now.
  if (work.status !== "ok" || reply.status !== "ok" || reply.session.tool !== work.session.tool
      || reply.session.profile !== work.session.profile || reply.session.id !== work.session.id) throw Error("no output");
  const text = reply.output?.text;
  return text?.trim() ? { state: "done", ...linesOf(text, exit ? MOST.failed : MOST.passed, true), cut: Boolean(reply.output.cut) }
    : { state: text === undefined ? "gone" : "none" };
}

export class Outputs {
  /** For this report only, by command step or picture name. @type {Map<string, Output>} */
  known = new Map();
  /** @type {Map<string, () => Promise<Output>>} */
  queue = new Map();
  report = "";
  target = "";
  busy = 0;
  scheduled = false;

  /** @param {() => boolean} visible */
  constructor(visible) {
    this.visible = visible;
    const home = appHome();
    this.direct = home === dataHome(home);
  }

  /** @param {string} name */
  ready(name) {
    return this.direct || this.known.get(name)?.state === "done";
  }

  /** @param {Command} command */
  of({ step }) {
    return this.known.get(`step:${step}`);
  }

  clear() {
    this.queue.clear();
    this.known.clear();
  }

  /** Another open check may still refer to the same output. @param {Command} command */
  retry({ step }) {
    const key = `step:${step}`, state = this.known.get(key)?.state;
    if (state === "failed" || state === "gone") this.known.delete(key);
  }

  /** Keep successful command reads. Reopening a picture checks its disposable copy again. @param {Set<string>} [wanted] */
  discard(wanted) {
    for (const [key, output] of this.known) {
      if (wanted?.has(key) || key.startsWith("step:") && (output.state === "done" || output.state === "none")) continue;
      this.queue.delete(key);
      this.known.delete(key);
    }
  }

  /** @param {Current} current @param {Shown} shown @param {(check: Check) => boolean} isOpen @param {Context} cx */
  update({ id, report }, shown, isOpen, cx) {
    const target = targetKey(shown.target);
    if (this.report !== id || this.target !== target) this.clear();
    this.report = id;
    this.target = target;
    if (!this.visible()) return this.discard();
    const wanted = new Set();
    for (const { checks } of report.groups) for (const check of checks) {
      const { command, picture } = check;
      if (!command && (this.direct || !picture?.image) || !isOpen(check)) continue;
      const key = command ? `step:${command.step}` : picture.image;
      wanted.add(key);
      if (this.known.has(key)) continue;
      this.known.set(key, { state: "reading" });
      this.queue.set(key, async () => {
        if (command) return read(command, shown);
        await preview("checks", id, [picture.image]);
        return { state: "done" };
      });
    }
    this.discard(wanted);
    if (this.queue.size && !this.scheduled && this.busy < READS) {
      this.scheduled = true;
      cx.timer.after(0, cx => {
        this.scheduled = false;
        this.start(cx);
      });
    }
  }

  /** @param {Context} cx */
  start(cx) {
    if (!this.visible()) return this.discard();
    const target = shownTarget();
    if (!target || targetKey(target) !== this.target) return this.clear();
    for (const [key, load] of this.queue) {
      if (this.busy >= READS) break;
      const output = this.known.get(key);
      this.queue.delete(key);
      this.busy++;
      cx.spawn(async cx => {
        let result;
        try { result = await load(); }
        catch { result = { state: "failed" }; }
        this.busy--;
        this.start(cx);
        if (this.known.get(key) !== output) return;
        Object.assign(output, result);
        cx.notify();
      });
    }
  }
}
