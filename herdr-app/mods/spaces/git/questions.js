// The questions that the sidebar asked, and the actions of its notices. Each one has a command that runs once, and only for a while.
import { warnToast } from "./checkout/io.js";

/** @import { Git } from "./checkout/commands.js" */
/** @import { Receipt, Review } from "./finish/run.js" */
/** @import { StartProps } from "./engine.js" */
/** What a yes runs, on the checkout as it was at the question. @typedef {{ op: string, path: string, git: Git, stashSha: string }} Request */
/** @template T @typedef {T & { command: string, expires: number }} Asked */
/** @typedef {StartProps | Receipt} Target */

/** An answer or a click later than this runs nothing. */
export const CONFIRM_TTL = 60_000;
export const EXPIRED = "Confirmation expired. Nothing ran.";
const MAX = 64;

export class Questions {
  // Every shown copy of the sidebar gets each answer, so the command names the copy that asked.
  copyId = Math.random().toString(36).slice(2, 8);
  count = 0;
  /** The last question. @type {Asked<Request> | Asked<Review> | null} */
  pending = null;
  /** The commands without an answer yet, also of a question that a newer one replaced. @type {Set<string>} */
  open = new Set();
  /** What the click on a notice opens. @type {Map<string, { expires: number, target: Target }>} */
  notices = new Map();

  nextId() {
    return `${this.copyId}${++this.count}`;
  }

  /** The question gets the command of its yes. @template {Request | Review} T @param {string} name @param {T} request @param {number} [ttl] @returns {Asked<T>} */
  ask(name, request, ttl = CONFIRM_TTL) {
    const asked = { ...request, command: `${name}-${this.nextId()}-confirmed`, expires: Date.now() + ttl };
    // One that is forgotten here cannot run later.
    this.open.add(asked.command);
    if (this.open.size > MAX) this.open.delete(this.open.keys().next().value);
    this.pending = asked;
    return asked;
  }

  /** What a yes is for. Null for one that this copy did not ask or already had, and with a warning for one that is too late or that a newer question replaced. @param {string} command */
  answer(command) {
    if (!this.open.delete(command)) return null;
    const asked = this.pending;
    if (command === asked?.command) {
      this.pending = null;
      if (Date.now() < asked.expires) return asked;
    }
    warnToast(EXPIRED);
    return null;
  }

  /** @param {string} command @param {Target} target */
  remember(command, target) {
    this.notices.set(command, { target, expires: Date.now() + CONFIRM_TTL });
    if (this.notices.size > MAX) this.notices.delete(this.notices.keys().next().value);
  }

  /** @param {string} command */
  take(command) {
    const notice = this.notices.get(command);
    this.notices.delete(command);
    return notice && Date.now() < notice.expires ? notice.target : null;
  }

  /** The review of a commit is private, so it goes away also if its dialog closed without an answer. */
  expire() {
    const now = Date.now();
    if (this.pending && now >= this.pending.expires) this.pending = null;
    for (const [command, { expires }] of this.notices) if (now >= expires) this.notices.delete(command);
  }
}
