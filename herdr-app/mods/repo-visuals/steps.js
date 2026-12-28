// The rules of the Map tab: which steps belong together and what each line says.
// They use only the session record, which has the order of the steps and never a
// cause. So a later pass of a test is "Passed at", and not "Fixed at".
//
// A prompt starts a turn, which has all steps until the next prompt, also those
// of agents. A step is quiet if it ended without a failure and nothing says that
// it changed a file. Tests, edits, failures and starts of agents are not quiet.
// Quiet steps of one agent are one line until that agent does something else, or any
// agent changes a file: pictures of the state before and after a change stay apart.
import { clock, compare, lines, short } from "../repo-checks/checks.js";
import { counted, isOwn } from "./sets.js";

/** @import { Agent, Command, Prompt, Run, Step, Work } from "../repo-checks/checks.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Model, Visual } from "./sets.js" */
/** The start or continuation of an agent. @typedef {{ kind: "run", id: string, agent: string, at: number, end: number | null, state: Run["state"], first: boolean }} Start */
/** Two or more quiet steps. @typedef {{ kind: "group", id: string, agent: string, at: number, end: number | null, state: "done", steps: Step[] }} Group */
/** @typedef {Step | Start | Group} Item */
/** `prompt` is null for steps before the first known prompt. `count` is how many steps it has. @typedef {{ id: string, prompt: Prompt | null, items: Item[], count: number }} Turn */
/** @typedef {{ item: Item, turn: Turn, group: Group | null }} Place */
/** How the map calls an agent. `states` say in words what is not usual. @typedef {{ name: string, about: string, model: string, states: string[] }} Who */
/** `known`: an edit in the record. @typedef {{ path: string, name: string, text: string, known: boolean }} MapFile */
/** `changed` are the steps that may have changed a file with no record of it, and `traces` those files. @typedef {{ record: StepRecord, turns: Turn[], places: Map<string, Place>, who: Map<string, Who>, pictures: Map<string, Visual[]>, saves: Set<string>, changed: Set<string>, traces: { path: string, at: number }[], files: MapFile[], summary: string, notes: string[] }} SessionSteps */
/** What a line or a box says. `alarm`: a gap, which `side` or `text` also says in words. @typedef {{ who: string, text: string, side: string, alarm: boolean }} Words */
/** @typedef {{ lines: string[], hidden: number }} Shown */

const SLICE = 100; // steps between two looks at the clock
const LONG = 400; // more characters of one line of output are not on screen
const OPEN = "Not finished";
const STOPPED = "Stopped or failed"; // the reader has one state for both
const UNRECORDED = "Steps not recorded";

// ---- Text of the session ---------------------------------------------------

// The codes for colors and the like, which only a terminal needs.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;
// Some of these turn the direction of the text beside them.
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** With a sign in place of each control character. @param {string} text */
export const visible = (text) => text.replace(CODES, "").replace(CONTROL, (c) => c < " " ? String.fromCharCode(0x2400 + c.charCodeAt(0)) : "\uFFFD");

/** On one line, and not too long. @param {string} text */
const plain = (text) => visible(short(text.replace(CODES, "")));

/** @param {string} path */
export const nameOf = (path) => plain(path.slice(path.lastIndexOf("/") + 1) || path);

/** The first or last lines of a text. @param {string} text @param {number} most @param {boolean} last @returns {Shown} */
export function linesOf(text, most, last) {
  const all = text.trimEnd().split(/\r?\n/), hidden = Math.max(0, all.length - most);
  const shown = last ? all.slice(hidden) : all.slice(0, most);
  // A progress bar writes over its line, so only the last state counts.
  return { hidden, lines: shown.map((line) => visible(line.slice(line.lastIndexOf("\r") + 1).slice(0, 4 * LONG).replaceAll("\t", "    ")).slice(0, LONG)) };
}

/** @param {number} ms */
export function lasted(ms) {
  const minutes = Math.floor(ms / 60_000), hours = Math.floor(minutes / 60);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (hours < 1) return `${minutes} min`;
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}

// ---- The turns -------------------------------------------------------------

/** @param {Step} step @param {Set<string>} loud steps that are never quiet */
const isQuiet = (step, loud) => step.state === "done" && !loud.has(step.id) && (step.kind === "image" || step.kind === "tool" || step.kind === "command" && !step.test && step.exit === 0);

/** @param {StepRecord} record @param {Set<string>} loud @returns {Generator<void, { turns: Turn[], places: Map<string, Place> }>} */
export function* turnsOf({ steps, agents, older }, loud) {
  const from = older ? steps[0]?.at ?? Infinity : 0;
  /** @type {Start[]} */
  const starts = agents.flatMap(({ id, runs }) => runs.map((run, i) => ({ kind: /** @type {const} */ ("run"), id: `run/${run.id}`, agent: id, at: run.start, end: run.end, state: run.state, first: !i })))
    .filter(({ at }) => at >= from).sort((a, b) => a.at - b.at);
  /** @type {Turn[]} */
  const turns = [];
  /** @type {Map<string, Place>} */
  const places = new Map();
  /** The groups that can still get more steps, by agent. @type {Map<string, Group>} */
  const open = new Map();
  /** @param {string} id @param {Prompt | null} prompt */
  const begin = (id, prompt) => {
    open.clear();
    turns.push({ id, prompt, items: [], count: 0 });
  };
  /** @param {Item} item */
  const add = (item) => {
    if (!turns.length) begin("start", null);
    turns.at(-1).items.push(item);
  };
  let next = 0;
  for (const [i, step] of steps.entries()) {
    if (i % SLICE === 0) yield;
    for (; starts[next]?.at < step.at; next++) add(starts[next]);
    if (step.kind === "prompt") {
      begin(step.id, step);
      continue;
    }
    const group = open.get(step.agent);
    if (!isQuiet(step, loud)) {
      if (step.kind === "edit" || loud.has(step.id)) open.clear();
      else open.delete(step.agent);
      add(step);
    } else if (group) {
      group.steps.push(step);
      group.end = step.end;
    } else {
      /** @type {Group} */
      const first = { kind: "group", id: `group/${step.id}`, agent: step.agent, at: step.at, end: step.end, state: "done", steps: [step] };
      add(first); // it can begin a turn, which ends the open groups
      open.set(step.agent, first);
    }
    turns.at(-1).count++;
  }
  for (; next < starts.length; next++) add(starts[next]);

  let done = 0;
  for (const turn of turns) {
    turn.items = turn.items.map((item) => item.kind === "group" && item.steps.length === 1 ? item.steps[0] : item);
    if (turn.prompt) places.set(turn.id, { item: turn.prompt, turn, group: null });
    for (const item of turn.items) {
      places.set(item.id, { item, turn, group: null });
      if (item.kind === "group") for (const step of item.steps) places.set(step.id, { item: step, turn, group: item });
      if (++done % SLICE === 0) yield;
    }
  }
  return { turns, places };
}

// ---- What the map knows of the session -------------------------------------

/** The step that showed the file of a picture, or "". Only the record of its own session can have it. @param {Visual | null} visual @param {Pick<Model, "shown" | "record">} model */
export function stepOf(visual, { shown: { work }, record }) {
  if (visual?.kind !== "picture" || !record || work?.status !== "ok" || !isOwn(visual.owner, work)) return "";
  return record.views.get(visual.source) ?? "";
}

/** The saved visuals of each step: of one that looked at a picture, and of the one that saved the set. @param {Model} model @param {Work} work */
function savedOf(model, work) {
  /** @type {Map<string, Visual[]>} */
  const pictures = new Map();
  /** The step that saved each set, or "". @type {Map<string, string>} */
  const saves = new Map();
  for (const visual of model.look.visuals) {
    if (!isOwn(visual.owner, work)) continue;
    if (!saves.has(visual.set)) {
      // The ID of a set starts with the time of the save.
      const saved = Number(visual.set.slice(0, 13));
      const step = model.record.steps.find((step) => step.kind === "command" && step.at <= saved && saved <= (step.end ?? 0) && step.text.includes("visuals.py"));
      saves.set(visual.set, step?.id ?? "");
    }
    for (const id of [stepOf(visual, model), saves.get(visual.set)]) if (id) pictures.set(id, [...pictures.get(id) ?? [], visual]);
  }
  return { pictures, saves: new Set(saves.values()) };
}

/** @param {Agent[]} agents @returns {Map<string, Who>} */
function whoOf(agents) {
  const who = new Map([["", { name: "Main", about: "Main session", model: "", states: [] }]]);
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const { id, type, name, model, recorded, runs } of agents) {
    const one = plain(type || name) || "Agent", nth = (count.get(one) ?? 0) + 1, last = runs.at(-1)?.state;
    count.set(one, nth);
    const states = [...last === "running" ? [OPEN] : last === "stopped" ? [STOPPED] : [], ...recorded ? [] : [UNRECORDED]];
    who.set(id, { name: nth > 1 ? `${one} ${nth}` : one, about: plain(name), model: plain(model), states });
  }
  return who;
}

/** The changed files, by the rule of Checks: what no edit in the record explains has an unknown source. @param {Work} work @param {string} root @param {string[]} unknown @returns {MapFile[]} */
function filesOf(work, root, unknown) {
  /** @param {number} count */
  const times = (count) => count === 1 ? "once" : count === 2 ? "twice" : `${count} times`;
  /** @param {string} path */
  const inside = (path) => root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  return [
    ...work.files.map(({ path, edits }) => ({ path, name: plain(inside(path)), text: `Edited ${times(edits)}`, known: true })),
    ...unknown.map((path) => ({ path, name: plain(inside(path)), text: "Source unknown", known: false })),
  ];
}

/** All that the map shows. It needs a reply of the reader. @param {Model} model @returns {Generator<void, SessionSteps>} */
export function* mapOf(model) {
  const { shown: { work, tree }, record } = model;
  if (work?.status !== "ok") throw Error("no session");
  const found = tree && compare(work, tree), { pictures, saves } = savedOf(model, work);
  const traces = found ? found.traces.map(({ path, at }) => ({ path: `${tree.root}/${path}`, at })).sort((a, b) => a.at - b.at) : [];
  const unknown = found ? found.files.filter(({ source }) => source === "unknown").map(({ path }) => `${tree.root}/${path}`) : [];
  const changed = new Set(found?.traces.flatMap(({ spans }) => spans.map(({ id }) => id)));
  yield;
  const { turns, places } = yield* turnsOf(record, new Set([...changed, ...saves]));
  const prompts = turns.filter(({ prompt }) => prompt).length, files = work.checkouts.reduce((sum, { files }) => sum + files, 0) + unknown.length;
  const { start, end } = work.session, agents = record.agents.length;
  return {
    record, turns, places, pictures, saves, changed, traces, who: whoOf(record.agents), files: filesOf(work, tree?.root ?? "", unknown),
    summary: [
      record.older ? `${prompts}+ prompts` : counted(prompts, "prompt"), counted(agents, "agent"), counted(files, "file"), ...start !== null && end !== null ? [lasted(end - start)] : [],
    ].join(", "),
    notes: [
      ...work.cut.agents ? [`${counted(work.cut.agents, "agent")} more, with no space in the reply.`] : [],
      ...work.cut.files ? [`${counted(work.cut.files, "edited file")} more, with no space in the reply.`] : [],
    ],
  };
}

// ---- The words -------------------------------------------------------------

/** @param {Step[]} steps */
function groupText(steps) {
  const reads = new Set(steps.flatMap((step) => step.kind === "tool" && step.name === "Read" ? [step.text] : [])).size;
  const calls = steps.filter((step) => step.kind === "tool" && step.name !== "Read").length;
  /** @param {Step["kind"]} kind */
  const count = (kind) => steps.filter((step) => step.kind === kind).length;
  const parts = [
    ...reads ? [`read ${counted(reads, "file")}`] : [], ...count("command") ? [`ran ${counted(count("command"), "command")}`] : [],
    ...count("image") ? [`viewed ${counted(count("image"), "image")}`] : [], ...calls ? [`made ${counted(calls, "tool call")}`] : [],
  ].join(", ");
  return parts[0].toUpperCase() + parts.slice(1);
}

/** @param {Command} command @param {boolean} changed */
function result({ test, masked, exit }, changed) {
  if (test) return masked ? "Result hidden" : exit === 0 ? "Passed" : exit === null ? "No exit code" : "Test failed";
  if (exit === null) return "No exit code";
  return exit ? `Exit code ${exit}` : changed ? "May have changed a file" : "";
}

/** @param {Item} item @param {SessionSteps} map @returns {{ text: string, side: string, alarm?: boolean }} */
function told(item, map) {
  switch (item.kind) {
    case "prompt": return { text: `You: ${plain(item.text) || "no text"}`, side: item.images ? counted(item.images, "image") : "" };
    case "run": {
      const who = map.who.get(item.agent);
      return { text: `${item.first ? "Started" : "Continued"}${who?.about ? `: ${who.about}` : ""}`, side: who?.states.includes(UNRECORDED) ? UNRECORDED : lasted(item.end - item.at) };
    }
    case "group": return { text: groupText(item.steps), side: "" };
    case "edit": {
      const count = item.files.length + (item.more ?? 0), sum = (/** @type {"added" | "removed"} */ key) => item.files.reduce((sum, file) => sum + file[key], 0);
      return { text: count === 1 ? `Edited ${nameOf(item.files[0]?.path ?? "a file")}` : count ? `Edited ${count} files` : "Edit", side: item.more ? "" : lines({ added: sum("added"), removed: sum("removed") }) };
    }
    case "command": {
      const side = result(item, map.changed.has(item.id));
      return { text: map.saves.has(item.id) ? "Saved visuals" : plain(item.text), side, alarm: side === "Test failed" };
    }
    case "image": return { text: `Viewed ${nameOf(item.path)}`, side: "" };
    case "tool": {
      const about = item.name === "Read" ? nameOf(item.text) : plain(item.text);
      return { text: `${plain(item.name.replace(/^mcp__/, "").replaceAll("__", " "))}${about ? ` ${about}` : ""}`, side: "" };
    }
  }
}

/** @param {Item} item @param {SessionSteps} map @returns {Words} */
export function wordsOf(item, map) {
  const { text, side, alarm = false } = told(item, map), who = map.who.get(item.agent)?.name ?? "Agent";
  if (item.state === "running") return { who, text, side: OPEN, alarm: false };
  return item.state === "stopped" ? { who, text, side: STOPPED, alarm: true } : { who, text, side, alarm };
}

/** The saved visuals of an item, each once. @param {Item} item @param {SessionSteps} map */
export const visualsOf = (item, { pictures }) => [...new Set((item.kind === "group" ? item.steps : [item]).flatMap(({ id }) => pictures.get(id) ?? []))];

/** @param {Visual[]} visuals */
export const visualsText = (visuals) => counted(visuals.length, visuals.every(({ kind }) => kind === "picture") ? "image" : "visual");

/** What a failed test did later. @param {Command} test @param {Step[]} steps @param {number} now */
export function laterPass(test, steps, now) {
  if (test.cut) return ""; // its end is not known, so another command can start in the same way
  const pass = steps.find((step) => step.kind === "command" && step.at >= (test.end ?? test.at) && step.text === test.text && !step.cut && step.cwd === test.cwd && step.state === "done" && step.exit === 0 && !step.masked);
  return pass ? `Passed at ${clock(pass.end ?? pass.at, now)}.` : "Not passed since.";
}

/** The facts of an item, each as a sentence. The first one has its time and agent. @param {Item} item @param {SessionSteps} map @param {number} now */
export function factsOf(item, map, now) {
  const { side } = wordsOf(item, map), who = map.who.get(item.agent), main = item.agent ? who?.name ?? "agent" : "main session";
  const facts = [`${clock(item.at, now)}, ${item.kind === "prompt" ? "you" : main}${item.end !== null && item.end > item.at ? `, ${lasted(item.end - item.at)}` : ""}.`];
  if (item.kind === "run") {
    if (item.state !== "done") facts.push(`${side}.`);
    if (who?.states.includes(UNRECORDED)) facts.push("The record has no steps of this agent.");
  } else if (item.state !== "done") facts.push(`${side}.`);
  else if (item.kind === "command") {
    if (item.exit !== null && !item.masked) facts.push(`Exit code ${item.exit}.`);
    if (item.masked) facts.push("The command can hide a failure.");
    if (side === "Test failed") facts.push(laterPass(item, map.record.steps, now));
    if (map.changed.has(item.id)) facts.push("A file changed while it ran.");
  }
  return facts;
}

/** The command of a step as the terminal had it, or the whole known text of a prompt. @param {Item} item @param {number} most @returns {string[]} */
export function inputOf(item, most) {
  if (item.kind !== "command" && item.kind !== "prompt") return [];
  const { lines, hidden } = linesOf(item.text, most, false);
  if (item.kind === "command") lines[0] = `$ ${lines[0]}`;
  return hidden || item.cut ? [...lines, "…"] : lines;
}

/** Whether the record can have output of this step. @param {Item} item */
export const hasOutput = ({ kind, state }) => (kind === "edit" || kind === "command" || kind === "tool") && state !== "running";
