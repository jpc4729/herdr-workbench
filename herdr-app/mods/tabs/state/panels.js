// The open panels of each space. Each window has one row of tabs, so the row gives a space its own panels back.
import { enabledPanels, openPanels, placedPanels, showPanels } from "../../../shared/window/layout/panels.js";

/** @import { Context } from "gpui-kit" */

const STORED = "panels";

/** @param {unknown[]} a @param {unknown[]} b */
const same = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

/** @returns {Record<string, unknown>} */
function readStored() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored;
  } catch {}
  return {};
}

export class PanelMemory {
  /** @type {string | undefined} */
  space = undefined;
  /** The panels that this opened and that the layout does not show yet. @type {unknown[] | null} */
  pending = null;

  /** @param {unknown} root @param {unknown[]} want @param {Context} cx */
  restore(root, want, cx) {
    this.pending = want;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, (cx) => {
      if (this.pending !== want) return;
      this.pending = null;
      cx.notify();
    });
    showPanels(want, root);
  }

  /**
   * Call in each render. Only a space switch restores panels. The first space follows the layout,
   * and each later change of the layout is the user's new choice. While something else `holds` the panels of a space
   * closed, that is no choice.
   * @param {string | undefined} space @param {unknown} root @param {Context} cx @param {boolean} [holds]
   */
  sync(space, root, cx, holds = false) {
    this.space ??= space;
    if (holds && space === this.space) return;
    const placed = placedPanels(root), enabled = enabledPanels(), now = openPanels(root);
    if (!space || !placed.length) return;
    const all = readStored(), saved = all[space];
    // An older version saved one ID, or null for none.
    const stored = Array.isArray(saved) ? saved : typeof saved === "string" ? [saved] : [];
    if (space !== this.space) {
      this.space = space;
      this.pending = null;
      const want = placed.filter((id) => stored.includes(id) && enabled.includes(id));
      if (!same(want, now)) return this.restore(root, want, cx);
    }
    if (this.pending && !same(this.pending, now)) return;
    this.pending = null;
    // A saved layout can name a panel that a newer one does not have.
    const known = now.filter((id) => placed.includes(id));
    if (known.length < now.length) return this.restore(root, known, cx);
    // Keep choices for panels available in a different composition.
    if (!same(stored, now) && (now.length || stored.every((id) => enabled.includes(id)))) {
      localStorage.setItem(STORED, JSON.stringify({ ...all, [space]: now }));
    }
  }
}
