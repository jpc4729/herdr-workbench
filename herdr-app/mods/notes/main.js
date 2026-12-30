// Notes is also the frame of the window: the buttons of the top bar, the rail at
// the right edge with the commands of all panels, the branch button and the
// floating Stickies. The top bar, the rail and the Stickies each have their own copy.
import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, exec, layout, nextCommand, notify, panes, props, run, setShared, settings, shared, spaces, theme } from "herdr";
import { artifactPane, toggleArtifacts } from "../../shared/artifact-pane.js";
import { insightsPane, openInsights } from "../../shared/insights.js";
import { tabsWidth, textWidth } from "../../shared/label.js";
import { findNode as findLayoutNode } from "../../shared/layout.js";
import { activeTerminal } from "../../shared/last-terminal.js";
import { notesFolder } from "../../shared/notes.js";
import { EDITOR, errorMessage, keyPath } from "../../shared/open.js";
import { PANELS, enabledPanels, openPanel, openPanels, togglePanel } from "../../shared/panels.js";
import { spacesIcon } from "../../shared/paths.js";
import { QuickSharpen, STOP } from "./quick.js";
import { RecentNotes } from "./recent.js";
import { Stickies } from "./stickies.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */

const visibility = "workbench-notes.stickies";

const BRANCH_MIN = 56, BRANCH_MAX = 200;
const ICON = 28;
const ICONS = 3 * ICON + 2 * 2 + 10; // Files, Changes and the branch, with their gaps and the end
const RAIL_EDGE = 4; // beside the buttons of the rail, which is 36 px wide
const RING = 1; // the border that shows which button has the keyboard
const ACTIVE_TAB = 145; // below this, workbench-tabs leaves parts of the active tab out

const activeSpace = () => spaces().find((s) => s.active);
const activeTab = () => activeSpace()?.tabs.find((t) => t.active);

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => exec("env", ["LC_ALL=C", "git", ...args], { cwd });

// Null is only a clear answer that the folder is outside Git.
/** @param {string} cwd */
async function checkout(cwd) {
  const result = await git(cwd, "rev-parse", "--show-toplevel");
  if (result.code === 128 && /^fatal: not a git repository \(/.test(result.stderr)) return null;
  const path = result.stdout.replace(/\n$/, "");
  if (result.code !== 0 || !path.startsWith("/")) throw Error(result.stderr?.trim() || "No local checkout");
  return path;
}

function localPane() {
  const space = activeSpace();
  const terminal = activeTerminal(space); // also in a remote space, so that Files knows it later
  return space?.machine ? null : terminal;
}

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

/** @param {ReturnType<typeof findLayoutNode>} node */
const visibleWidth = (node) => node?.hidden ? 0 : node?.size?.px ?? 0;

/** @param {PaneInfo} pane @param {Context} cx */
function openBranchActions({ cwd, branch }, cx) {
  // Commands reach only visible mods. Reveal the sidebar before dispatch.
  if (findLayoutNode(layout(), "sidebar")?.hidden) run("layout.show", { id: "sidebar" });
  cx.spawn(async () => {
    try {
      const path = await checkout(cwd);
      if (!path) throw Error("This folder is outside Git.");
      const active = localPane();
      if (cwd !== active?.cwd || branch !== active.branch) throw Error("The selected checkout or branch changed.");
      setShared("workbench-notes.finish", { path, branch, at: Date.now() });
      run("workbench-spaces.finish");
    } catch (e) {
      notify({ level: "error", title: "Cannot open branch actions", body: errorMessage(e) });
    }
  });
}

// The native float supplies the frame and insets. Keep the prompt clear
// below the list, including in a short window with the sidebar folded.
function floatingSize() {
  const root = layout(), sidebar = findLayoutNode(root, "sidebar"), panel = findLayoutNode(root, "panel");
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  const rail = findLayoutNode(root, "rail");
  const room = width / zoom - visibleWidth(sidebar) - visibleWidth(panel) - visibleWidth(rail);
  const outerWidth = Math.min(302, room - 26); // cards of 288 px
  const outerHeight = Math.min(440, Math.max(124, height / zoom - 196));
  return { width: Math.max(0, outerWidth - 2), height: outerHeight - 12 };
}

/** The room for the buttons that leaves the tabs their own. @param {number} zoom @param {number} tabs */
function toolbarRoom(zoom, tabs) {
  if (checking()) return 1000;
  const sidebar = visibleWidth(findLayoutNode(layout(), "sidebar"));
  // As in workbench-tabs: the window's buttons, "Show sidebar" and "+".
  const around = Math.max(11, 76 / zoom - sidebar) + (sidebar ? 0 : 28) + 28;
  return Math.max(ICONS, Math.floor(window.viewport_size().width / zoom - sidebar - around - tabs));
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
  /** @type {Stickies | undefined} */
  stickies = undefined;
  /** @type {RecentNotes | undefined} */
  recent = undefined;
  /** @type {QuickSharpen | undefined} */
  quick = undefined;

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
        else if (command === "sharpen-typed") this.quick.start(cx);
        else if (command === STOP || command.startsWith(`${STOP}:`)) this.quick.stop(cx, command.slice(STOP.length + 1) || undefined);
        // The rail always shows, and a hidden panel gets no command.
        else if (PANELS.some((panel) => panel.id === command)) openPanel(command);
      }
    });
  }

  /** @param {PaneInfo} pane @param {Record<string, Color>} t */
  toolbar(pane, t) {
    const root = layout(), zoom = Number(settings().zoom) || 1;
    const open = openPanels(root), enabled = enabledPanels(), branch = pane?.branch;
    const panels = PANELS.filter(({ id, top }) => top && enabled.includes(id));
    // All names go at once, when an open tab would not fit beside them. The
    // icons leave at least the active tab its room.
    const room = toolbarRoom(zoom, ACTIVE_TAB);
    const named = toolbarRoom(zoom, Math.max(ACTIVE_TAB, tabsWidth(activeSpace()?.tabs ?? [], panes())));
    // Each button has a gap of 2, and the bar 8 more at its end.
    const fixed = panels.reduce((sum, { name }) => sum + 40 + textWidth(name), 0) + (branch ? 40 : 0) + 8;
    const names = named >= fixed + (branch ? Math.min(BRANCH_MIN, textWidth(branch)) : 0);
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
          .on_click(() => togglePanel(id)).child(svg(icon).size(14).flex_none()).when(names, (el) => el.child(name))))
        .when(Boolean(branch), (row) => row.child(
          sized(button("workbench-finish", `Commit or push ${branch}\n${pane.cwd}`, t))
            .on_click((_e, cx) => openBranchActions(pane, cx))
            .child(svg(spacesIcon("git-commit")).size(14).flex_none())
            .when(names, (el) => el.child(div().min_w(0).max_w(Math.min(BRANCH_MAX, named - fixed)).truncate().child(branch))))));
  }

  /** The tools for the session and the user, at the right edge of the window. @param {Record<string, Color>} t @param {Context} cx */
  rail(t, cx) {
    const open = openPanels();
    /** @param {string} id @param {string} name @param {string} icon @param {boolean} on @param {(cx: Context) => void} click @param {(cx: Context) => void} [down] */
    const tool = (id, name, icon, on, click, down) => button(id, name, t, on, id !== "panel-sharpen", down).w(ICON).relative()
      .on_click((_e, cx) => click(cx)).child(svg(icon).size(16).flex_none())
      // The bar at the edge says "open" also without the color.
      .when(on, (el) => el.child(div().id(`${id}-open`).absolute().right(-(RAIL_EDGE + RING)).top(5).w(2).h(16).rounded(1).bg(t.foreground)));
    const notes = tool("notes", "Notes", "mods/workspace-chrome/file-text.svg", Boolean(this.recent?.menu) || noteShown(notesFolder()), (cx) => this.recent.toggle(cx));
    return v_flex().id("rail").role("toolbar").accessibility_label("Tools").size_full().px(RAIL_EDGE).gap(4)
      .child(tool("open-artifacts", "Artifacts", "mods/workbench-artifacts/artifacts.svg", Boolean(artifactPane()), toggleArtifacts))
      .children(PANELS.filter((panel) => !panel.top).map(({ id, name, icon }) => {
        const quick = id === "sharpen" ? this.quick : undefined, runs = quick?.running.size > 0;
        const panel = tool(`panel-${id}`, runs ? `${name}, a run is active` : name, icon, open.includes(id),
          () => { if (!quick?.endsHold()) togglePanel(id); }, (cx) => quick?.press(cx));
        if (!quick) return panel;
        // One icon for both: a click opens the panel, and a hold or the card beside it sharpens the text in the terminal.
        return quick.render(panel.when(runs, (el) => el
          .child(div().id("sharpen-runs").absolute().right(2).top(2).size(6).rounded(3).bg(t.accent))), t, cx);
      }))
      .child(div().flex_1())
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
    const space = activeSpace(), place = `${space?.id}/${activeTab()?.id}`;
    if (this.shown !== place) {
      this.shown = place;
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        if (this.shown !== place) return;
        this.stickies.show();
        cx.notify();
      });
    }
    return this.stickies.open || this.stickies.error ? this.stickies.render(t, floatingSize()) : div();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme());
    if (this.part === "tools") return this.toolbar(localPane(), t);
    if (this.part === "rail") return this.rail(t, cx);
    return this.part === "stickies" ? this.float(cx, t) : div();
  }
}
