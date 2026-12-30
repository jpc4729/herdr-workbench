// Opens the one Insights tab, and the search again when the user goes back.
import { openOverlay, panes, run, setShared, shared } from "herdr";
import { popupSize, START_SIZE } from "./ui/popup.js";

const INSIGHTS = "workbench-prompt-insights";
// Shared: what the tab shows next. The tab reads it once.
const REQUEST = "workbench-prompt-insights.open";
// Shared: until when a new tab is on its way, so that a second click waits for it.
const OPENING = "workbench-prompt-insights.opening";
const OPEN_LIMIT = 5000;

/** The one Insights tab's pane, in any space. */
export const insightsPane = () => panes().find((p) => p.mod === INSIGHTS);

/** The new tab is there. The user can close it at once and want it back. */
export const insightsOpened = () => setShared(OPENING, null);

// The tab's props never change, because its saved state goes by them.
/** @param {Record<string, unknown>} [props] */
export function openInsights(props = {}) {
  setShared(REQUEST, { ...props, at: Date.now() });
  const pane = insightsPane();
  if (pane) {
    run("tab.select", { id: pane.tab });
    run("pane.focus", { pane: pane.pane }); // in a split, another pane can have the focus
  } else if (Date.now() >= (Number(shared(OPENING)) || 0)) {
    setShared(OPENING, Date.now() + OPEN_LIMIT);
    run("tab.new", { mod: INSIGHTS, props: {}, name: "Insights" });
  }
}

// The sidebar survives the search. The dismissed popup needs a new instance.
/** @param {"popup" | "sidebar"} caller @param {Record<string, unknown>} restore */
export function returnToSearch(caller, restore) {
  if (caller === "sidebar") run("workbench-spaces.return-search");
  if (caller === "popup") openOverlay({
    mod: "workbench-start", kind: "popup", ...popupSize(START_SIZE.width, START_SIZE.height),
    props: { step: "search", restore },
  });
}
