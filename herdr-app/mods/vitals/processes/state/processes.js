// The processes of the open dialog: their order, the one that the question is about, and those that were asked to close.
import { settings, window } from "herdr";
import { readVitals } from "../../data/vitals.js";
import { sameReading } from "../../model.js";
import { endProcess, listProcesses } from "../data/processes.js";
import { firstSort, keyOf, sameList, sorted } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Process, Sort } from "../model.js" */
/** `ending`: it was asked to close. `stuck`: it did not. @typedef {"runs" | "ending" | "stuck"} State */

const EVERY = 3000;
const PATIENCE = 4000; // for a program to close after it was asked
const PAUSE = 400; // before Enter can answer, so that the Enter that asked does not

export class ProcessList {
  /** @type {Process[] | null} */
  all = null;
  failed = false;
  /** @type {Awaited<ReturnType<typeof readVitals>>} */
  vitals = { vitals: null, error: "" };
  /** What happened with the last request to end a process. */
  said = "";
  /** The order, null until the user or the first reading chooses it. @type {Sort | null} */
  sort = null;
  /** The process that the question is about. @type {Process | null} */
  asking = null;
  askedAt = 0;
  drawnAt = 0;
  /** When a process was asked to close. @type {Map<string, number>} */
  ended = new Map();
  reading = false;
  sending = false;

  /** Read them now, and again while the dialog is open. @param {Context} cx */
  start(cx) {
    this.read(cx);
    cx.timer.every(EVERY, (cx) => this.read(cx));
  }

  /** The rows show how long each process had to close. */
  drawn() { this.drawnAt = Date.now(); }

  /** @param {Context} cx */
  read(cx) {
    if (this.reading || window()?.visible === false) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      const [all, vitals] = await Promise.all([listProcesses(String(settings().core ?? "")), readVitals()]);
      this.reading = false;
      const changed = this.failed !== !all || this.vitals.error !== vitals.error || !sameReading(this.vitals.vitals, vitals.vitals);
      this.vitals = vitals;
      this.sort ??= vitals.vitals ? firstSort(vitals.vitals) : "cpu"; // it never changes by itself
      this.failed = !all;
      const updated = all && this.keep(all);
      // "Ending…" can turn into "Force end…" even if ps returned the same list.
      const due = [...this.ended.values()].some((at) => this.drawnAt < at + PATIENCE && Date.now() >= at + PATIENCE);
      if ((changed || updated || due) && window()?.visible !== false) cx.notify();
    });
  }

  /** Whether the rows changed. @param {Process[]} all */
  keep(all) {
    const now = new Set(all.map(keyOf));
    for (const key of this.ended.keys()) if (!now.has(key)) this.ended.delete(key);
    // The rows keep their places while the question is about one of them.
    if (this.asking && now.has(keyOf(this.asking))) return false;
    const next = sorted(all, this.sort);
    if (sameList(this.all, next)) return false;
    this.all = next;
    if (this.asking) {
      this.said = `${this.asking.name} has already ended.`;
      this.asking = null;
    }
    return true;
  }

  /** @param {Sort} sort @param {Context} cx */
  order(sort, cx) {
    if (this.sort === sort) return;
    this.sort = sort;
    if (this.all) this.all = sorted(this.all, sort);
    cx.notify();
  }

  /** @param {Process} process @returns {State} */
  state(process) {
    const at = this.ended.get(keyOf(process));
    if (at === undefined) return "runs";
    return Date.now() - at >= PATIENCE ? "stuck" : "ending";
  }

  /** Whether the question about this process can come now. @param {Process} process */
  ask(process) {
    if (process.block || this.sending || this.state(process) === "ending") return false;
    this.asking = process;
    this.askedAt = Date.now();
    this.said = "";
    return true;
  }

  cancel() { this.asking = null; }

  /** Whether Enter can answer the question. */
  get answerable() { return Date.now() - this.askedAt >= PAUSE; }

  /** End the process of the question. Only force can end one that did not close when asked. @param {Context} cx */
  end(cx) {
    const { asking } = this;
    if (!asking || this.sending) return;
    const force = this.state(asking) === "stuck";
    this.sending = true;
    this.asking = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const said = await endProcess(asking, force);
      this.sending = false;
      if (!said) this.ended.set(keyOf(asking), Date.now());
      this.said = said;
      cx.notify();
      this.read(cx);
      // A list from before the request can still come first.
      await cx.sleep(500);
      this.read(cx);
    });
  }
}
