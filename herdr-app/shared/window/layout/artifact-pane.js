// The pane that shows the artifacts of a session, at the right of its terminal. Each tab has at most one.
import { notify, panes, run, spaces } from "herdr";
import { ARTIFACTS, keepTerminal, shownTerminal } from "../../sessions/live/last-terminal.js";

/** The name of the pane while the session has no artifact. */
export const NO_ARTIFACT = "Artifacts";

const OPENING = 500; // ms until Herdr shows a new pane
let opening = { tab: "", at: 0 };

const activeTab = () => spaces().find((space) => space.active)?.tabs.find((tab) => tab.active)?.id;
/** @param {string | undefined} tab */
const paneIn = (tab) => panes().find((pane) => pane.mod === ARTIFACTS && pane.tab === tab);

/** The pane of the shown tab, if no zoomed pane hides it. */
export function artifactPane() {
  const pane = paneIn(activeTab());
  return pane && !panes().some((other) => other.tab === pane.tab && other.zoomed && other.pane !== pane.pane) ? pane : undefined;
}

/** Open the pane beside the shown session, or close it. The tab of a file or a diff goes to the space's last terminal first. */
export function toggleArtifacts() {
  const open = artifactPane();
  if (open) return run("pane.close", { pane: open.pane });
  const beside = shownTerminal()?.pane, now = Date.now();
  if (!beside) return notify({ level: "info", title: "No terminal to open Artifacts beside", body: "Go to a tab with a Claude Code or Codex session first." });
  const { tab, terminal } = beside, pane = paneIn(tab);
  if (tab !== activeTab()) run("pane.focus", { pane: beside.pane }); // not only its tab, which can show another terminal first
  keepTerminal(tab, terminal);
  if (pane) return run("pane.focus", { pane: pane.pane });
  if (opening.tab === tab && now - opening.at < OPENING) return; // the second click of a double click
  opening = { tab, at: now };
  run("pane.split", { direction: "right", pane: beside.pane, mod: ARTIFACTS, props: { terminal } });
}
