// CPU, RAM and free disk space in the bar, and the Processes dialog, which has its own live readings while it is open.
import { View } from "gpui-kit";
import { openOverlay, props, theme } from "herdr";
import { popupSize } from "../../shared/ui/layout/popup.js";
import { ProcessDialog, SIZE } from "./processes/view/dialog.js";
import { Bar } from "./state/bar.js";
import { drawBar } from "./view/bar.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

const openProcesses = () => { openOverlay({ mod: "workbench-vitals", kind: "dialog", ...popupSize(SIZE.width, SIZE.height) }); };

export default class Vitals extends View {
  bar = new Bar();
  /** @type {ProcessDialog | null} */
  dialog = null;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    if (props()?.overlay) this.dialog = new ProcessDialog(cx);
    else this.bar.follow(cx);
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    this.bar.follow(cx);
    return drawBar(this.bar, openProcesses, /** @type {Theme} */ (theme()));
  }
}
