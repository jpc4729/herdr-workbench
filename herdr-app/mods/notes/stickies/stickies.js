// The stack of this window: a card with its own editor for each sticky, what is not saved yet, and what Undo brings back.
import { ScrollHandle, TextareaState } from "gpui-base";
import { errorMessage } from "../../../shared/errors.js";
import { FlushQueue, newId, write } from "./saving.js";
import { COLOR_COUNT, readStack } from "./stack.js";

/** @import { Context } from "gpui-kit" */
/** @import { Change } from "./saving.js" */
/** @import { Stack, Sticky } from "./stack.js" */
/** @typedef {{ change: Change, written: boolean, error: string }} Pending */
/** `order` holds the ids of the stack before the deletion. @typedef {{ item: Sticky, order: string[] }} Deleted */

/** The most lines that a card shows before its text scrolls, until the user makes the stack higher. */
export const ROWS = 8;

export class Card {
  recovered = false;
  /** It has the keyboard. */
  typing = false;

  /** @param {Stickies} stack @param {Sticky} item @param {boolean} saved @param {string[]} [order] */
  constructor(stack, item, saved, order) {
    this.stack = stack;
    this.item = item;
    this.base = saved ? item : null;
    this.order = order;
    this.createInput();
  }

  createInput() {
    const input = this.input = TextareaState.new({ value: this.item.text });
    input.set_auto_grow(1, this.stack.rows);
    input.on("change", (_e, cx) => {
      if (input !== this.input) return;
      if (!this.editable()) {
        // A delayed native change already changed the hidden input's buffer.
        if (this.current() && input.value() !== this.item.text) input.set_value(this.item.text);
        return;
      }
      const before = this.item.text, text = input.value();
      this.item = { ...this.item, text };
      this.recovered = false;
      // The view draws what an empty card says, and an edit draws nothing else again.
      this.stack.save(this, "edit", cx, !before !== !text);
    });
    input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  current() {
    return this.stack.open && this.stack.cards.includes(this);
  }

  editable() {
    return this.current() && this.stack.pending.get(this)?.change !== "delete";
  }

  /** @param {Sticky} item */
  accept(item) {
    this.base = this.item = item;
    this.order = undefined;
  }
}

export class Stickies {
  rows = ROWS;
  open = false;
  error = "";
  /** @type {Stack | null} */
  list = null;
  flushes = new FlushQueue();
  scroll = ScrollHandle.new();
  /** @type {Card[]} */
  cards = [];
  /** @type {Map<Card, Pending>} */
  pending = new Map();
  /** The last one comes back first. @type {Deleted[]} */
  deleted = [];

  /** @param {number} rows */
  setRows(rows) {
    if (rows === this.rows) return;
    this.rows = rows;
    for (const card of this.cards) card.input.set_auto_grow(1, rows);
  }

  hide() {
    this.open = false;
    this.deleted = [];
    for (const card of this.cards) card.input.blur();
  }

  // Shows the latest cards. Call it from a host task: only then this view's own
  // localStorage is there if another view rendered in the meantime.
  show() {
    try {
      const list = readStack();
      this.open = true;
      this.error = "";
      this.sync(list);
      // A late native edit can change a hidden buffer even when its callback
      // was ignored. Keep the pending save on the card and reset only its input.
      for (const card of this.cards) {
        if (card.input.value() === card.item.text) continue;
        card.input.release();
        card.createInput();
      }
    } catch (e) {
      this.open = false;
      this.error = errorMessage(e);
    }
  }

  // Keep each editor's undo history while its text is current. Pending cards
  // include additions that never landed.
  /** @param {Stack} list */
  sync(list) {
    const drafts = [...this.pending.keys()];
    const existing = new Map([...this.cards, ...drafts].map((card) => [card.item.id, card]));
    const cards = [...list.items.values()].map((item) => {
      const card = existing.get(item.id);
      if (!card) return new Card(this, item, true);
      if (this.pending.has(card)) return card;
      if (card.item.text !== item.text) return new Card(this, item, true);
      card.accept(item);
      return card;
    });
    const retained = new Set(cards);
    for (const card of drafts) if (!retained.has(card)) cards.unshift(card);
    for (const card of this.cards) {
      if (!retained.has(card) && !this.pending.has(card)) card.input.release();
    }
    this.cards = cards;
    this.list = list;
  }

  /** @param {Card} card @param {Change} change @param {Context} cx @param {boolean} [redraw] */
  save(card, change, cx, redraw = true) {
    if (!card.current()) return;
    const previous = this.pending.get(card);
    const order = this.shown().map((entry) => entry.item.id);
    /** @type {Pending} */
    const draft = { change, written: false, error: "" };
    this.pending.set(card, draft);
    try {
      const list = write(card, change);
      draft.written = true;
      if (change === "delete" && list.items.has(card.item.id)) {
        this.pending.delete(card);
        this.sync(list);
        cx.notify();
        return;
      }
      if (change === "delete") this.deleted.push({ item: card.item, order });
      if (list) this.sync(list);
      this.flush(card, draft, cx);
      if (redraw || list || previous?.error) cx.notify();
    } catch (e) {
      draft.error = errorMessage(e);
      // Keep the current “Try again” only while its operation is unchanged.
      if (!redraw && previous?.error === draft.error && !previous.written && previous.change === change) {
        this.pending.set(card, previous);
      } else cx.notify();
    }
  }

  // Once setItem succeeds, another window can edit or delete that version.
  // Try only the flush again, and show the latest list when it succeeds.
  /** @param {Card} card @param {Pending} draft @param {Context} cx */
  flush(card, draft, cx) {
    draft.error = "";
    this.flushes.schedule(card, (error) => {
      if (this.pending.get(card) !== draft) return false;
      const visible = card.current(), { recovered } = card;
      if (error) {
        draft.error = error;
        return visible;
      }
      try {
        const latest = recovered && visible ? readStack() : null;
        this.pending.delete(card);
        if (latest) this.sync(latest);
        else if (draft.change === "delete" || !this.cards.includes(card)) this.drop(card);
        card.recovered = false;
      } catch (e) {
        draft.error = errorMessage(e);
      }
      return visible && (recovered || Boolean(draft.error));
    }, cx);
  }

  /** @param {Card} card */
  drop(card) {
    this.pending.delete(card);
    this.cards = this.cards.filter((entry) => entry !== card);
    card.input.release();
  }

  // Without the deleted cards that still wait for the disk.
  shown() {
    return this.cards.filter((card) => {
      const draft = this.pending.get(card);
      return draft?.change !== "delete" || draft.error;
    });
  }

  retryPending() {
    /** @type {Set<string>} */
    const failures = new Set();
    for (const [card, { change, written }] of this.pending) {
      if (written) continue;
      try {
        write(card, change);
      } catch (e) {
        failures.add(errorMessage(e));
      }
    }
    return [...failures];
  }

  /** @param {Context} cx */
  add(cx) {
    if (!this.open) return;
    const card = new Card(this, { id: newId(), text: "", color: this.shown().length % COLOR_COUNT }, false);
    this.cards.unshift(card);
    this.save(card, "edit", cx);
    this.scroll.scroll_to_item(0);
    card.input.focus();
  }

  /** Saves again what could not be saved. @param {Card} card @param {Pending} draft what the user saw @param {Context} cx */
  retry(card, draft, cx) {
    if (!card.current() || this.pending.get(card) !== draft || !draft.error) return;
    card.recovered = true;
    if (draft.written) {
      this.flush(card, draft, cx);
      cx.notify();
    } else this.save(card, draft.change, cx);
  }

  /** @param {Card} card @param {Context} cx */
  remove(card, cx) {
    if (card.editable()) this.save(card, "delete", cx);
  }

  /** Brings the last deleted one back. @param {Context} cx */
  undo(cx) {
    const last = this.open && this.deleted.pop();
    if (!last) return;
    // The deletion can still wait for the disk. Its result no longer matters.
    for (const card of [...this.pending.keys()]) if (card.item.id === last.item.id) this.drop(card);
    const card = new Card(this, last.item, false, last.order);
    this.cards.unshift(card);
    this.save(card, "edit", cx);
  }
}
