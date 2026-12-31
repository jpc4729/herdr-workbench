// The model button below the new prompt, and its menu: the models of each tool, a field that searches them, and the effort of the current one.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { Dropdown } from "../../../shared/ui/controls/dropdown.js";
import { matches } from "../../../shared/ui/lists/filter.js";
import { chromeIcon, icon } from "../../../shared/ui/icon.js";
import { GAP, SMALL } from "../../../shared/ui/look.js";
import { noMatch } from "../../../shared/ui/layout/state.js";
import { segments } from "../../../shared/ui/controls/tabs.js";
import { toolName } from "../../../shared/tools.js";
import { effortLabel, findModel, label, same } from "../model/choice.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice, Foot } from "../../../shared/ui/controls/dropdown.js" */
/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Model } from "../../../shared/sharpen/model.js" */
/** @import { Models } from "../model/models.js" */
/** `opened` runs before the menu takes the keyboard, and `closed` gives it back. @typedef {{ opened: (cx: Context) => void, closed: () => void }} Panel */

const ID = "sharpen-model";
const EFFORTS = 74; // the px of the heading and the choice of the effort, with their space

export class ModelPicker extends Dropdown {
  /** @param {Context} cx @param {Models} models @param {Panel} panel */
  constructor(cx, models, { opened, closed }) {
    super(cx, { placeholder: "Search models", closed });
    this.models = models;
    this.opened = opened;
  }

  /** The recent models and then each tool with its models, or only what a search finds. @param {string} query @returns {Group[]} */
  list(query) {
    const { groups, recent, choice } = this.models;
    /** @param {string} tool @param {Model} model @param {string} [place] @returns {Item} */
    const item = (tool, model, place = "") => ({
      id: `${place}${tool}-${model.id}`, label: model.name, hint: query || place ? toolName(tool) : "", chosen: same(choice, { tool, model: model.id }),
      run: (cx) => {
        this.models.pick(tool, model);
        cx.notify();
      },
    });
    if (query) {
      const found = groups.flatMap(({ tool, models }) => models.filter(({ id, name }) => matches(query, [name, id, toolName(tool)])).map((model) => item(tool, model)));
      return found.length ? [found] : [];
    }
    const last = recent.flatMap((old) => {
      const model = findModel(old, groups);
      return model ? [item(old.tool, model, "recent-")] : [];
    });
    return [...(last.length > 1 ? [[{ heading: "Recent" }, ...last]] : []), ...groups.map(({ tool, models }) => [{ heading: toolName(tool) }, ...models.map((model) => item(tool, model))])];
  }

  /** The efforts of the current model, if it takes one. @param {Theme} t @returns {Foot | null} */
  efforts(t) {
    const { choice, groups } = this.models, efforts = findModel(choice, groups)?.efforts ?? [];
    if (!efforts.length) return null;
    return {
      height: EFFORTS,
      draw: () => v_flex().px(GAP).pt(GAP).gap(4).items_start().child(div().px(4).text_size(SMALL).text_color(t.muted).child("Effort"))
        .child(segments({
          id: "sharpen-effort", label: "Effort", current: choice.effort, options: efforts.map((effort) => [effort, effortLabel(effort)]),
          choose: (effort, cx) => {
            this.models.set({ ...choice, effort });
            cx.notify();
          },
        }, t)),
    };
  }

  /** @param {Theme} t */
  render(t) {
    const { models } = this, open = this.open === ID;
    /** @type {Choice} */
    const choice = {
      id: ID, right: true, search: "Search models", foot: this.efforts(t), groups: (query) => this.list(query),
      empty: (query) => query ? noMatch(query) : models.loading ? "Loading models…" : "No tool gave its models",
    };
    const button = textButton({
      id: ID, text: label(models.choice, models.groups), about: "Choose the model and its effort",
      press: (cx) => {
        if (!open) this.opened(cx);
        this.toggle(choice, cx);
      },
    }, t).h(26).when(open, (el) => el.bg(t.selected)).child(icon(chromeIcon("chevron-down")).text_color(t.muted));
    return this.draw(choice, button, t);
  }
}
