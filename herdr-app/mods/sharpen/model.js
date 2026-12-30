// What the panel shows, without the native parts: its models, its threads and their titles.

/** @import { Choice, Entry, Group, Model } from "../../shared/sharpen-model.js" */
/** @typedef {{ head: string } | { group: Group, open: boolean } | { model: Model, tool: string, detail: string }} Row */

/** As in the helper, which refuses a longer one. */
export const PROMPT_CHARACTERS = 50_000;

/** @param {{ tool: string, model: string }} a @param {{ tool: string, model: string }} b */
const same = (a, b) => a.tool === b.tool && a.model === b.model;

/** @param {Choice} choice @param {Choice[]} recent */
export const withChoice = (choice, recent) => [choice, ...recent.filter((old) => !same(old, choice))].slice(0, 5);

/** @param {{ tool: string, model: string }} choice @param {Group[]} groups */
export const findModel = ({ tool, model }, groups) => groups.find((g) => g.tool === tool)?.models.find((m) => m.id === model);

/** A model with the old effort, else with low, else with the first that it takes. @param {string} tool @param {Model} model @param {string} effort @returns {Choice} */
export function choose(tool, { id, name, efforts }, effort) {
  const level = [effort, "low"].find((e) => efforts.includes(e)) ?? efforts[0] ?? "";
  return { tool, model: id, name, effort: level };
}

/** @param {Choice} choice @param {Group[]} [groups] */
export const modelName = (choice, groups = []) => findModel(choice, groups)?.name ?? choice.name;

/** @param {Choice} choice @param {Group[]} [groups] */
export const label = (choice, groups) => [modelName(choice, groups), choice.effort].filter(Boolean).join(" · ");

/** @param {string} effort */
export const effortName = (effort) => effort ? effort[0].toUpperCase() + effort.slice(1) : "Default";

/** What to offer when a run fails: a recent model of another tool, any model of another tool, or another recent model. @param {Choice} failed @param {Choice[]} recent @param {Group[]} groups @returns {Choice | undefined} */
export function otherChoice(failed, recent, groups) {
  const loaded = recent.filter((c) => findModel(c, groups)).map((c) => ({ ...c, name: modelName(c, groups) }));
  const group = groups.find((g) => g.tool !== failed.tool);
  return loaded.find((c) => c.tool !== failed.tool)
    ?? (group && choose(group.tool, group.models[0], failed.effort))
    ?? loaded.find((c) => !same(c, failed));
}

/** @param {Group[]} groups @param {Choice[]} recent @param {string} query @param {string | null} open @returns {Row[]} */
export function pickerRows(groups, recent, query, open) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    return groups.flatMap(({ tool, name, models }) => models
      .filter((m) => words.every((word) => `${m.name} ${m.id} ${name}`.toLowerCase().includes(word)))
      .map((model) => ({ model, tool, detail: name })));
  }
  /** @type {Row[]} */
  const rows = recent.flatMap((c) => {
    const model = findModel(c, groups);
    return model ? [{ model, tool: c.tool, detail: "" }] : [];
  });
  if (rows.length) rows.unshift({ head: "Recent" });
  if (groups.length) rows.push({ head: "All models" });
  for (const group of groups) {
    rows.push({ group, open: group.tool === open });
    if (group.tool === open) rows.push(...group.models.map((model) => ({ model, tool: group.tool, detail: "" })));
  }
  return rows;
}

/** @param {Entry} entry */
export const isLive = ({ state }) => state === "queued" || state === "running";

/** @param {number} at @param {number} now */
export function when(at, now) {
  if (now - at < 60_000) return "Now";
  const date = new Date(at), midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (at >= midnight.getTime()) return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  midnight.setDate(midnight.getDate() - 1);
  if (at >= midnight.getTime()) return "Yesterday";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()];
  const year = date.getFullYear() === midnight.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${month}${year}`;
}

/** @param {string} text @param {number} most */
export function preview(text, most) {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > most ? `${line.slice(0, most).trimEnd()}…` : line;
}

/** An entry in a few words: the title that the model gave, else the first words of the result or of the rough prompt. @param {Entry} entry */
export function titleOf({ title, result, prompt }) {
  if (title) return title;
  const words = (result?.trim() || prompt).replace(/^[#>*\s-]+/, "").split(/\s+/), few = words.slice(0, 7).join(" ");
  return preview(words.length > 7 ? `${few}…` : few, 60);
}

/** A prompt that the user can go on with. `turns` has no failed run that the user tried again. `results`: how many it has. @typedef {{ id: string, title: string, all: Entry[], turns: Entry[], last: Entry, results: number }} Thread */

/** The threads, the last used one first, each with its entries in their order. @param {Entry[]} entries @returns {Thread[]} */
export function threadsOf(entries) {
  /** @type {Map<string, Entry[]>} */
  const found = new Map();
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const id = entry.thread ?? entry.id, all = found.get(id);
    if (all) all.push(entry);
    else found.set(id, [entry]);
  }
  return [...found].map(([id, all]) => {
    const done = all.filter(({ state }) => state === "done");
    return {
      id, all, title: titleOf(done[0] ?? all[0]), results: done.length, last: all.at(-1),
      turns: all.filter(({ state, prompt }, i) => state !== "failed" || all[i + 1]?.prompt !== prompt),
    };
  }).sort((a, b) => b.last.at - a.last.at);
}

/** Markdown that shows exactly this text. Only Markdown can be selected with the mouse, and a code block has a frame. @param {string} text */
export const exactly = (text) => text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "").split("\n").map((line) => line
  .replace(/[!-/:-@[-`{-~]/g, "\\$&")
  .replace(/^\s+|\s+$/g, (spaces) => [...spaces].map((space) => `&#${space.codePointAt(0)};`).join(""))).join("\\\n");
