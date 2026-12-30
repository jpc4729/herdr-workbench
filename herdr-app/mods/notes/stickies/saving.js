// How a sticky reaches the disk: each edit goes to the storage at once, where other windows see it, and one flush at a
// time writes it. A write merges only its own card into the latest list.
import { notify } from "herdr";
import { errorMessage } from "../../../shared/window/open.js";
import { addCard, cardKey, readCard, readStack, storedList, writeList } from "./stack.js";

/** @import { Context } from "gpui-kit" */
/** @import { Sticky } from "./stack.js" */
/** @import { Card } from "./stickies.js" */
/** @typedef {"edit" | "delete"} Change */

export const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);

async function flush() {
  try {
    await localStorage.flush();
    return "";
  } catch (e) {
    return errorMessage(e) || "Save failed";
  }
}

// setItem publishes each edit to other windows immediately. Only the wait
// for disk and the result for each card can be shared across edits.
export class FlushQueue {
  /** @type {Map<object, (error: string) => boolean>} */
  waiting = new Map();
  /** @type {Promise<string> | null} */
  active = null;

  /** @param {object} card @param {(error: string) => boolean} complete @param {Context} cx */
  schedule(card, complete, cx) {
    const idle = !this.active && !this.waiting.size;
    this.waiting.set(card, complete);
    if (!idle) return;
    cx.spawn(async (cx) => {
      while (this.waiting.size) {
        const batch = this.waiting;
        this.waiting = new Map();
        this.active = flush();
        const error = await this.active;
        this.active = null;
        let changed = false;
        for (const done of batch.values()) if (done(error)) changed = true;
        if (changed) cx.notify();
      }
    });
  }

  // Close has retried every outstanding write. Its final flush covers the
  // waiting batch and retries any failure of the running flush.
  async finish() {
    this.waiting.clear();
    if (this.active) await this.active;
    await localStorage.flush();
  }
}

// A restored card goes after the nearest card that was above it, else before
// the nearest one that was below it. A new card goes to the top.
/** @param {Map<string, Sticky>} items @param {Sticky} item @param {string[]} [order] */
function insert(items, item, order = []) {
  const entries = [...items], at = order.indexOf(item.id);
  const above = order.slice(0, Math.max(0, at)).reverse().find((id) => items.has(id));
  const below = order.slice(at + 1).find((id) => items.has(id));
  const index = above ? entries.findIndex(([id]) => id === above) + 1 : below ? entries.findIndex(([id]) => id === below) : 0;
  entries.splice(index, 0, [item.id, item]);
  return new Map(entries);
}

// Merge only this card into the latest list, in one synchronous storage turn.
// A stale edit becomes a new card. A stale delete must not remove newer text.
/** @param {Card} card @param {Change} change */
export function write(card, change) {
  const { base, stack } = card;
  // Typing checks only membership and this card's current text.
  let next = card.item;
  const listed = change === "edit" && base && stack.list?.raw === storedList() && stack.list.items.has(next.id);
  let list = listed ? null : readStack();
  const current = list ? list.items.get(next.id) : readCard(next.id);
  if (change === "delete") {
    if (!current) {
      localStorage.removeItem(cardKey(next.id));
      return list;
    }
    if (!base || current.text !== base.text) {
      notify({ level: "warning", title: "Sticky kept", body: "Another window changed this sticky. Review it before deleting." });
      return list;
    }
    list.items.delete(next.id);
    writeList(list);
    localStorage.removeItem(cardKey(next.id));
  } else if (!base || !current || (current.text !== base.text && current.text !== next.text)) {
    list ??= readStack();
    if (base || current) next = { ...next, id: newId() };
    list.items = insert(list.items, next, card.order);
    addCard(list, next);
    card.accept(next);
  } else {
    localStorage.setItem(cardKey(next.id), JSON.stringify(next));
    if (list) list.items.set(next.id, next);
    card.accept(next);
  }
  return list;
}
