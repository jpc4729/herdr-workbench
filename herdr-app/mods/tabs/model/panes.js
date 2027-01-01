// The panes of each tab, sorted once, so that a look at all tabs does not go through all panes for each of them.

/** @import { PaneInfo } from "herdr" */

/** @param {PaneInfo[]} panes @returns {(tab: string) => PaneInfo[]} */
export function byTab(panes) {
  /** @type {Map<string, PaneInfo[]>} */
  const groups = new Map();
  for (const pane of panes) {
    const { tab } = pane, group = groups.get(tab);
    if (group) group.push(pane);
    else groups.set(tab, [pane]);
  }
  return (tab) => groups.get(tab) ?? [];
}
