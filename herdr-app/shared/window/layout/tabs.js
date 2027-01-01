// The sizes of the row of tabs, in px before the zoom. The row draws them, and the toolbar beside it (workbench-notes) leaves the tabs their room.
import { layout, window as appWindow } from "herdr";
import { PREVIEW_WORD, label, leadOf, showsPreview, tabFiles, tabNotes, viewIcon } from "./tab-names.js";
import { MARK, zoom } from "../../ui/look.js";
import { widthOf } from "../../ui/text-width.js";

/** @import { PaneInfo, TabInfo } from "herdr" */

/** An icon button of the row. */
export const BUTTON = 28;
/** The space at the start of the row. */
export const EDGE = 11;
/** Of a tab: its padding and its gaps, and the feet of the shown one, with `narrow` for a narrow one. `state` is its state and its ×, and `name` and `note` are the most that its texts take. */
export const TAB = { narrow: 4, side: 13, gap: 7, foot: 7, state: 12, name: 170, note: 110 };
const LIGHTS = 64; // the window buttons of macOS

/** The buttons of the window that the row draws itself, on Linux and Windows. @param {ReturnType<typeof appWindow>} [w] */
export function captionSizes(w = appWindow()) {
  const windows = w?.platform === "windows", size = windows ? BUTTON : 22;
  return { windows, size, all: w?.buttons ? 3 * size + 2 * 8 + 16 : 0 };
}

/** What the window buttons of macOS take of a row that starts at `from`: the bar is narrower than they are, so without the sidebar the tabs start after them. @param {number} from */
export function lightsRoom(from) {
  const root = /** @type {{ traffic_lights?: number[] } | null} */ (layout()), w = appWindow();
  return w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights ? Math.max(0, (root.traffic_lights[0] + LIGHTS) / zoom() - from) : 0;
}

/** The room that all tabs of a space need. A guess, because a measured width changes with what shows. @param {TabInfo[]} tabs @param {PaneInfo[]} panes */
export function tabsWidth(tabs, panes) {
  /** @param {TabInfo} tab */
  const main = (tab) => leadOf(tab, panes);
  const files = tabFiles(tabs, main), notes = tabNotes(tabs, main, files), { side, gap, foot, state } = TAB;
  return tabs.reduce((sum, tab) => {
    const lead = main(tab), file = files.get(tab.id), note = notes.get(tab.id);
    // A state can come and go, and the place of the × stays.
    return sum + 2 * side + 2 * (gap + state) + Math.min(TAB.name, widthOf(label(tab, lead, file)))
      + (file || lead?.program?.icon || viewIcon(lead) ? MARK + gap : 0) + (note ? gap + Math.min(TAB.note, widthOf(note)) : 0)
      + (showsPreview(tab.id, panes) ? gap + widthOf(PREVIEW_WORD) : 0)
      + (tab.zoomed ? gap + state : 0) + (tab.active ? 2 * foot : 0);
  }, 0);
}
