// The report that a page draws, or what stands in its place: that it is read now, that it is empty or why it is not there.
import { ago } from "../../../../shared/time.js";
import { tryAgain } from "../../../../shared/ui/layout/state.js";
import { SAVED_TOOLS, tokens } from "../model/numbers.js";

/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { Report } from "../model/numbers.js" */
/** @import { Column, Page } from "./parts.js" */

/** @param {Page} page @param {Column} column @param {State} state */
export function message({ ui }, column, state) {
  const { reveal } = column;
  column.add(ui.note({ ...state, reveal }).pb(28));
}

/** @param {Page} page */
const retry = ({ source }) => tryAgain("Read the sessions again", (cx) => source.refresh(cx), { id: "report-retry" });

/** Why no number shows, or null. @param {Page} page @returns {State | null} */
function nothing(page) {
  const { usage } = page.source, { report } = usage;
  if (usage.gap) return { title: "No usage to show", text: usage.gap };
  // A refresh can bring what the first read did not find, so an error waits for its end.
  if (!report) return !usage.error || usage.refreshing ? { kind: "loading", title: "Loading usage…" }
    : { kind: "failed", title: "Cannot read the usage", text: usage.error, action: retry(page) };
  if (report.refreshed == null) {
    if (usage.refreshing) return { kind: "loading", title: "Reading your sessions for the first time…", text: "This takes about half a minute. Later updates take a few seconds." };
    if (usage.refreshError) return { kind: "failed", title: "Cannot read the sessions", text: usage.refreshError, action: retry(page) };
    return { title: "No usage is saved yet", text: `Insights counts the tokens of the ${SAVED_TOOLS} sessions on this Mac.`,
      action: { id: "read-sessions", text: "Read sessions", kind: "primary", press: (cx) => page.source.refresh(cx) } };
  }
  if (!report.first_day) return { title: "No usage yet", text: `${SAVED_TOOLS} sessions on this Mac show here.` };
  const { total } = report;
  return tokens(total) || total.turns || total.calls || total.features ? null
    : { title: "Nothing in this period", text: "Choose a longer period, or another project or tool." };
}

/** The report, or null after a message in its place. A failed refresh keeps the numbers and gives its reason above them. @param {Page} page @returns {Report | null} */
export function numbers(page) {
  const { usage } = page.source, { report } = usage, state = nothing(page);
  if (state) {
    message(page, page.main, state);
    return null;
  }
  const failed = usage.error || usage.refreshError;
  if (failed) message(page, page.main, { kind: "failed", title: "Cannot update the usage", action: retry(page),
    text: `${failed} The numbers are from the last update, ${ago(report.refreshed * 1000, Date.now())}.` });
  return report;
}
