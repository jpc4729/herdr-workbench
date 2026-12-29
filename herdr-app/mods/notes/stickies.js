// The floating Stickies: each note as a card with a text field, and when it is saved.
import { div, svg } from "gpui-kit";
import { Button, ScrollHandle, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { errorMessage } from "../../shared/open.js";
import { COLOR_COUNT, addCard, cardKey, readCard, readStack, storedList, writeList } from "./stack.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Stack, Sticky } from "./stack.js" */
/** @typedef {"edit" | "delete"} Change */
/** @typedef {{ change: Change, written: boolean, error: string }} Pending */
/** `order` holds the ids of the stack before the deletion. @typedef {{ item: Sticky, order: string[] }} Deleted */

// The surface of each color and its close button. Text on them is always light.
/** @type {Color[][]} */
const colors = [
  ["#38352C", "#F5E5A8"], ["#2A3933", "#C6E7D5"],
  ["#353240", "#DCD2F6"], ["#3C3030", "#F4BBA8"],
];
const INK = "#ECECEC";
const GAP = 8, ADD = 30, UNDO = 36;
const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);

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
class FlushQueue {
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
function write(card, change) {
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

class Card {
  recovered = false;

  /** @param {Stickies} stack @param {Sticky} item @param {boolean} saved @param {string[]} [order] */
  constructor(stack, item, saved, order) {
    this.stack = stack;
    this.item = item;
    this.base = saved ? item : null;
    this.order = order;
    this.createInput();
  }

  createInput() {
    const input = this.input = TextareaState.new({ value: this.item.text, placeholder: "Write a sticky…" });
    input.set_auto_grow(1, 8);
    input.on("change", (_e, cx) => {
      if (input !== this.input) return;
      if (!this.editable()) {
        // A delayed native change already changed the hidden input's buffer.
        if (this.current() && input.value() !== this.item.text) input.set_value(this.item.text);
        return;
      }
      this.item = { ...this.item, text: input.value() };
      this.recovered = false;
      this.stack.save(this, "edit", cx, false);
    });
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

/** @param {string} id @param {string} label @param {Record<string, Color>} t */
function button(id, label, t) {
  return Button.new(id).tooltip(label).accessibility_label(label).flex_none().flex().items_center().justify_center()
    .rounded(7).cursor_pointer().hover((el) => el.bg(t.hover)).focus((el) => el.bg(t.selected))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

export class Stickies {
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
      // Keep the current Retry action only while its operation is unchanged.
      if (!redraw && previous?.error === draft.error && !previous.written && previous.change === change) {
        this.pending.set(card, previous);
      } else cx.notify();
    }
  }

  // Once setItem succeeds, another window can edit or delete that version.
  // Retry only the flush and show the latest list when it succeeds.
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

  /** @param {Context} cx */
  undo(cx) {
    const last = this.open && this.deleted.pop();
    if (!last) return;
    // The deletion can still wait for the disk. Its result no longer matters.
    for (const card of [...this.pending.keys()]) if (card.item.id === last.item.id) this.drop(card);
    const card = new Card(this, last.item, false, last.order);
    this.cards.unshift(card);
    this.save(card, "edit", cx);
  }

  /** @param {Card} card @param {Record<string, Color>} t */
  row(card, t) {
    const { id, color } = card.item;
    const [surface, close] = colors[color];
    const draft = this.pending.get(card);
    const row = v_flex().id(`sticky-${id}`).flex_none().rounded(9).bg(surface).pt(7).pb(14).pl(14).pr(7).gap(6).text_color(INK)
      .child(h_flex().items_start().gap(5)
        .child(div().flex_1().min_w(0).pt(5).child(Textarea.new(card.input).accessibility_label("Sticky")
          .w_full().text_size(13.5).line_height("20px").text_color(INK)))
        .child(button(`remove-${id}`, "Delete sticky", t).size(24)
          .on_click((_e, cx) => { if (card.editable()) this.save(card, "delete", cx); })
          .child(svg("mods/workspace-chrome/x.svg").size(14).text_color(close))));
    if (draft?.error) {
      row.child(h_flex().h(25).pr(5).gap(5).items_center().text_size(12)
        .child(div().flex_1().text_color(close).child("Not saved"))
        .child(button(`retry-${id}`, `Retry saving this sticky\n${draft.error}`, t).px(9).h(25)
          .on_click((_e, cx) => {
            if (!card.current() || this.pending.get(card) !== draft || !draft.error) return;
            card.recovered = true;
            if (draft.written) {
              this.flush(card, draft, cx);
              cx.notify();
            } else this.save(card, draft.change, cx);
          }).child("Retry")));
    }
    return row;
  }

  /** @param {Record<string, Color>} t @param {{width: number, height: number}} size */
  render(t, { width, height }) {
    const panel = v_flex().id("stickies").w(width).max_h(height).px(6).gap(GAP).overflow_hidden().text_size(12.5).text_color(t.foreground);
    if (this.error) return panel.child(h_flex().h(ADD).gap(GAP).items_center()
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).tooltip(this.error).child(`Cannot open Stickies: ${this.error}`))
      .child(button("retry-load", "Retry opening Stickies", t).px(9).h(26).on_click((_e, cx) => {
        this.show();
        cx.notify();
      }).child("Retry")));
    panel.child(h_flex().flex_none().justify_end()
      .child(button("add-sticky", "New sticky", t).size(ADD).bg(t.raised).on_click((_e, cx) => this.add(cx))
        .child(svg("mods/workspace-chrome/plus.svg").size(15))));
    const cards = this.shown(), undo = this.deleted.length > 0;
    if (cards.length) panel.child(v_flex().id("sticky-list").min_h(0).max_h(height - ADD - GAP - (undo ? UNDO + GAP : 0))
      .overflow_y_scroll().gap(GAP).track_scroll(this.scroll).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .children(cards.map((card) => this.row(card, t))));
    if (undo) panel.child(h_flex().id("sticky-deleted").role("status").flex_none().h(UNDO).pl(14).pr(6).items_center().rounded(9).bg(t.raised)
      .child(div().flex_1().text_color(t.muted).child("Sticky deleted"))
      .child(button("undo-sticky", "Bring back the deleted sticky", t).px(8).h(26).font_medium().text_color(t.accent)
        .on_click((_e, cx) => this.undo(cx)).child("Undo")));
    return panel;
  }
}
