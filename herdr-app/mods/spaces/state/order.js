// The order that the user gave the rows, and the one of Herdr's spaces, which follows it.
import { run, setShared, shared } from "herdr";
import { moves } from "../model/order.js";

// As keys. It is shared, because the bar cannot read the localStorage of the list.
export const ORDER = "workbench-spaces.order";
/** @returns {Set<string>} */
export function rowOrder() {
  const order = shared(ORDER);
  return new Set(Array.isArray(order) ? order : []);
}
/** @param {string[]} order */
export const saveOrder = (order) => { setShared(ORDER, order); };

// After a batch of moves, the next one waits this long for the app to settle.
export const SETTLE = 1000;
const TRIES = 3;

export class SpaceOrder {
  /** The last batch of moves. @type {{key: string, at: number, tries: number} | null} */
  asked = null;

  /** Whether a batch that lost a sync race can go again, now that the app settled. */
  get due() {
    return Boolean(this.asked) && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE;
  }

  /** @param {string[]} order of the rows, which the user changed */
  change(order) {
    saveOrder(order);
    this.asked = null;
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Each move stays inside its machine's block. A move can lose a sync race:
  // the timer of the host tries again once it is due.
  /** @param {string[]} order @param {string[]} target */
  follow(order, target) {
    if (order.every((id, i) => id === target[i])) { this.asked = null; return; }
    const key = [...order, "", ...target].join("\n");
    const last = this.asked;
    if (last && (Date.now() - last.at < SETTLE || (last.key === key && last.tries >= TRIES))) return;
    this.asked = { key, at: Date.now(), tries: last?.key === key ? last.tries + 1 : 1 };
    for (const move of moves(order, target)) run("space.move", move);
  }
}
