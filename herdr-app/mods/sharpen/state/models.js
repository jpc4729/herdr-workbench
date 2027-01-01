// The models that the tools on this Mac give, and the ones that the user chose last, which all windows share.
import { setShared, shared } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { RECENT, choices } from "../../../shared/sharpen/model.js";
import { helper } from "../../../shared/sharpen/programs.js";
import { choose, withChoice } from "../model/models.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice, Group, Model } from "../../../shared/sharpen/model.js" */

export class Models {
  /** @type {Group[]} */
  groups = [];
  loading = false;

  /** The last choices, the current one first. */
  get recent() {
    return choices(shared(RECENT));
  }

  get choice() {
    return this.recent[0];
  }

  /** @param {Choice} choice */
  set(choice) {
    setShared(RECENT, withChoice(choice, this.recent));
  }

  /** Keep the effort, if the model takes it. @param {string} tool @param {Model} model */
  pick(tool, model) {
    this.set(choose(tool, model, this.choice.effort));
  }

  /** The old list stays if this one fails. The menu says when there is none. @param {Context} cx */
  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try { this.groups = (await helper("models")).groups; }
      catch (e) { console.log(`Sharpen: ${errorMessage(e)}`); }
      this.loading = false;
      cx.notify();
    });
  }
}
