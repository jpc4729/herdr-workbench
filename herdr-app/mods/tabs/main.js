// The row of tabs above the sheet: every open tab, files and terminals together. From Herdr 0.1.21's sheet-tabs mod, under the
// Apache License 2.0 in LICENSE. Its SVGs stay in sheet-tabs.
//
// facts.js knows what a tab has and says, and view/tab.js draws it. view/strip.js has the row that scrolls and view/hidden.js the tabs that
// it has no room for. files/global.js keeps the list of the files that show in all spaces. view/pointer.js has the clicks, drags and the wheel, and view/sizes.js the widths. actions.js closes, pins and
// moves tabs, keys.js sets keys, view/menu.js has the menus and history.js knows which tabs were shown. view/room.js keeps the sheet
// wide enough. The panel button at the end is of workbench-notes.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, layout, openOverlay, panes, props, run, spaces, theme, window as appWindow } from "herdr";
import { selectTab } from "../../shared/window/files/global.js";
import { replacedTabs } from "../../shared/window/files/open.js";
import { findNode } from "../../shared/window/layout/tree.js";
import { PanelMemory, enablePanels } from "../../shared/window/layout/panels.js";
import { SIDEBAR, closeRail, toggleSidebar } from "../../shared/window/layout/sidebar.js";
import { iconButton } from "../../shared/ui/controls/button.js";
import { giveKeyboardBack } from "../../shared/ui/keyboard.js";
import { RowFocus } from "../../shared/ui/lists/focus.js";
import { ICON, chromeIcon } from "../../shared/ui/icon.js";
import { PopupMenu, menuHeight, menuSize } from "../../shared/ui/layout/menu.js";
import { NEW_MENU_SIZE, popupSize } from "../../shared/ui/layout/popup.js";
import { BUTTON, captionSizes } from "../../shared/window/layout/tabs.js";
import { TabActions } from "./actions.js";
import { openerNames, rowFacts, whatOf } from "./facts.js";
import { fileCommands } from "./files/commands.js";
import { GlobalFiles } from "./files/global.js";
import { HiddenMenu, countButton } from "./view/hidden.js";
import { TabHistory } from "./history.js";
import { openItems, tabItems } from "./view/menu.js";
import { TabPointer } from "./view/pointer.js";
import { Room } from "./view/room.js";
import { COUNT, TAB_HEIGHT, belowRow, rowSizes } from "./view/sizes.js";
import { Strip, fade } from "./view/strip.js";
import { drawTab, sheetColor } from "./view/tab.js";

/** @import { AsyncContext, Context, Element } from "gpui-kit" */
/** @import { SpaceInfo } from "herdr" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Facts } from "./facts.js" */
/** @import { RowSizes } from "./view/sizes.js" */
/** @import { End } from "./view/strip.js" */

const GLYPH = 15;

export default class Tabs extends View {
  /** The menu of tabs or of a terminal, or the list of hidden tabs, when it is the view of a popup. @type {PopupMenu | null} */
  popup = null;
  /** In the px of the window. */
  width = Infinity;
  /** The first render has not come yet. @type {RowSizes | null} */
  sizes = null;
  /** What had the keyboard when the open popup opened. @type {string | null} */
  from = null;

  /** @param {unknown} _props @param {AsyncContext} cx */
  init(_props, cx) {
    const { menu, target, hidden } = props() ?? {};
    // Herdr opens the menu of a terminal.
    if (menu || target) this.popup = new PopupMenu(cx, openItems);
    else if (hidden) this.popup = new HiddenMenu(cx, hidden);
    if (this.popup) return;
    this.strip = new Strip();
    this.focus = new RowFocus(cx.focus_handle());
    this.history = new TabHistory();
    this.globals = new GlobalFiles();
    this.actions = new TabActions(this.history, this.globals, () => this.opening());
    this.pointer = new TabPointer(this.actions);
    this.panels = new PanelMemory();
    this.room = new Room();
    if (checking()) return;
    enablePanels();
    cx.spawn((cx) => fileCommands(cx, (command, cx) => this.command(command) || this.actions.handle(command, cx)));
  }

  /** The tab or the button of the row that has the keyboard. */
  keyed() {
    return this.focus.listed.find((id) => this.focus.handles.get(id)?.is_focused()) ?? null;
  }

  /** The commands that need the row. Whether it is one of them. @param {string} command */
  command(command) {
    const shown = this.strip.ids[this.strip.at];
    if (command === "focus") {
      // From a pane, or from a popup that closed over the row.
      this.focus.focusCommand(this.focus.handles.has(this.from) ? this.from : shown);
      this.from = null;
    }
    else if (command === "new-tab") this.openNew();
    else if (command === "menu") { if (shown) this.openMenu(shown); }
    else return false;
    return true;
  }

  /** Before a popup or a question, which gives the keyboard back when it closes: to the row only if the row had it. @param {boolean} [keys] */
  opening(keys) {
    this.from = this.keyed();
    this.focus.overlayOpening(keys);
  }

  /** @param {Parameters<typeof openOverlay>[0]} spec @param {number} [x] from the start of the row. Without it, it opens at the pointer. */
  open({ width, height, ...spec }, x) {
    this.opening(x === undefined ? false : undefined);
    const size = popupSize(width, height);
    openOverlay({ ...spec, kind: "popup", ...size, ...(x === undefined ? {} : { at: belowRow(x, size.width) }) });
  }

  /** From the start of the row to a tab, or to the end of the last one. @param {string} [id] */
  placeOf(id) {
    return this.sizes.start + (this.strip.hidden("left").length ? COUNT.width + COUNT.left : 0) + this.strip.placeOf(id);
  }

  openNew() {
    this.open({ mod: "workbench-menu", ...NEW_MENU_SIZE }, this.placeOf() + (this.strip.hidden("right").length ? COUNT.width + COUNT.right : 0));
  }

  /** The menu of a tab, or of all marked ones. @param {string} id @param {"pointer"} [at] else it opens below the tab */
  openMenu(id, at) {
    const ids = this.pointer.group(id);
    this.open({ mod: "workbench-tabs", ...menuSize(tabItems(ids)), props: { menu: ids } }, at ? undefined : this.placeOf(id));
  }

  /** @param {End} end */
  openHidden(end) {
    const hidden = this.strip.hidden(end), rows = hidden.map((id) => ({ label: id, run() {} }));
    this.open({ mod: "workbench-tabs", width: 320, height: menuHeight([rows]), props: { hidden } }, end === "left" ? this.sizes.start : this.placeOf());
  }

  /** The keys on a tab that has the keyboard. Enter and Shift F10 are of RowFocus. @param {import("gpui-kit").KeyEvent} e @param {Context} cx */
  key(e, cx) {
    const { ids } = this.strip, at = ids.indexOf(this.keyed());
    if (at < 0) return;
    if (e.keystroke === "escape") giveKeyboardBack();
    else {
      const next = { left: at - 1, right: at + 1, home: 0, end: ids.length - 1 }[e.keystroke];
      if (next === undefined) return;
      const to = Math.max(0, Math.min(ids.length - 1, next));
      this.focus.enter(ids[to]);
      this.strip.showTab(to);
      this.strip.measure(cx);
      cx.notify();
    }
    cx.stop_propagation();
  }

  /** What the row does with each change of the tabs and of the layout. @param {SpaceInfo | undefined} space @param {Facts[]} tabs @param {Context} cx */
  follow(space, tabs, cx) {
    const root = layout(), all = panes(), list = spaces(), ids = tabs.map(({ id }) => id), at = tabs.findIndex(({ tab }) => tab.active);
    this.history.see(list, all, whatOf, replacedTabs());
    // An empty name gives a tab the name of its terminal back.
    for (const id of this.history.leftNames(list, all, openerNames)) run("tab.rename", { id, name: "" });
    this.actions.offerKeys(ids[at], cx);
    closeRail(findNode(root, SIDEBAR.id));
    this.pointer.sync(tabs.filter(({ away }) => !away).map(({ id }) => id), ids[at]);
    if (this.strip.sync(ids, at, this.width, cx)) this.pointer.overClose = null; // a × that goes away reports no exit
    // A panel that only has no room is still the choice for its space.
    this.panels.space ??= space?.id;
    if (!this.room.holdsPanel(root) || space?.id !== this.panels.space) this.panels.sync(space?.id, root, cx);
    this.room.watch(space?.id, cx);
  }

  /** A button of the row. A press leaves the keyboard on its pane. @param {Parameters<typeof iconButton>[0]} button @param {Theme} t */
  button(button, t) {
    const handle = this.focus.handle(button.id);
    return iconButton({ size: BUTTON, glyph: GLYPH, inRow: true, ...button }, t).when(Boolean(handle), (el) => el.track_focus(handle))
      .on_mouse_down("left", (_e, cx) => this.focus.pointerPressed(button.id, cx));
  }

  /** The count of hidden tabs at an end. @param {End} end @param {Theme} t @returns {Element[]} */
  count(end, t) {
    const count = this.strip.hidden(end).length, id = `more-${end}`;
    if (!count) return [];
    const handle = this.focus.handle(id), box = div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center();
    return [(end === "left" ? box.mr(COUNT.left) : box.ml(4).mr(COUNT.right - 4)).child(countButton(end, count, () => this.openHidden(end), t)
      .when(Boolean(handle), (el) => el.track_focus(handle)).on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.focus.pointerPressed(id, cx); }))];
  }

  /** The buttons of the window, where the system draws none. @param {boolean} compact @param {Theme} t @returns {Element[]} */
  captions(compact, t) {
    const w = appWindow(), { windows, size: full } = captionSizes(w), size = compact ? 20 : full;
    if (!w?.buttons) return [];
    /** @param {string} id @param {string} glyph @param {string} about @param {string} command */
    const button = (id, glyph, about, command) => iconButton({ id, icon: `mods/tabs/win-${glyph}.svg`, about, size, glyph: windows && !compact ? 16 : 14, inRow: true, press: () => { run(command); } }, t)
      .when(!windows, (el) => el.rounded(size / 2).bg(t.raised));
    return [h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center().ml(compact ? 0 : 16).gap(compact ? 4 : 8)
      .child(button("minimize", "min", "Minimize", "window.minimize"))
      .child(button("maximize", w.maximized ? "restore" : "max", w.maximized ? "Restore" : "Maximize", "window.maximize"))
      .child(button("close-window", "close", "Close window", "window.close"))];
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.popup) return this.popup.render();
    const t = /** @type {Theme} */ (theme()), space = spaces().find((s) => s.active), { strip, focus, pointer } = this;
    this.globals.follow((tab) => this.actions.pin([tab], true), cx);
    const tabs = space ? rowFacts(space, (key) => this.globals.leaving.has(key)) : [];
    this.follow(space, tabs, cx);
    const sizes = this.sizes = rowSizes({ width: this.width, tabs: tabs.length, edge: props()?.workbench ? 0 : 12 });
    /** @type {import("./view/tab.js").Row} */
    const row = {
      t, sizes, sheet: sheetColor(tabs[strip.at]), pointer, focus,
      openMenu: (id, at) => this.openMenu(id, at), select: selectTab,
    };
    // Tab reaches one of the tabs, and ← and → go to the others.
    const keyed = this.keyed(), stop = strip.ids.includes(keyed) ? keyed : strip.ids[strip.at];
    const list = h_flex().id("tab-scroll").role("tab_list").accessibility_label("Tabs").h_full().items_end().overflow_x_scroll().track_scroll(strip.scroll)
      .on_size_change((_size, cx) => {
        if (strip.at >= 0) cx.notify();
        strip.showTab();
        strip.measure(cx);
      })
      .on_key_down((e, cx) => this.key(e, cx))
      .children(tabs.map((facts) => drawTab(facts, row, facts.id === stop).on_size_change(({ width }, cx) => strip.sized(facts.id, width, cx))));
    const drawn = h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(sizes.left).pr(sizes.right)
      .on_size_change(({ width }, cx) => {
        if (width === this.width) return;
        this.width = width;
        cx.notify();
      })
      .on_window_mouse_move((e) => { if (e.pressed_button !== "left") pointer.pressed = null; })
      .on_mouse_up("left", () => pointer.drop())
      .on_key_down((e, cx) => focus.keyMoved(e, cx))
      .on_scroll_wheel((e, cx) => { pointer.wheel(e); strip.measure(cx); })
      .when(sizes.closed, (el) => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(this.button({ id: "restore-sidebar", icon: chromeIcon("sidebar"), about: "Show sidebar", press: toggleSidebar }, t))))
      .children(this.count("left", t))
      .child(div().relative().flex_initial().min_w(0).h_full().child(list)
        .children(/** @type {End[]} */ (["left", "right"]).filter((end) => strip.fades(end)).map((end) => fade(end, t))))
      .children(this.count("right", t))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(this.button({ id: "tab-new", icon: ICON.add, about: "New terminal, agent or worktree", press: () => this.openNew() }, t)))
      .child(div().flex_1())
      .children(this.captions(sizes.compact, t));
    focus.sync(cx);
    return drawn;
  }
}
