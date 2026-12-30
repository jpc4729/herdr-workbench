// Notes is also the frame of the window: the buttons of the top bar, the rail at
// the right edge with the commands of all panels, and the floating Stickies. The
// top bar, the rail and the Stickies each have their own copy.
import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, layout, nextCommand, notify, panes, props, run, setShared, settings, shared, spaces, theme, window as appWindow } from "herdr";
import { artifactPane, toggleArtifacts } from "../../shared/artifact-pane.js";
import { insightsPane, openInsights } from "../../shared/insights.js";
import { tabsWidth, textWidth } from "../../shared/label.js";
import { findNode as findLayoutNode } from "../../shared/layout.js";
import { location } from "../../shared/last-terminal.js";
import { notesFolder } from "../../shared/notes.js";
import { EDITOR, errorMessage, keyPath } from "../../shared/open.js";
import { PANELS, enabledPanels, openPanel, openPanels, togglePanel } from "../../shared/panels.js";
import { shortcut } from "../../shared/shortcut.js";
import { barWidth } from "../../shared/sidebar.js";
import { openView } from "../../shared/views.js";
import { listening, press } from "../../shared/voice.js";
import { QuickSharpen, STOP } from "./quick.js";
import { RecentNotes, TRASH } from "./recent.js";
import { Stickies } from "./stickies.js";

/** @import { Color, Context, Element } from "gpui-kit" */

const visibility = "workbench-notes.stickies";
const NEW_STICKY = "workbench-notes.new-sticky"; // when the palette asked for one
const FRESH = 5000; // an older request is from before a restart
const BEHIND = 200;

const ICON = 28;
const ICONS = ICON + 10; // Git and the end
const RAIL_EDGE = 4; // beside the buttons of the rail, which is 36 px wide
const RING = 1; // the border that shows which button has the keyboard
const ACTIVE_TAB = 145; // below this, workbench-tabs leaves parts of the active tab out

const activeSpace = () => spaces().find((s) => s.active);
const activeTab = () => activeSpace()?.tabs.find((t) => t.active);

/** @param {string} folder */
function noteShown(folder) {
  const tab = activeTab();
  const pane = tab && panes().find((p) => p.tab === tab.id && p.focused);
  return pane?.mod === EDITOR && keyPath(pane.name ?? "").startsWith(`${folder}/`);
}

function insightsShown() {
  const pane = insightsPane();
  return Boolean(pane) && pane.tab === activeTab()?.id;
}

const stickiesShown = () => shared(visibility) === true;
const toggleStickies = () => setShared(visibility, !stickiesShown());
function newSticky() {
  setShared(NEW_STICKY, Date.now());
  setShared(visibility, true);
}

/** @param {ReturnType<typeof findLayoutNode>} node */
const visibleWidth = (node) => node?.hidden ? 0 : node?.size?.px ?? 0;

// The native float supplies the frame and insets. Keep the prompt clear
// below the list, including in a short window with the sidebar folded.
function floatingSize() {
  const root = layout(), sidebar = findLayoutNode(root, "sidebar"), panel = findLayoutNode(root, "panel");
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  const rail = findLayoutNode(root, "rail");
  const room = width / zoom - barWidth(root) - visibleWidth(sidebar) - visibleWidth(panel) - visibleWidth(rail);
  const outerWidth = Math.min(302, room - 26); // cards of 288 px
  const outerHeight = Math.min(440, Math.max(124, height / zoom - 196));
  return { width: Math.max(0, outerWidth - 2), height: outerHeight - 12 };
}

/** The room for the buttons that leaves the tabs their own. @param {number} zoom @param {number} tabs */
function toolbarRoom(zoom, tabs) {
  if (checking()) return 1000;
  const root = layout(), sidebar = visibleWidth(findLayoutNode(root, "sidebar")), left = barWidth(root) + sidebar;
  // As in workbench-tabs: the window's buttons, "Show sidebar" and "+".
  const around = Math.max(11, 76 / zoom - left) + (sidebar ? 0 : 28) + 28;
  return Math.max(ICONS, Math.floor(window.viewport_size().width / zoom - left - around - tabs));
}

/** `hint`: whether the name shows below the pointer. `down` runs at the press, before the click. @param {string} id @param {string} tip @param {Record<string, Color>} t @param {(cx: Context) => void} [down] */
function button(id, tip, t, on = false, hint = true, down) {
  return Button.new(id).h(28).flex().flex_none().items_center().justify_center().rounded(7).cursor_pointer()
    .text_color(on ? t.foreground : t.muted).selected(on).when(on, (el) => el.font_medium().bg(t.selected))
    .when(hint, (el) => el.tooltip(tip)).accessibility_label(tip)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); down?.(cx); });
}

export default class Notes extends View {
  shown = ""; // the tab whose Stickies are on screen
  /** The last request for a new sticky that this copy saw. @type {unknown} */
  asked = undefined;
  /** @type {Stickies | undefined} */
  stickies = undefined;
  /** @type {RecentNotes | undefined} */
  recent = undefined;
  /** @type {QuickSharpen | undefined} */
  quick = undefined;
  talking = false; // the Voice card shows

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.part = props()?.part;
    if (checking()) return;
    if (this.part === "stickies") this.stickies = new Stickies();
    if (this.part !== "rail") return;
    this.recent = new RecentNotes();
    this.quick = new QuickSharpen();
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "insights") openInsights();
        else if (command === "artifacts") toggleArtifacts();
        else if (command === "notes") this.recent.toggle(cx);
        else if (command === "stickies") toggleStickies();
        else if (command === "new-sticky") newSticky();
        else if (command.startsWith(`${TRASH}:`)) this.recent.trash(command.slice(TRASH.length + 1), cx);
        else if (command === "voice" || command === "talk") this.talk(command === "voice", cx);
        else if (command === "sharpen-typed") this.quick.start(cx);
        else if (command === STOP || command.startsWith(`${STOP}:`)) this.quick.stop(cx, command.slice(STOP.length + 1) || undefined);
        // The rail always shows, and a hidden panel gets no command. An older version had the files in a panel, so its key stays.
        else if (command === "files") openView("files");
        else if (PANELS.some((panel) => panel.id === command)) openPanel(command);
      }
    });
  }

  /** Open the Voice card, and mark its button until the card closes. @param {boolean} held whether the key is down @param {Context} cx */
  talk(held, cx) {
    press(held);
    if (this.talking || !listening()) return;
    this.talking = true;
    cx.notify();
    cx.spawn(async (cx) => {
      while (listening()) await cx.sleep(200);
      this.talking = false;
      cx.notify();
    });
  }

  /** @param {Record<string, Color>} t */
  toolbar(t) {
    const root = layout(), zoom = Number(settings().zoom) || 1;
    const open = openPanels(root), enabled = enabledPanels();
    const panels = PANELS.filter(({ id, top }) => top && enabled.includes(id));
    // All names go at once, when an open tab would not fit beside them. The
    // icons leave at least the active tab its room.
    const room = toolbarRoom(zoom, ACTIVE_TAB);
    const named = toolbarRoom(zoom, Math.max(ACTIVE_TAB, tabsWidth(activeSpace()?.tabs ?? [], panes())));
    // Each button has a gap of 2, and the bar 8 more at its end.
    const names = named >= panels.reduce((sum, { name }) => sum + 40 + textWidth(name), 0) + 8;
    /** @param {Element} el */
    const sized = (el) => names ? el.px(9 - RING).gap(6) : el.w(ICON);

    return h_flex().id("repo-tools").size_full().min_w(0).items_end().justify_end().text_size(12.5)
      // The names are an estimate. If they need more room, they scroll.
      .child(h_flex().id("toolbar-buttons").h(35).flex_none().max_w(room).gap(2).pr(10).items_center().overflow_x_scroll()
        .on_size_change(({ width }) => {
          const px = Math.ceil(width / zoom);
          if (px > 0 && px !== findLayoutNode(root, "repo-tools")?.size?.px) run("layout.resize", { id: "repo-tools", px });
        })
        .children(panels.map(({ id, name, icon }) => sized(button(`panel-${id}`, name, t, open.includes(id)))
          .on_click(() => togglePanel(id)).child(svg(icon).size(14).flex_none()).when(names, (el) => el.child(name)))));
  }

  /** The tools for the session and the user, at the right edge of the window. @param {Record<string, Color>} t @param {Context} cx */
  rail(t, cx) {
    const open = openPanels();
    /** @param {string} id @param {string} name @param {string} icon @param {boolean} on @param {(cx: Context) => void} click @param {(cx: Context) => void} [down] */
    const tool = (id, name, icon, on, click, down) => button(id, name, t, on, id !== "panel-sharpen", down).w(ICON).relative()
      // The filled icon says "open" also without the color.
      .on_click((_e, cx) => click(cx)).child(svg(on ? `mods/workbench-notes/filled/${id}.svg` : icon).size(16).flex_none());
    const notes = tool("notes", "Notes", "mods/workspace-chrome/file-text.svg", Boolean(this.recent?.menu) || noteShown(notesFolder()), (cx) => this.recent.toggle(cx));
    /** @param {boolean} setup */
    const buttons = (setup) => PANELS.filter((panel) => !panel.top && Boolean(panel.setup) === setup).map(({ id, name, icon }) => {
      const quick = id === "sharpen" ? this.quick : undefined, runs = quick?.running.size > 0;
      const panel = tool(`panel-${id}`, runs ? `${name}, a run is active` : name, icon, open.includes(id),
        () => { if (!quick?.endsHold()) togglePanel(id); }, (cx) => quick?.press(cx));
      if (!quick) return panel;
      // One icon for both: a click opens the panel, and a hold or the card beside it sharpens the text in the terminal.
      return quick.render(panel.when(runs, (el) => el
        .child(div().id("sharpen-runs").absolute().right(2).top(2).size(6).rounded(3).bg(t.accent))), t, cx);
    });
    const key = shortcut("workbench-notes.voice");
    // The upper group is for the work in the terminal, and the lower one for the setup and the user.
    return v_flex().id("rail").role("toolbar").accessibility_label("Tools").size_full().px(RAIL_EDGE).gap(4)
      .child(tool("open-artifacts", "Artifacts", "mods/workbench-artifacts/artifacts.svg", Boolean(artifactPane()), toggleArtifacts))
      .children(buttons(false))
      .child(tool("talk", this.talking ? "Paste what you said" : key ? `Talk to the agent, or hold ${key}` : "Talk to the agent", "mods/workbench-voice/mic.svg", this.talking, (cx) => this.talk(false, cx)))
      .child(div().flex_1())
      .children(buttons(true))
      .child(this.recent ? this.recent.render(notes, t) : notes)
      .child(tool("toggle-stickies", "Stickies", "mods/workbench-notes/sticky-note.svg", stickiesShown(), toggleStickies))
      .child(tool("open-insights", "Insights", "mods/workbench-prompt-insights/chart.svg", insightsShown(), () => openInsights()));
  }

  async close() {
    this.recent?.release();
    this.quick?.release();
    if (!this.stickies) return;
    this.stickies.hide();
    if (!this.stickies.pending.size) return;
    const failures = this.stickies.retryPending();
    try {
      await this.stickies.flushes.finish();
    } catch (e) {
      failures.push(errorMessage(e));
    }
    if (failures.length) {
      const body = failures.join("\n");
      notify({ level: "error", title: "Could not save all stickies", body });
      throw Error(body);
    }
  }

  // The same cards show everywhere. Each tab change reads them again, because
  // another window can have changed them.
  /** @param {Context} cx @param {Record<string, Color>} t */
  float(cx, t) {
    if (!this.stickies || !stickiesShown()) {
      if (this.shown) this.stickies.hide();
      this.shown = "";
      return div();
    }
    const space = activeSpace(), place = `${space?.id}/${activeTab()?.id}`, asked = shared(NEW_STICKY);
    const adds = Boolean(asked) && asked !== this.asked && Date.now() - Number(asked) < FRESH;
    this.asked = asked;
    if (this.shown !== place || adds) {
      this.shown = place;
      cx.spawn(async (cx) => {
        // Each window has its own copy. The one in front takes a request first, and the others then find none.
        await cx.sleep(adds && appWindow()?.active === false ? BEHIND : 0);
        if (this.shown !== place) return;
        this.stickies.show();
        if (adds && this.stickies.open && shared(NEW_STICKY) === asked) {
          setShared(NEW_STICKY, null);
          this.stickies.add(cx);
        }
        cx.notify();
      });
    }
    return this.stickies.open || this.stickies.error ? this.stickies.render(t, floatingSize()) : div();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme());
    location(); // remember the last terminal, also while the panels that follow it are hidden
    if (this.part === "tools") return this.toolbar(t);
    if (this.part === "rail") return this.rail(t, cx);
    return this.part === "stickies" ? this.float(cx, t) : div();
  }
}
