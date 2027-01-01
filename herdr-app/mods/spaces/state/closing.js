// Closing several sessions at once: the idle ones of a checkout or folder, or those that the user checked. The question
// takes time, so a session that works by the answer and that the question did not name stays open.
import { agents, notify, panes, run, spaces } from "herdr";
import { isBusy } from "../../../shared/git/agents.js";
import { ask, endWords, endings, helpers } from "../../../shared/sessions/close.js";
import { PINNED } from "../../../shared/window/files/shared-keys.js";
import { agentLine, firstLines, question } from "../../../shared/window/ask.js";
import { shortName, total } from "../../../shared/words.js";
import { tableOf } from "../../../shared/table.js";
import { pickableIn, placeAt, placeName } from "../model/places.js";
import { allRows } from "./sidebar.js";

/** @import { PaneInfo } from "herdr" */
/** @import { Entry, Place } from "../model/sidebar.js" */
/** @import { Repo } from "../../../shared/projects/model.js" */

/** The sessions of a local place that can close together now. One that works or waits, one with such a sub-agent or server and a pinned one stay open. @param {Place} x */
export function idleIn(x) {
  const tabs = tableOf(PINNED);
  const pinned = new Set([...agents().filter((a) => a.pinned).map((a) => a.address), ...panes().filter((p) => tabs[p.tab]).map((p) => p.terminal)]);
  return x.machine ? [] : x.entries.filter((e) => e.terminal && (e.status === "idle" || e.status === "done") && !pinned.has(e.terminal)
    && !e.kids.some((k) => isBusy(k.status)) && !helpers(e.terminal).some((h) => h.busy));
}

/** The question before the idle sessions of a place close. @param {Place} x @param {Entry[]} idle */
export const idleQuestion = (x, idle) => question({
  title: `Close ${total(idle.length, "idle session")} in ${shortName(placeName(x))}?`,
  detail: "“Resume a session…” can reopen Claude Code, Codex and Antigravity. Working and pinned sessions stay open.",
  lines: firstLines(idle.map((e) => agentLine({ program: e.program?.name, title: e.title, status: e.status }))),
  verb: `Close ${total(idle.length, "session")}`, destructive: true,
  command: { name: `workbench-spaces.close-idle:${JSON.stringify({ path: x.path, terminals: idle.map((e) => e.terminal) })}` },
});

/** What stops when these sessions close. @param {Entry[]} picked @param {PaneInfo[]} panes */
function closing(picked, panes) {
  const title = new Map(picked.map((e) => [e.terminal, e.title]));
  return endings(panes.filter((p) => title.has(p.terminal)), (p) => title.get(p.terminal));
}

/** Asks before these sessions close. @param {Entry[]} picked */
export function askToClose(picked) {
  const ends = closing(picked, panes()), busy = ends.filter((x) => x.busy).map((x) => x.work);
  ask({
    title: `Close ${total(picked.length, "session")}?`, detail: endWords(ends) || "Nothing runs there.", ends, verb: `Close ${total(picked.length, "session")}`,
    command: { name: `workbench-spaces.close-picked:${JSON.stringify({ terminals: picked.map((e) => e.terminal), named: busy })}` },
  });
}

/** Closes these sessions. A space where nothing else is open closes whole. @param {Entry[]} closed @param {number} asked how many the question was about @param {string} why the others stay */
function close(closed, asked, why) {
  const ending = new Set(closed.map((e) => e.terminal)), open = panes(), whole = new Set();
  for (const space of spaces()) {
    const tabs = new Set(space.tabs.map((tab) => tab.id)), own = open.filter((p) => tabs.has(p.tab));
    if (!own.length || own.some((p) => !ending.has(p.terminal))) continue;
    whole.add(space.id);
    run("space.close", { id: space.id, confirmed: true });
  }
  for (const e of closed) if (!whole.has(e.space)) run("pane.close", { pane: e.pane });
  if (closed.length < asked) notify({ title: `Closed ${closed.length} of ${asked} sessions`, body: why });
}

/** The yes to idleQuestion. @param {string} arg @param {Pick<Repo, "key" | "path">[]} pins */
export function closeIdle(arg, pins) {
  const { path, terminals } = JSON.parse(arg), x = placeAt(allRows(pins).items, path);
  if (x) close(idleIn(x).filter((e) => terminals.includes(e.terminal)), terminals.length, "The others are gone or no longer idle.");
}

/** The yes to askToClose. @param {string} arg @param {Pick<Repo, "key" | "path">[]} pins */
export function closePicked(arg, pins) {
  const { terminals, named } = JSON.parse(arg), open = pickableIn(allRows(pins).items).filter((e) => terminals.includes(e.terminal));
  const agreed = open.filter((e) => closing([e], panes()).every((x) => !x.busy || named.includes(x.work)));
  close(agreed, open.length, "The others started work after the question.");
}
