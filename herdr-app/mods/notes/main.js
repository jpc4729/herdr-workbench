// Notes is also the frame of the window: the Git button beside the tabs, the rail at the right edge with the commands of
// all panels, and the floating Stickies. Each of these three blocks has its own copy of this view.
import { View, div } from "gpui-kit";
import { checking, nextCommand, props, theme } from "herdr";
import { location } from "../../shared/window/last-terminal.js";
import { openInsights } from "../../shared/window/insights.js";
import { toggleArtifacts } from "../../shared/window/layout/artifact-pane.js";
import { PANELS, openPanel } from "../../shared/window/layout/panels.js";
import { openView } from "../../shared/window/layout/views.js";
import { RecentNotes } from "./state/recent.js";
import { STOP, SharpenTyped } from "./state/sharpen-typed.js";
import { TRASH, trashNote } from "./state/trash.js";
import { VoiceCard } from "./state/voice.js";
import { newSticky, toggleStickies } from "./stickies/state/shown.js";
import { Float } from "./stickies/view/float.js";
import { drawRail } from "./view/rail.js";
import { drawToolbar } from "./view/toolbar.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { RailState } from "./view/rail.js" */

export default class Notes extends View {
  /** @type {Float | { render(t: Theme, cx: Context): Element, close?(): void } | null} */
  block = null;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const part = props()?.part;
    if (part === "tools") this.block = { render: drawToolbar };
    else if (part === "stickies") this.block = new Float();
    else if (part === "rail") {
      const rail = { recent: new RecentNotes(), sharpen: new SharpenTyped(), voice: new VoiceCard() };
      this.block = { ...rail, render: (t, cx) => drawRail(rail, t, cx) };
      // The rail always shows, so it takes the commands of all.
      if (!checking()) cx.spawn(async (cx) => { for (;;) this.command(rail, await nextCommand(), cx); });
    }
  }

  async close() {
    await this.block?.close?.();
  }

  /** @param {RailState} rail @param {string} command some have an argument after a colon @param {Context} cx */
  command({ recent, sharpen, voice }, command, cx) {
    const at = command.indexOf(":"), name = at < 0 ? command : command.slice(0, at), arg = at < 0 ? undefined : command.slice(at + 1);
    switch (name) {
      case "insights": return openInsights();
      case "artifacts": return toggleArtifacts();
      case "notes": return recent.toggle(cx);
      case TRASH: return void (arg && trashNote(arg, cx));
      case "stickies": return toggleStickies();
      case "new-sticky": return newSticky();
      case "voice": case "talk": return voice.talk(name === "voice", cx);
      case "sharpen-typed": return sharpen.start(cx);
      case STOP: return sharpen.stop(cx, arg);
      // An older version had the files in a panel, so its key stays.
      case "files": return openView("files");
      default: if (PANELS.some((panel) => panel.id === name)) openPanel(name);
    }
  }

  /** @param {Context} cx */
  render(cx) {
    location(); // remember the last terminal, also while the panels that follow it are hidden
    return this.block?.render(/** @type {Theme} */ (theme()), cx) ?? div();
  }
}
