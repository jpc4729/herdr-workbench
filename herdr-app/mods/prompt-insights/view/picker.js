// The menus below the buttons of Insights: the filters, and the sections of a narrow tab.
import { Dropdown } from "../../../shared/ui/controls/dropdown.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice } from "../../../shared/ui/controls/dropdown.js" */
/** @import { UI } from "./ui.js" */

export class Picker extends Dropdown {
  /** @param {Context} cx @param {UI} ui */
  constructor(cx, ui) {
    super(cx, { placeholder: "Find a project, or type a path", closed: (id) => ui.focus(id) });
    this.ui = ui;
  }

  /** The button and, while it is open, its menu. @param {Choice & { text: string, about: string }} choice */
  button(choice) {
    const { id, text, about } = choice;
    return this.draw(choice, this.ui.select(id, text, about, this.open === id, (cx) => this.toggle(choice, cx)), this.ui.t);
  }
}
