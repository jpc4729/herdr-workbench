// Where each step is in the large view of the Map tab, in px: one lane for you, the
// main session, each agent and each file, and the order of time from left to right.
// A box never starts before one of an earlier step. The distance says nothing about
// the time between two steps, so that a long break takes no space.
import { clock, lines } from "../repo-checks/checks.js";
import { counted } from "./sets.js";
import { nameOf } from "./steps.js";

/** @import { Item, SessionSteps } from "./steps.js" */
/** `sub` is what the lines below the name say, such as the state of an agent. @typedef {{ id: string, name: string, about: string, sub: string[], top: number, height: number }} Lane */
/** `file` is what a box in the lane of a file says, else "". `item` is null for a change with no known step. @typedef {{ key: string, lane: Lane, x: number, width: number, item: Item | null, file: string }} Box */
/** The boxes are in the order of time. @typedef {{ lanes: Lane[], boxes: Box[], ticks: { x: number, text: string }[], width: number, height: number }} Lanes */

export const BOX = { prompt: 190, step: 144, file: 112, unknown: 126 };
const HIGH = 65, LOW = 41; // the lane of an agent and of a file
const GAP = 8, STEP = 28; // between two boxes of one lane, and at least between two starts
const TICK = 110;
const SLICE = 100;

/** @param {SessionSteps} map @param {(group: string) => boolean} open whether the steps of a group show alone @param {number} now @returns {Generator<void, Lanes>} */
export function* lanesOf(map, open, now) {
  const { turns, who, traces, files } = map, prompts = turns.filter(({ prompt }) => prompt).length;
  /** @type {Lanes} */
  const all = { lanes: [], boxes: [], ticks: [], width: 0, height: 0 };
  /** @type {Map<string, Lane>} */
  const lanes = new Map();
  /** Where the last box of each lane ends. @type {Map<Lane, number>} */
  const ends = new Map();
  /** @param {string} id @param {Pick<Lane, "name" | "about" | "sub">} words @param {number} height */
  const lane = (id, words, height) => {
    if (!lanes.has(id)) lanes.set(id, { id, ...words, top: 0, height });
    return lanes.get(id);
  };
  const you = lane("you", { name: "You", about: "You", sub: [counted(prompts, "prompt")] }, HIGH);
  for (const [id, { name, about, model, states }] of who) {
    lane(`agent/${id}`, { name: id ? name : "Main session", about: about || name, sub: model ? [...states, model] : states }, HIGH);
  }
  const names = new Map(files.map(({ path, name, known }) => [path, { name: name.slice(name.lastIndexOf("/") + 1), about: name, sub: known ? [] : ["Source unknown"] }]));
  /** @param {string} path */
  const fileLane = (path) => lane(`file/${path}`, names.get(path) ?? { name: nameOf(path), about: nameOf(path), sub: [] }, LOW);
  /** The reply can leave out an agent of an old step. @param {string} id */
  const agentLane = (id) => lane(`agent/${id}`, { name: "Agent", about: "Agent", sub: ["Not in the record"] }, HIGH);

  let last = -STEP;
  /** Put boxes of one step below each other. @param {number} at @param {Omit<Box, "x">[]} boxes */
  const put = (at, boxes) => {
    const x = Math.max(last + STEP, ...boxes.map(({ lane }) => (ends.get(lane) ?? -GAP) + GAP));
    last = x;
    for (const box of boxes) {
      ends.set(box.lane, x + box.width);
      all.boxes.push({ ...box, x });
      all.width = Math.max(all.width, x + box.width);
    }
    if (x >= (all.ticks.at(-1)?.x ?? -TICK) + TICK) all.ticks.push({ x, text: clock(at, now) });
  };
  let next = 0;
  /** Changes with no edit in the record come at the time of the file. @param {number} until */
  const changes = (until) => {
    for (; traces[next]?.at < until; next++) {
      const { path, at } = traces[next];
      put(at, [{ key: `change/${path}`, lane: fileLane(path), width: BOX.unknown, item: null, file: "Source unknown" }]);
    }
  };
  /** @param {Item} item */
  const add = (item) => {
    changes(item.at);
    if (item.kind === "prompt") return put(item.at, [{ key: item.id, lane: you, width: BOX.prompt, item, file: "" }]);
    const edits = item.kind === "edit" ? item.files.map((file) => ({ key: `${item.id}/${file.path}`, lane: fileLane(file.path), width: BOX.file, item, file: lines(file) })) : [];
    put(item.at, [{ key: item.id, lane: agentLane(item.agent), width: BOX.step, item, file: "" }, ...edits]);
  };
  let done = 0;
  for (const { prompt, items } of turns) {
    if (prompt) add(prompt);
    // The steps of an open group can be later than the next line.
    for (const item of items.flatMap((item) => item.kind === "group" && open(item.id) ? item.steps : [item]).sort((a, b) => a.at - b.at)) {
      add(item);
      if (++done % SLICE === 0) yield;
    }
  }
  changes(Infinity);

  all.lanes = [...lanes.values()].sort((a, b) => b.height - a.height); // the files last
  for (const lane of all.lanes) {
    lane.top = all.height;
    all.height += lane.height;
  }
  return all;
}
