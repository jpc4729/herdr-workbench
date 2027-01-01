// The rail at the right edge of the window: the tools for the work in the terminal, and below them those for what a session loads and for Insights.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { panes } from "herdr";
import { insightsPane, openInsights } from "../../../shared/window/insights.js";
import { notesFolder } from "../../../shared/notes/folder.js";
import { edgeButton } from "../../../shared/ui/controls/button.js";
import { ICON, chromeIcon } from "../../../shared/ui/icon.js";
import { EDGE_GAP } from "../../../shared/ui/look.js";
import { artifactPane, toggleArtifacts } from "../../../shared/window/layout/artifact-pane.js";
import { EDITOR, keyPath } from "../../../shared/window/files/key.js";
import { PANELS, openPanels, togglePanel } from "../../../shared/window/layout/panels.js";
import { shortcut, withKey } from "../../../shared/ui/shortcut.js";
import { activeTab } from "../state/place.js";
import { stickiesShown, toggleStickies } from "../stickies/state/shown.js";
import { filled, panelIcon } from "./icons.js";
import { sharpenTyped } from "./sharpen-typed.js";
import { recentNotes } from "./recent.js";

/** @import { Context } from "gpui-kit" */
/** @import { Panel } from "../../../shared/window/layout/panels.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { RecentNotes } from "../state/recent.js" */
/** @import { SharpenTyped } from "../state/sharpen-typed.js" */
/** @import { VoiceCard } from "../state/voice.js" */
/** What main.js makes for the rail. @typedef {{ recent: RecentNotes, sharpen: SharpenTyped, voice: VoiceCard }} RailState */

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

/** @param {SharpenTyped} sharpen @param {Panel} panel @param {boolean} on @param {Theme} t @param {Context} cx */
function panelButton(sharpen, panel, on, t, cx) {
  const { id, name } = panel, button = { id: `panel-${id}`, icon: panelIcon(panel, on), about: withKey(name, `workbench-notes.${id}`), on, press: () => togglePanel(id) };
  if (id !== "sharpen") return edgeButton(button, t);
  // One icon for both: a click opens the panel, and a hold or the card beside it sharpens the text in the terminal.
  const runs = sharpen.running.size > 0;
  return sharpenTyped(sharpen, edgeButton({
    ...button, about: runs ? `${name}, a run is active` : button.about, mark: runs ? t.accent : null, card: !on, down: (cx) => sharpen.press(cx),
    press: () => { if (!sharpen.endsHold()) togglePanel(id); },
  }, t), on, t, cx);
}

/** @param {RailState} state @param {Theme} t @param {Context} cx */
export function drawRail({ recent, sharpen, voice }, t, cx) {
  const open = openPanels(), key = shortcut("workbench-notes.voice");
  /** @param {{ id: string, icon: string, about: string, on: boolean, press: (cx: Context) => void }} button */
  const tool = ({ icon, ...button }) => edgeButton({ ...button, icon: button.on ? filled(button.id) : icon }, t);
  /** @param {boolean} setup */
  const panels = (setup) => PANELS.filter((panel) => !panel.top && Boolean(panel.setup) === setup).map((panel) => panelButton(sharpen, panel, open.includes(panel.id), t, cx));
  return v_flex().id("rail").role("toolbar").accessibility_label("Tools").size_full().items_center().gap(EDGE_GAP).pb(END)
    .child(tool({ id: "open-artifacts", icon: "mods/workbench-artifacts/artifacts.svg", about: withKey("Artifacts", "workbench-notes.artifacts"), on: Boolean(artifactPane()), press: toggleArtifacts }))
    .children(panels(false))
    .child(tool({
      id: "talk", icon: "mods/workbench-voice/mic.svg", about: voice.open ? "Paste what you said" : key ? `Talk to the agent, or hold ${key}` : "Talk to the agent",
      on: voice.open, press: (cx) => voice.talk(false, cx),
    }))
    .child(recentNotes(recent, tool({ id: "notes", icon: chromeIcon("file-text"), about: withKey("Notes", "workbench-notes.notes"), on: Boolean(recent.menu) || noteShown(), press: (cx) => recent.toggle(cx) }), t))
    .child(tool({ id: "toggle-stickies", icon: "mods/workbench-notes/sticky-note.svg", about: withKey("Stickies", "workbench-notes.stickies"), on: stickiesShown(), press: toggleStickies }))
    .child(div().flex_1())
    .children(panels(true))
    .child(tool({ id: "open-insights", icon: ICON.insights, about: withKey("Insights", "workbench-notes.insights"), on: insightsShown(), press: () => openInsights() }));
}
