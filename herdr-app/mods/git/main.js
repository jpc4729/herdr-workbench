// The Git settings and output dialog. workbench-spaces opens it with the props of `Props`, where `repo` is owner/repo and `path` a local checkout
// of it. Opened with no path (`mod.open workbench-git`), it uses the folder of the focused terminal.
import { View } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, focused, props, run, theme, window } from "herdr";
import { viewTabs } from "../../shared/ui/controls/tabs.js";
import { focusAgain } from "../../shared/ui/keyboard.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";
import { GitLog } from "./state/output.js";
import { RepoSettings } from "./state/settings.js";
import { outputTab } from "./view/output.js";
import { settingsTab } from "./view/settings.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @typedef {"settings" | "output"} TabId */
/** @typedef {{ tab?: TabId, repo?: string, path?: string }} Props */

/** @type {[TabId, string][]} */
const TABS = [["settings", "Settings"], ["output", "Output"]];
const LOG_EVERY = 3000;

export default class Git extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { tab, repo = null, path = null } = /** @type {Props} */ (props() ?? {});
    this.size = overlaySize();
    /** @type {TabId} */
    this.tab = tab === "output" ? "output" : "settings";
    const lost = () => this.handle.focus(); // what the user pressed goes away, and GPUI would drop the keyboard
    this.settings = new RepoSettings(repo, lost);
    this.log = new GitLog(Boolean(path), lost);
    this.moved = false; // the user went to another control
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    focusAgain(cx, () => { if (!this.moved) this.handle.focus(); });
    cx.spawn(async (cx) => {
      await this.settings.locate(path ?? focused()?.cwd ?? null, Boolean(path));
      this.log.start(this.settings.checkout, cx);
      await this.settings.read();
      cx.notify();
    });
    cx.timer.every(LOG_EVERY, (cx) => {
      if (this.tab === "output" && window()?.visible !== false) this.log.read(cx);
    });
  }

  closeDialog = () => closeOverlay(props().overlay);

  openTerminal = () => {
    this.closeDialog();
    run("space.new", { folder: this.settings.checkout, machine: "" });
  };

  /** @param {TabId} tab @param {Context} cx */
  showTab(tab, cx) {
    this.tab = tab;
    if (tab === "output" && this.log.rows) this.log.read(cx);
    cx.notify();
  }

  // The dialog's fixed height holds both tabs, so a switch never resizes it.
  render() {
    const t = /** @type {Theme} */ (theme()), { width, height } = overlaySize(this.size), narrow = width < 410, short = height < 180;
    return dialogFrame("workbench-git", t, { tight: short || narrow })
      .on_key_down((e, cx) => {
        if (e.key === "tab") this.moved = true;
        if (e.key !== "escape") return;
        this.closeDialog();
        cx.stop_propagation();
      })
      .on_mouse_down("left", () => { this.moved = true; })
      .when(!short, (el) => el.child(dialogTitle("Git settings and output", this.closeDialog, t)))
      .child(h_flex().flex_none().child(viewTabs({ id: "rg-tabs", label: "Git", options: TABS, current: this.tab, choose: (tab, cx) => this.showTab(tab, cx), handle: this.handle }, t)))
      .child(v_flex().id("rg-panel").flex_1().min_h(0).role("tab_panel").accessibility_label(TABS.find(([id]) => id === this.tab)[1])
        .child(this.tab === "settings" ? settingsTab(this.settings, narrow, t) : outputTab(this.log, { narrow, short, openTerminal: this.openTerminal }, t)));
  }
}
