// The bar at the left edge: a button for each view of the sidebar, and at its foot Accounts, the computer and
// Settings. It always shows, and while the sidebar is closed it has the agents too, see marks.js. host.js says what it does for a hidden list.
import { div, svg } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { checking, layout, nextCommand, openOverlay, run, setShared, spaces, updates, window } from "herdr";
import { ACCOUNTS, join, show, sidebar } from "./host.js";
import { agentMarks } from "./marks.js";
import { nextWaiting, placeName } from "./model.js";
import { chromeIcon } from "./menus.js";
import { RowFocus } from "../../shared/focus.js";
import { findNode } from "../../shared/layout.js";
import { countWords } from "../../shared/live.js";
import { spacesIcon } from "../../shared/paths.js";
import { popupSize } from "../../shared/popup.js";
import { followRuns } from "../../shared/runs.js";
import { shortcut } from "../../shared/shortcut.js";
import { SIDEBAR } from "../../shared/sidebar.js";
import { PROJECTS, VIEW_NAMES, currentView, listShown, openView, projectList, toggleView } from "../../shared/views.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { OverlaySpec } from "herdr" */
/** @import { Item, Jump } from "./model.js" */
/** @import { Palette } from "./menus.js" */
/** @import { Start } from "./main.js" */
/** @import { Project, View } from "../../shared/views.js" */
/** `on`: it is the one that shows. `mark`: a color of a dot at its corner. @typedef {{ id: string, tip: string, icon: string, on?: boolean, mark?: import("gpui-kit").Color | null, click: (cx: Context) => void }} BarButton */

// The icon of the view that shows is filled. A list has nothing to fill, so its lines are heavier.
/** @type {{ view: View, icon: string, filled: string, command: string }[]} */
const VIEWS = [
  { view: "spaces", icon: chromeIcon("layers"), filled: spacesIcon("layers-filled"), command: "workbench-spaces.view-spaces" },
  { view: "sessions", icon: spacesIcon("list"), filled: spacesIcon("list-bold"), command: "workbench-spaces.view-sessions" },
  { view: "files", icon: chromeIcon("files"), filled: spacesIcon("files-filled"), command: "workbench-notes.files" },
];

/** @param {string} name @param {string} command */
const withKey = (name, command) => {
  const key = shortcut(command);
  return key ? `${name} (${key})` : name;
};

/** @param {RowFocus} focus @param {BarButton} button @param {Palette} t */
function barButton(focus, { id, tip, icon, on = false, mark = null, click }, t) {
  const handle = focus.handle(id);
  return Button.new(id).relative().size(32).flex().flex_none().items_center().justify_center().rounded(7).cursor_pointer()
    .text_color(on ? t.foreground : t.muted).selected(on).when(on, (el) => el.bg(t.selected))
    .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
    .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
    .tooltip(tip).accessibility_label(tip)
    .when(Boolean(handle), (el) => el.track_focus(handle))
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); focus.pointerPressed(id, cx); })
    .on_click((_e, cx) => click(cx))
    .child(svg(icon).size(18).flex_none())
    .when(Boolean(mark), (el) => el.child(div().absolute().right(2).top(2).size(7).rounded_full().bg(mark)));
}

/** @param {string} id @param {string} label */
const column = (id, label) => v_flex().id(id).role("toolbar").accessibility_label(label).size_full().items_center().gap(6);

/** What the Explorer shows: each row of Spaces that has a folder. @param {Item[]} items @returns {Project[]} */
export function projectsOf(items) {
  return items.flatMap(({ group, place }) => {
    const places = (group ? group.places : [place]).filter((x) => x.path)
      .map((x) => ({ path: x.path, on: x.machine || null, branch: x.branch || null, label: placeName(x) }));
    // A pinned repo has no open checkout, and its pin names one.
    if (group && !group.places.length && group.path) places.push({ path: group.path, on: null, branch: null, label: group.path.split("/").pop() });
    return places.length ? [{ key: (group ?? place).key, name: group ? group.label : placeName(place), places }] : [];
  });
}

export class Bar {
  /** @param {Context} cx */
  constructor(cx) {
    this.focus = new RowFocus(cx.focus_handle());
    /** @type {Jump} */
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    this.closed = false; // the sidebar, as the last render saw it
    this.host = join("bar", this);
    if (checking()) return;
    this.host.start(this, cx);
    followRuns(cx);
    // The cards say how long an agent waits.
    cx.timer.every(30_000, (cx) => { if (this.closed && window()?.visible) cx.notify(); });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus.focusCommand(`view-${currentView()}`);
        else if (this.host.takes(this)) this.command(command, cx);
        cx.notify();
      }
    });
  }

  close() {
    for (const handle of this.focus.handles.values()) handle.release();
    this.focus.menuFocus.release();
    this.host.leave(this);
  }

  /** @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "next-waiting") this.showNextWaiting();
    else if (command === "return-search") {
      // The list has that search, and it takes a moment to show.
      openView("sessions");
      cx.timer.after(300, () => run("workbench-spaces.return-search:shown"));
    } else this.host.command(command, this, cx);
  }

  showNextWaiting() {
    const next = nextWaiting(sidebar(spaces()), this.jump);
    this.jump = next.jump;
    if (next.row) show(next.row);
  }

  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    this.focus.overlayOpening();
    openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
  }

  /** @param {Start} props */
  openStart(props) {
    this.showOverlay(this.host.startSpec(props));
  }

  /** Tell the Explorer the projects. Until the first read of the pins, it keeps the last ones. @param {Item[]} items @param {Context} cx */
  share(items, cx) {
    if (!this.host.startData.pinsAt) return;
    const projects = projectsOf(items);
    if (JSON.stringify(projects) !== JSON.stringify(projectList())) cx.timer.after(0, () => setShared(PROJECTS, projects));
  }

  /** @param {Context} cx @param {Palette} t */
  render(cx, t) {
    const root = layout(), { host } = this, sp = spaces();
    host.listShown = listShown(root);
    host.startData.refreshPins(cx);
    const state = sidebar(sp, host.startData.pins);
    if (host.works(this)) host.track(sp, state, cx);
    this.share(state.items, cx);
    this.closed = Boolean(findNode(root, SIDEBAR.id)?.hidden);
    const shown = this.closed ? null : currentView(root);
    const needs = state.waiting.find(([status]) => status === "blocked")?.[1] ?? 0;
    const views = VIEWS.map(({ view, icon, filled, command }) => {
      const on = view === shown, urgent = view === "spaces" && needs > 0;
      const name = withKey(on ? `Close ${VIEW_NAMES[view]}` : VIEW_NAMES[view], command);
      return barButton(this.focus, {
        id: `view-${view}`, icon: on ? filled : icon, on, mark: urgent ? t.blocked : null,
        tip: urgent ? `${name}, ${needs} ${countWords("blocked", needs)}` : name, click: () => toggleView(view),
      }, t);
    });
    const find = barButton(this.focus, {
      id: "go-to-file", icon: chromeIcon("search"), tip: withKey("Go to file", "workbench-tabs.find"), click: () => { run("workbench-tabs.find"); },
    }, t);
    const marks = this.closed ? agentMarks(this.focus, state.items, t) : [];
    this.focus.sync(cx);
    return column("workbench-bar", "Views").on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      .children(views).child(find).children(marks);
  }
}

export class Foot {
  /** @param {Context} cx */
  constructor(cx) {
    this.focus = new RowFocus(cx.focus_handle());
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") {
        this.focus.focusCommand("bar-accounts");
        cx.notify();
      }
    });
  }

  close() {
    for (const handle of this.focus.handles.values()) handle.release();
    this.focus.menuFocus.release();
  }

  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    this.focus.overlayOpening();
    openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
  }

  /** @param {Context} cx @param {Palette} t @returns {Element} */
  render(cx, t) {
    const machine = spaces().find((s) => s.active)?.machine ?? null, { app, mode } = updates();
    const update = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));
    /** @type {BarButton[]} */
    const buttons = [
      { id: "bar-accounts", icon: spacesIcon("users"), tip: "Accounts and usage", click: () => this.showOverlay(ACCOUNTS) },
      {
        id: "bar-computer", icon: chromeIcon(machine ? "server" : "monitor"), tip: `Computer: ${machine ?? "this one"}`,
        click: () => this.showOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } }),
      },
      { id: "bar-settings", icon: chromeIcon("settings"), tip: update ? "Settings, an update is ready" : "Settings", mark: update ? t.accent : null, click: () => { run("app.settings"); } },
    ];
    const foot = column("workbench-bar-foot", "Accounts, computer and settings").on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      .children(buttons.map((button) => barButton(this.focus, button, t)));
    this.focus.sync(cx);
    return foot;
  }
}
