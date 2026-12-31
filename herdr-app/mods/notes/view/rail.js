// The rail at the right edge of the window: the tools for the work in the terminal, and below them those for what a session loads and for Insights.
// It always shows, so it also takes the commands of all of them.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, panes } from "herdr";
import { insightsPane, openInsights } from "../../../shared/window/insights.js";
import { notesFolder } from "../../../shared/storage/notes.js";
import { edgeButton } from "../../../shared/ui/controls/button.js";
import { ICON, chromeIcon } from "../../../shared/ui/icon.js";
import { EDGE_GAP } from "../../../shared/ui/look.js";
import { listening, press } from "../../../shared/window/voice.js";
import { artifactPane, toggleArtifacts } from "../../../shared/window/layout/artifact-pane.js";
import { EDITOR, keyPath } from "../../../shared/window/files/open.js";
import { PANELS, openPanel, openPanels, togglePanel } from "../../../shared/window/layout/panels.js";
import { shortcut, withKey } from "../../../shared/window/shortcut.js";
import { openView } from "../../../shared/window/layout/views.js";
import { filled, panelIcon } from "./icons.js";
import { activeTab } from "./place.js";
import { QuickSharpen, STOP } from "../quick.js";
import { RecentNotes, TRASH } from "./recent.js";
import { trashNote } from "../saved-notes.js";
import { newSticky, stickiesShown, toggleStickies } from "../stickies/float.js";

/** @import { Context } from "gpui-kit" */
/** @import { Panel } from "../../../shared/window/layout/panels.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */

const END = 12; // px below the last button, as in the bar at the left

/** Whether the shown pane has a note. */
function noteShown() {
  const tab = activeTab(), pane = tab && panes().find((p) => p.tab === tab.id && p.focused);
  return pane?.mod === EDITOR && keyPath(pane.name ?? "").startsWith(`${notesFolder()}/`);
}

function insightsShown() {
  const pane = insightsPane();
  return Boolean(pane) && pane.tab === activeTab()?.id;
}

export class Rail {
  recent = new RecentNotes();
  quick = new QuickSharpen();
  /** The Voice card shows. */
  talking = false;

  /** @param {Context} cx */
  constructor(cx) {
    if (!checking()) cx.spawn(async (cx) => { for (;;) this.command(await nextCommand(), cx); });
  }

  close() {
    this.recent.release();
    this.quick.release();
  }

  /** @param {string} command some have an argument after a colon @param {Context} cx */
  command(command, cx) {
    const at = command.indexOf(":"), name = at < 0 ? command : command.slice(0, at), arg = at < 0 ? undefined : command.slice(at + 1);
    switch (name) {
      case "insights": return openInsights();
      case "artifacts": return toggleArtifacts();
      case "notes": return this.recent.toggle(cx);
      case TRASH: return void (arg && trashNote(arg, cx));
      case "stickies": return toggleStickies();
      case "new-sticky": return newSticky();
      case "voice": case "talk": return this.talk(name === "voice", cx);
      case "sharpen-typed": return this.quick.start(cx);
      case STOP: return this.quick.stop(cx, arg);
      // An older version had the files in a panel, so its key stays.
      case "files": return openView("files");
      default: if (PANELS.some((panel) => panel.id === name)) openPanel(name);
    }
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

  /** @param {Panel} panel @param {boolean} on @param {Theme} t @param {Context} cx */
  panelButton(panel, on, t, cx) {
    const { id, name } = panel, button = { id: `panel-${id}`, icon: panelIcon(panel, on), about: withKey(name, `workbench-notes.${id}`), on, press: () => togglePanel(id) };
    if (id !== "sharpen") return edgeButton(button, t);
    // One icon for both: a click opens the panel, and a hold or the card beside it sharpens the text in the terminal.
    const { quick } = this, runs = quick.running.size > 0;
    return quick.render(edgeButton({
      ...button, about: runs ? `${name}, a run is active` : button.about, mark: runs ? t.accent : null, card: !on, down: (cx) => quick.press(cx),
      press: () => { if (!quick.endsHold()) togglePanel(id); },
    }, t), on, t, cx);
  }

  /** @param {Theme} t @param {Context} cx */
  render(t, cx) {
    const open = openPanels(), key = shortcut("workbench-notes.voice");
    /** @param {{ id: string, icon: string, about: string, on: boolean, press: (cx: Context) => void }} button */
    const tool = ({ icon, ...button }) => edgeButton({ ...button, icon: button.on ? filled(button.id) : icon }, t);
    /** @param {boolean} setup */
    const panels = (setup) => PANELS.filter((panel) => !panel.top && Boolean(panel.setup) === setup).map((panel) => this.panelButton(panel, open.includes(panel.id), t, cx));
    return v_flex().id("rail").role("toolbar").accessibility_label("Tools").size_full().items_center().gap(EDGE_GAP).pb(END)
      .child(tool({ id: "open-artifacts", icon: "mods/workbench-artifacts/artifacts.svg", about: withKey("Artifacts", "workbench-notes.artifacts"), on: Boolean(artifactPane()), press: toggleArtifacts }))
      .children(panels(false))
      .child(tool({
        id: "talk", icon: "mods/workbench-voice/mic.svg", about: this.talking ? "Paste what you said" : key ? `Talk to the agent, or hold ${key}` : "Talk to the agent",
        on: this.talking, press: (cx) => this.talk(false, cx),
      }))
      .child(this.recent.render(tool({ id: "notes", icon: chromeIcon("file-text"), about: withKey("Notes", "workbench-notes.notes"), on: Boolean(this.recent.menu) || noteShown(), press: (cx) => this.recent.toggle(cx) }), t))
      .child(tool({ id: "toggle-stickies", icon: "mods/workbench-notes/sticky-note.svg", about: withKey("Stickies", "workbench-notes.stickies"), on: stickiesShown(), press: toggleStickies }))
      .child(div().flex_1())
      .children(panels(true))
      .child(tool({ id: "open-insights", icon: ICON.insights, about: withKey("Insights", "workbench-notes.insights"), on: insightsShown(), press: () => openInsights() }));
  }
}
