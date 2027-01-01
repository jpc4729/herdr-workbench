// Load only the open proofs of the current report, a few at a time and after the frame.
import { shownTarget, targetKey } from "../../../shared/sessions/live/target.js";
import { readOutput, readPicture } from "../data/proof.js";

/** @import { Context } from "gpui-kit" */
/** @import { Shown } from "../../../shared/sessions/session.js" */
/** @import { Output } from "../data/proof.js" */
/** @import { Check, Command, Current } from "../model/report.js" */

const READS = 3; // helpers at once, including those still finishing for a previous report

export class Proofs {
  /** For this report only, by command step or picture name. @type {Map<string, Output>} */
  known = new Map();
  /** @type {Map<string, () => Promise<Output>>} */
  queue = new Map();
  report = "";
  target = "";
  busy = 0;

  /** @param {() => boolean} visible */
  constructor(visible) {
    this.visible = visible;
  }

  /** Of the copy of a picture, which Herdr can show. @param {string} name */
  pictureState(name) {
    return this.known.get(name)?.state;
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
      if (!command && !picture?.image || !isOpen(check)) continue;
      const key = command ? `step:${command.step}` : picture.image;
      wanted.add(key);
      if (this.known.has(key)) continue;
      this.known.set(key, { state: "reading" });
      this.queue.set(key, () => command ? readOutput(command, shown) : readPicture(id, picture.image));
    }
    this.discard(wanted);
    if (this.queue.size) cx.timer.after(0, (cx) => this.start(cx));
  }

  /** @param {Context} cx */
  start(cx) {
    if (!this.visible()) {
      this.discard();
      return cx.notify();
    }
    const target = shownTarget();
    if (!target || targetKey(target) !== this.target) return this.clear();
    for (const [key, load] of this.queue) {
      if (this.busy >= READS) break;
      const output = this.known.get(key);
      this.queue.delete(key);
      this.busy++;
      cx.spawn(async (cx) => {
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
