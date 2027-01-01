// The Output tab: the Git commands that Workbench ran, the newest first, each with what it printed.
import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { ago } from "../../../shared/time.js";
import { spacer, textButton } from "../../../shared/ui/controls/button.js";
import { segments } from "../../../shared/ui/controls/tabs.js";
import { ICON, chromeIcon, icon } from "../../../shared/ui/icon.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { SMALL } from "../../../shared/ui/look.js";
import { commandLine, duration, shortCommand } from "../model/output.js";

/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { GitLog, Row } from "../state/output.js" */

/** @param {Row} row @param {number} i @param {{ now: number, here: boolean }} how `here`: all rows are of one checkout @param {Theme} t */
function commandRow({ argv, at, code, ms, output, path }, i, { now, here }, t) {
  const ok = code === 0;
  /** @param {string} text */
  const fact = (text, color = t.muted) => div().flex_none().text_size(SMALL).text_color(color).child(text);
  return v_flex().flex_none().gap(4).py(8).border_b(1).border_color(t.border)
    .child(h_flex().gap(8).items_center()
      .child(icon(chromeIcon(ok ? "check" : "x")).text_color(ok ? t.muted : t.blocked))
      .child(div().id(`rg-command-${i}`).flex_1().min_w(0).truncate().tooltip(commandLine(argv)).child(shortCommand(argv)))
      .child(fact(`exit ${code ?? "?"}`, ok ? t.muted : t.blocked))
      .child(fact(typeof ms === "number" ? duration(ms) : ""))
      .child(fact(ago(at, now))))
    .when(!here, (el) => el.child(div().pl(20).truncate().text_size(SMALL).text_color(t.muted).child(tilde(path ?? "", home()))))
    .when(Boolean(output), (el) => el.child(div().ml(20).rounded(4).overflow_hidden().child(TextView.markdown(`rg-out-${at}-${i}`, output).selectable(true))));
}

/** Why no command shows, or null. @param {GitLog} log @returns {State | null} */
function nothing(log) {
  if (log.error) return { kind: "failed", title: "Cannot read the Git output", text: log.error, action: tryAgain("Read the Git output again", (cx) => log.readAgain(cx)) };
  if (!log.rows) return { kind: "loading", title: "Loading the Git commands…" };
  return log.rows.length ? null : { title: log.here ? "No Git commands in this checkout yet" : "No Git commands yet" };
}

/** @param {GitLog} log @param {{ narrow: boolean, short: boolean, openTerminal: () => void }} how @param {Theme} t */
export function outputTab(log, { narrow, short, openTerminal }, t) {
  const state = nothing(log), now = Date.now(), here = Boolean(log.here);
  const rows = state ? [div().py(8).child(stateNote(state, t))] : log.rows.map((row, i) => commandRow(row, i, { now, here }, t));
  const list = v_flex().id("rg-log").flex_1().min_h(0).mr(-10).pr(10).overflow_y_scrollbar();
  const tools = log.checkout ? [(narrow ? v_flex() : h_flex().items_center()).flex_none().gap(8)
    .child(segments({ id: "rg-filter", label: "Show commands from", options: [[true, "This checkout"], [false, "All"]], current: here, choose: (only, cx) => log.limit(only, cx) }, t))
    .when(!narrow, (el) => el.child(spacer()))
    .child(textButton({ id: "rg-terminal", text: "Open a terminal here", about: `In ${log.checkout}`, icon: ICON.terminal, press: openTerminal }, t))] : [];
  // A fixed toolbar can take the entire tab in a small window.
  return short || narrow ? list.children([...tools, ...rows]) : v_flex().flex_1().min_h(0).pt(12).gap(6).children(tools).child(list.children(rows));
}
