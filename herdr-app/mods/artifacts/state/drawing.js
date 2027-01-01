// The drawing of the chosen document. The last one stays until the next one is there.
import { errorMessage } from "../../../shared/errors.js";
import { draw } from "../data/drawing.js";

/** @import { Context } from "gpui-kit" */
/** @import { Drawing } from "../data/drawing.js" */
/** @import { Artifact } from "../model.js" */
/** @import { Documents } from "./documents.js" */
/** @typedef {{ artifact: Artifact, drawing: Drawing, target: string }} Page */

const SETTLE = 150; // ms until a new width stays, so that a drag draws once
const NARROW = 40; // px, below which there is nothing to read
const NOTHING = { key: "", id: "", error: "" };

export class PageDrawing {
  /** @type {Page | null} */
  page = null;
  /** The drawing that the pane asked for last, and what went wrong with it. */
  asked = NOTHING;

  /** @param {Documents} documents */
  constructor(documents) {
    this.documents = documents;
  }

  /** Only the document named by the header can supply visible links and buttons. */
  shown() {
    const { page, documents } = this;
    return page && page.target === documents.target && page.artifact.id === documents.chosen()?.id ? page : null;
  }

  /** Call in `render`. It gives the page that shows now, and asks for another one if the document, the width or the look is new.
   * @param {Artifact | null} artifact null while it is out of sight @param {number} width @param {string} look @param {Context} cx */
  now(artifact, width, look, cx) {
    if (artifact) this.prepare(artifact, width, look, cx);
    else this.asked = NOTHING; // a save can remove its pictures now, and artifact.py draws only what is gone
    return artifact && this.shown();
  }

  /** @param {Artifact} artifact @param {number} width @param {string} look @param {Context} cx */
  prepare(artifact, width, look, cx) {
    const { target } = this.documents, { id } = artifact, key = JSON.stringify([target, id, width, look]);
    if (width < NARROW || key === this.asked.key) return;
    const wait = this.asked.id === id ? SETTLE : 0, asked = this.asked = { key, id, error: "" };
    const current = () => {
      if (this.asked !== asked) return false;
      if (this.documents.shows(id, target)) return true;
      this.asked = NOTHING; // try again when the document shows
      return false;
    };
    cx.timer.after(wait, (cx) => cx.spawn(async (cx) => {
      try {
        const drawing = current() && await draw(id, width, look, current);
        if (!drawing || !current()) return;
        this.page = { artifact, drawing, target };
      } catch (e) {
        if (!current()) return;
        asked.error = errorMessage(e);
      }
      cx.notify();
    }));
  }

  /** @param {Context} cx */
  retry(cx) {
    this.asked = NOTHING;
    cx.notify();
  }
}
