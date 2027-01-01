// The menu of the + button in the row of tabs: a terminal, a file, an agent with one of its accounts, a space or a
// worktree. From Herdr 0.1.21's new-menu mod, under the Apache License 2.0 in LICENSE.
import { View } from "gpui-kit";
import { PopupMenu } from "../../shared/ui/layout/menu.js";
import { agentsOn } from "../../shared/window/agents.js";
import { NewTab } from "./state/new-tab.js";
import { menuItems } from "./view/menu.js";

/** @import { Context } from "gpui-kit" */

export default class NewMenu extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const tab = new NewTab(cx);
    this.menu = new PopupMenu(cx, () => menuItems(tab));
    agentsOn(tab.machine).find(cx);
  }

  render() {
    return this.menu.render();
  }
}
