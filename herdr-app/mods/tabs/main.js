// @ts-nocheck: Herdr ships this file without types.
// The tab row above the sheet: every open tab, files and terminals together. A
// clone of Herdr 0.1.21's sheet-tabs mod, under the Apache License 2.0 in
// LICENSE. What it adds for files is in files.js, the tab names are in label.js,
// their tooltips in tip.js and the panel buttons in workbench-notes. actions.js
// closes, pins and moves tabs, menu.js has their menu and history.js knows which were shown. Keep the
// rest as shipped, so that a later version is easy to compare. Its SVGs stay in
// sheet-tabs.
import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { Button, h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, checking, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, settings } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "../../shared/sidebar.js";
import { findNode } from "../../shared/layout.js";
import { PanelMemory, enablePanels } from "../../shared/panels.js";
import { fileGlyph } from "../../shared/icons.js";
import { PREVIEW_WORD, label, leadOf as leadIn, showsPreview, tabFiles, tabNotes } from "../../shared/label.js";
import { keepOpen, replacedTabs } from "../../shared/open.js";
import { TabActions, openerNames, pinned, whatOf } from "./actions.js";
import { fileCommands, unsaved, unsavedDot, unsavedMark } from "./files.js";
import { TabHistory } from "./history.js";
import { openItems, tabItems } from "./menu.js";
import { tabTip } from "./tip.js";
import { popupSize } from "../../shared/popup.js";
import { MENU_WIDTH, PopupMenu, menuHeight } from "../../shared/popup-menu.js";

const TAB_HEIGHT = 35;
// The active tab leaves this room for the counts of hidden tabs at both sides, also while they do not
// show: they come and go with its width. Below TIGHT it leaves out the gray texts after its name.
const COUNTS = 90, TIGHT = 180;
const FADE = 36;

// Black or white text, whichever reads better on a program's background.
function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

export default class Tabs extends View {
  init(_props, cx) {
    // Opened as the menu of tabs, or by Herdr as the menu of a terminal.
    if (props()?.menu || props()?.target) {
      this.popup = new PopupMenu(cx, openItems);
      return;
    }
    // Opened as the popup listing tabs scrolled out of view.
    if (props()?.hidden) {
      this.menu = { ids: props().hidden, at: 0, focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.focus.focus();
      return;
    }
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.shown = [];
    this.widths = new Map();
    this.edges = { left: [], right: [] };
    this.overClose = null; // the tab whose × is under the pointer
    this.over = null; // the tab under the pointer
    this.closing = false; // the press began on a ×
    this.marked = new Set(); // tabs chosen with Cmd or Shift
    this.anchor = null; // where a Shift choice starts
    this.history = new TabHistory();
    this.actions = new TabActions(this.history);
    if (checking()) return;
    enablePanels();
    this.panels = new PanelMemory();
    cx.spawn(cx => fileCommands(cx, (command, cx) => this.actions.handle(command, cx)));
  }

  // The scroll position only settles after layout: look once things have moved.
  measure(cx) {
    if (!this.shown.length || this.measuring) return;
    this.measuring = cx.timer.after(30, cx => {
      this.measuring = null;
      // Size observers schedule a fresh measurement when the strip gets space.
      const next = this.hidden(), key = e => `${e.left}|${e.right}|${e.clear?.left}|${e.clear?.right}`;
      if (key(next) !== key(this.edges)) { this.edges = next; cx.notify(); }
    });
  }

  // Tabs at least partly scrolled out of view on each side, nearest first. `clear` has the sides
  // where the active tab is at the edge: a fade there would dim its name or its ×.
  hidden() {
    const off = this.scroll.offset().x, view = this.scroll.viewport_size().width;
    const left = [], right = [];
    if (view <= 0) return { left, right };
    let x = 0, clear;
    for (const { id, active } of this.shown) {
      const w = this.widths.get(id);
      if (w === undefined) return this.edges;
      if (x < off - 1) left.unshift(id);
      else if (x + w > off + view + 1) right.push(id);
      if (active) clear = { left: x - off < FADE, right: off + view - x - w < FADE };
      x += w;
    }
    return { left, right, clear };
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // A plain click shows a tab. Cmd marks single tabs and Shift a range, for the menu and the × of a marked tab.
  click(id, modifiers, cx) {
    const order = this.shown.map(tab => tab.id), active = this.shown.find(tab => tab.active)?.id;
    if (modifiers?.platform || modifiers?.shift) {
      if (!this.marked.size && active) this.marked.add(active);
      if (modifiers.shift) {
        const [from, to] = [order.indexOf(this.anchor ?? active), order.indexOf(id)].sort((a, b) => a - b);
        this.marked = new Set(order.slice(Math.max(0, from), to + 1));
      } else {
        if (!this.marked.delete(id)) this.marked.add(id);
        this.anchor = id;
      }
      if (this.marked.size === 1 && this.marked.has(active)) this.marked.clear();
      cx.notify();
      return;
    }
    this.anchor = id;
    if (this.marked.size) { this.marked.clear(); cx.notify(); }
    run("tab.select", { id });
  }

  /** The marked tabs if this one is among them, else only this one. */
  group(id) {
    return this.marked.has(id) ? this.shown.filter(tab => this.marked.has(tab.id)).map(tab => tab.id) : [id];
  }

  // Each tab keeps the room of its ×, so that no tab moves under the pointer.
  closeButton(c, { dirty, pin, ink, dim, stop }) {
    const id = c.id, shows = c.active || this.over === id, over = this.overClose === id;
    if (!shows) {
      return div().size(12).flex_none().flex().items_center().justify_center().when(dirty, el => el.child(unsavedMark(id, ink))).when(pin && !dirty, el => el.child(svg("mods/workspace-chrome/pin.svg").size(12).text_color(dim)));
    }
    const about = pin ? "Unpin tab" : dirty ? "Close tab, unsaved edits" : "Close tab";
    return div().id(`close-${id}`).flex_none().text_color(dim).hover(s => s.text_color(ink))
      .accessibility_label(about).tooltip(!pin && dirty ? "Close tab (unsaved edits)" : about)
      .on_hover((over, cx) => { this.overClose = over ? id : null; if (dirty) cx.notify(); })
      // The release also reaches the tab, which must not show itself then.
      .on_mouse_down("left", (e, cx) => { this.closing = true; stop(e, cx); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.closing = false;
        if (pin) this.actions.pin([id], false);
        else this.actions.closeTabs(this.group(id));
      })
      .child(dirty && !over ? div().size(12).flex().items_center().justify_center().child(unsavedDot(ink))
        : svg(pin ? "mods/workspace-chrome/pin.svg" : "mods/pane/close.svg").size(12));
  }

  renderMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const allPanes = panes();
    const space = spaces().find(s => s.active), all = space?.tabs ?? [];
    const tabs = all.filter(tab => this.menu.ids.includes(tab.id));
    const leadOf = tab => leadIn(tab, allPanes);
    const files = tabFiles(all, leadOf), notes = tabNotes(all, leadOf, files);
    const pick = tab => { close(); run("tab.select", { id: tab.id }); };
    return v_flex().id("hidden-tabs").role("menu").accessibility_label("Hidden tabs").track_focus(this.menu.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .when(tabs.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if ((e.key === "up" || e.key === "down") && tabs.length) {
          this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;
          if (tabs.length > 9) this.menu.scroll.scroll_to_item(this.menu.at);
        }
        else if (e.key === "enter") { if (tabs[this.menu.at]) pick(tabs[this.menu.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(tabs.map((tab, i) => {
        const lead = leadOf(tab), file = files.get(tab.id), note = notes.get(tab.id);
        const program = lead?.program;
        const name = label(tab, lead, file), dirty = unsaved(allPanes.filter(p => p.tab === tab.id));
        const about = tabTip({ name, file, lead, machine: space.machine, status: tab.status, preview: showsPreview(tab.id, allPanes), pin: pinned(tab.id), dirty });
        return h_flex().id(`hidden-tab-${tab.id}`).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected).aria_active_descendant()).hover(s => s.bg(t.hover)).cursor_pointer()
          .role("menu_item").accessibility_label(about.spoken).tooltip(about.tip).on_click(() => pick(tab))
          .child(file ? fileGlyph(file.name) : div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))))
          .child(div().flex_1().min_w(0).truncate().child(name))
          .when(Boolean(note), el => el.child(div().max_w(110).truncate().text_size(11.5).text_color(t.muted).child(note)))
          .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
          .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])))
          .when(dirty, el => el.child(unsavedMark(tab.id, t.muted)));
      }));
  }

  render(cx) {
    const t = theme();
    if (this.popup) return this.popup.render();
    if (this.menu) return this.renderMenu(t);
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    this.history?.see(spaces(), allPanes, whatOf, replacedTabs());
    // An empty name gives a tab the name of its terminal back.
    for (const id of this.history?.leftNames(spaces(), allPanes, openerNames) ?? []) run("tab.rename", { id, name: "" });
    this.actions?.offerKeys(selected, cx);
    for (const id of this.marked) if (!shown.some(tab => tab.id === id)) this.marked.delete(id);
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.overClose = null; // a close button that goes away reports no exit
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    // In Workbench the toolbar follows, and its buttons bring their own padding.
    const edge = props()?.workbench ? 0 : 12;
    const compact = rowWidth - Math.max(11, lightsPadding) - edge - captions - restore - 28 < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? Math.min(4, edge) : edge;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabWidth = rowWidth - left - right - restore - captionWidth - 28;
    const narrowTab = tabWidth < 145;
    const feet = compact ? 0 : 18, activeWidth = Math.max(Math.min(tabWidth - feet, 127), tabWidth - feet - (shown.length > 1 ? COUNTS : 0));

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    // A full-screen program that paints its own background (black, say) fills the sheet under the
    // active tab: the tab takes that color too, so it still reads as part of the sheet.
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const leadOf = tab => leadIn(tab, allPanes);
    const files = tabFiles(shown, leadOf), notes = tabNotes(shown, leadOf, files);
    // A size that changes here also changes in tabsWidth, in label.js.
    const item = (c, i) => {
      const lead = leadOf(c), file = files.get(c.id), note = notes.get(c.id);
      const program = lead?.program;
      const name = label(c, lead, file);
      const onTab = allPanes.filter(p => p.tab === c.id);
      const dirty = unsaved(onTab);
      const pin = pinned(c.id), marked = this.marked.has(c.id);
      const preview = showsPreview(c.id, allPanes);
      const about = tabTip({ name, file, lead, machine: space.machine, status: c.status, preview, pin, dirty });
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab, tight = c.active && activeWidth < TIGHT;
      const gray = sheetInk && c.active ? ink : t.muted;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, activeWidth))))
        .role("tab").aria_selected(c.active).accessibility_label(about.spoken).tooltip(about.tip)
        .when(marked && !programSheet, el => el.bg(t.selected))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_hover((over, cx) => { this.over = over ? c.id : this.over === c.id ? null : this.over; if (!c.active) cx.notify(); })
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          this.pressed = c.id;
          this.closing = false; // a press on a × can end outside the row
          if (e.click_count !== 2 || e.modifiers?.platform || e.modifiers?.shift) return;
          // As in VS Code, a double click keeps a preview.
          if (preview) for (const p of onTab) { if (p.name) keepOpen(p.name); }
          else run("tab.rename", { id: c.id });
        })
        .on_mouse_up("left", (e, cx) => {
          const from = this.pressed; this.pressed = null;
          if (this.closing) { this.closing = false; return; }
          if (from && from !== c.id && shown.some(tab => tab.id === from)) this.actions.move(from, i + 1);
          else this.click(c.id, e?.modifiers, cx);
        })
        .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); this.middle = c.id; })
        .on_mouse_up("middle", (_e, cx) => {
          cx.stop_propagation();
          if (this.middle === c.id) this.actions.closeTabs([c.id]);
          this.middle = null;
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          const ids = this.group(c.id);
          openOverlay({ mod: "workbench-tabs", kind: "popup", width: MENU_WIDTH, height: menuHeight(tabItems(ids)), props: { menu: ids } });
        })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .when(Boolean(file), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6).child(fileGlyph(file.name))))
        .child(div().min_w(0).max_w(170).truncate().when(preview, el => el.italic()).child(name))
        .when(Boolean(note) && !tight, el => el.child(div().min_w(0).max_w(110).truncate().text_size(11.5).text_color(gray).child(note)))
        .when(preview && !tight, el => el.child(div().flex_none().text_size(11.5).text_color(gray).child(PREVIEW_WORD)))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        // VS Code's way: the dot, or the pin, has the place of the ×, which comes back under the pointer.
        .when(squeeze && dirty, el => el.child(unsavedMark(c.id, ink)))
        .when(!squeeze, el => el.child(this.closeButton(c, { dirty, pin, ink, dim: closeInk ?? t.dim, stop })));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        // A rename or status dot on this or an earlier tab can push the active one out.
        .on_size_change((size, cx) => {
          this.widths.set(c.id, size.width / settings().zoom);
          if (i <= active) { this.scroll.scroll_to_item(active); cx.notify(); }
          this.measure(cx);
        })
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    this.shown = shown;
    const ids = new Set(shown.map(tab => tab.id));
    for (const id of this.widths.keys()) if (!ids.has(id)) this.widths.delete(id);
    if (!shown.length) {
      this.measuring?.cancel();
      this.measuring = null;
      this.edges = { left: [], right: [] };
    }
    const shape = `${[...ids]}|${selected}|${this.rowWidth}`;
    if (shape !== this.shape) { this.shape = shape; this.measure(cx); }
    const hiddenLeft = this.edges.left.filter(id => ids.has(id)), hiddenRight = this.edges.right.filter(id => ids.has(id));
    // How many tabs are off that side; a click lists them.
    const more = (side, hidden) => div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center().when(side === "left", el => el.mr(4)).when(side === "right", el => el.ml(4).mr(6))
      .child(h_flex().id(`more-${side}`).h(22).px(7).items_center().rounded(11).text_size(11.5).font_medium()
        .bg(t.raised).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label(`${hidden.length} more tabs`).tooltip(`${hidden.length} more`)
        .on_mouse_down("left", stop).on_click(() => openOverlay({ mod: "workbench-tabs", kind: "popup",
          ...popupSize(320, Math.min(310, hidden.length * 31 + 10)), props: { hidden } }))
        .child(side === "left" ? `‹ ${hidden.length}` : `${hidden.length} ›`));
    const rect = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
    const fade = side => div().absolute().top(0).h_full().w(FADE).when(side === "left", el => el.left(0)).when(side === "right", el => el.right(0))
      .child(globalThis.window.paint_path(rect, Background.linear_gradient(side === "left" ? 270 : 90, `${t.chrome}00`, t.chrome)).absolute().top(0).left(0).size_full());
    this.panels?.sync(space?.id, root, cx);
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; this.closing = false; })
      .on_scroll_wheel((e, cx) => { this.wheel(e); this.measure(cx); })
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .when(hiddenLeft.length > 0, el => el.child(more("left", hiddenLeft)))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").role("tab_list").accessibility_label("Tabs").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } this.measure(cx); })
          .children(shown.map(item)))
        .when(hiddenLeft.length > 0 && !this.edges.clear?.left, el => el.child(fade("left")))
        .when(hiddenRight.length > 0 && !this.edges.clear?.right, el => el.child(fade("right"))))
      .when(hiddenRight.length > 0, el => el.child(more("right", hiddenRight)))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "workbench-menu", kind: "popup", width: 250, height: 543 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
