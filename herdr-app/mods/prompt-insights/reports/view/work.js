// Work: where agents get stuck, what had to be done again, and the sessions worth a look.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { CLEAR, SMALL, amber } from "../../../../shared/ui/look.js";
import { stamp } from "../../../../shared/time.js";
import { toolName } from "../../../../shared/tools.js";
import { tryAgain } from "../../../../shared/ui/layout/state.js";
import { rates, share } from "../model/compare.js";
import { SAVED_TOOLS, sessionKey } from "../model/numbers.js";
import { message, numbers } from "./numbers.js";
import { OUT, longList, note, ruled, title } from "./parts.js";

/** @import { Reason, Report, Session } from "../model/numbers.js" */
/** @import { Group } from "../state/usage.js" */
/** @import { Page } from "./parts.js" */

const FIRST_ROWS = 8, FIRST_SESSIONS = 5;
/** The one tool that says what became of its work. */
const REWORK_TOOL = "claude";
/** @type {[Group, string][]} */
const GROUPS = [["project", "Project"], ["model", "Model"]];
const RATES = ["Failed tool calls", "You interrupted", "Compactions"], RATE_WIDTH = 112;
/** @type {Record<Reason, [string, string]>} */
const REASONS = {
  failed: ["failed call", "failed calls"], interruptions: ["interruption", "interruptions"],
  compactions: ["compaction", "compactions"], corrections: ["correction", "corrections"],
};

/** @param {Page} page */
export function work(page) {
  const report = numbers(page);
  if (!report) return;
  friction(page, report);
  rework(page, report);
  sessions(page, report);
}

/** @param {Page} page @param {Report} report */
function friction(page, report) {
  const { ui, source: { usage }, main, width } = page, { t } = ui, field = usage.workBy, table = width >= 560, { reveal } = main;
  /** @param {string} value */
  const cell = (value) => div().w(RATE_WIDTH).flex_none().text_right().child(value);
  main.add(h_flex().flex_wrap().items_center().justify_between().gap(8).pb(12).child(title("Where agents get stuck"))
    .child(ui.tabs({ id: "work", label: "Group by", options: GROUPS, current: field, choose: (value) => usage.groupWork(value), reveal })));
  const rows = report.by[field].filter((row) => row.calls || row.turns || row.sessions);
  if (!rows.length) main.add(note("No tool calls or turns in this period.", t));
  else if (table) main.add(h_flex().gap(6).pb(8).text_size(SMALL).text_color(t.muted).child(div().flex_1()).children(RATES.map(cell)));
  longList(page, main, "work-" + field, rows, FIRST_ROWS, (row) => {
    const { failed, interruptions, compactions } = rates(row, report.total);
    const cells = [
      { ...failed, long: failed.value + " of tool calls failed" },
      { ...interruptions, long: interruptions.value + " of turns interrupted" },
      { value: compactions.value == null ? "" : compactions.value + " a session", high: compactions.high, long: compactions.value + " compactions a session" },
    ];
    const known = cells.filter((one) => one.value), label = [row.name, ...known.map(({ long, high }) => long + (high ? ", high" : ""))].join(", ");
    const name = div().min_w(0).truncate().child(row.name), line = table ? h_flex().items_center().gap(6) : v_flex().gap(4);
    main.add(ruled(line.id("work-row-" + row.name).py(9), t).role("label").accessibility_label(label).tooltip(label).child(table ? name.flex_1() : name)
      .children(table ? cells.map(({ value, high }) => cell(value || "–").when(high, (el) => el.text_color(amber()).font_semibold()))
        : known.map(({ long, high }) => div().text_size(SMALL).whitespace_normal().text_color(high ? amber() : t.muted).child(long))));
  });
  main.add(note(`Failed calls are per tool call, interruptions per turn. ${SAVED_TOOLS} only.`, t).pt(8));
}

/** @param {Page} page @param {Report} report */
function rework(page, report) {
  const { ui: { t }, main, width } = page, tool = toolName(REWORK_TOOL), all = report.by.tool.find((row) => row.name === REWORK_TOOL), small = width < 460;
  main.add(h_flex().items_center().flex_wrap().gap(10).pt(36).pb(10).child(title("Work that did not hold")).child(note(tool + " only", t)));
  if (!all) return main.add(note(`No ${tool} work with these filters.`, t));
  /** @param {string} value @param {string} text */
  const fact = (value, text) => main.add((small ? v_flex() : h_flex().items_center().gap(12)).py(8)
    .child(div().flex_none().text_size(24).font_semibold().child(value)).child(div().min_w(0).whitespace_normal().text_color(t.muted).child(text)));
  const now = share(all.corrections, all.turns), before = share(all.previous.corrections, all.previous.turns), { days } = page.source.filters;
  if (now) fact(now, "of prompts correct the last answer" + (days && before ? `. It was ${before} in the ${days} days before` : ""));
  else main.add(note(`No prompts to ${tool} in this period.`, t).py(8));
  if (!all.features) return main.add(note("No features in this period.", t).py(8));
  fact(all.fixed + " of " + all.features, "features needed a fix within 48 hours");
  const rows = report.by.project.filter((row) => row.features).sort((a, b) => b.fixed - a.fixed || b.features - a.features);
  longList(page, main, "features", rows, FIRST_SESSIONS, (row) => main.add(ruled(h_flex().gap(12).py(7), t)
    .child(div().flex_1().min_w(0).truncate().child(row.name))
    .child(div().flex_none().text_color(t.muted).child(row.fixed + " of " + row.features))));
}

/** @param {Page} page @param {Report} report */
function sessions(page, report) {
  const { ui: { t }, source: { links, filters }, aside, below } = page;
  aside.add(title("Sessions worth a look").pt(below ? 36 : 0).pb(12));
  if (!report.sessions.length) aside.add(note("No session stands out in this period.", t));
  else if (links.state === "failed") message(page, aside, { kind: "failed", title: "Cannot read the search index", text: "Without it, no session here can open.",
    action: tryAgain("Read the search index again", (cx) => links.load(cx, report.sessions, filters.days), { id: "links-retry" }) });
  longList(page, aside, "sessions", report.sessions, FIRST_SESSIONS, (session) => sessionRow(page, session));
}

/** @param {Page} page @param {Session} session */
function sessionRow({ ui, source, aside }, session) {
  const { t } = ui, { links } = source, found = links.found.get(sessionKey(session)), tool = toolName(session.tool);
  const name = session.title || found?.name || tool + " session " + session.id.slice(-7);
  const why = session.reasons.map(({ kind, count }) => count + " " + REASONS[kind][count === 1 ? 0 : 1]).join(", ");
  const last = Date.parse(session.last), where = [session.project, tool, last ? stamp(last, Date.now()) : ""].filter(Boolean).join(" · ");
  const row = v_flex().min_w(0).gap(3).py(8).px(OUT - 1).mx(-OUT).rounded(4)
    .child(div().min_w(0).truncate().child(name))
    .child(div().whitespace_normal().text_size(SMALL).text_color(amber()).child(why))
    .child(note(where, t))
    .when(!found && links.state === "ready", (el) => el.child(note("Not in the search index", t)));
  const { reveal } = aside;
  // A row that opens has the border of the keyboard, so the others get a clear one and are as high.
  aside.add(ruled(div().py(2), t).child(found ? ui.bind("look-" + found.sourceKey, row, (cx) => source.openSession(cx, found),
    { role: "link", tooltip: [name, why, where, "Open the session"].join("\n"), reveal }) : row.border_1().border_color(CLEAR)));
}
