// The model of a run: how a choice reads, which one comes next, and what else can run after a failure.
import { effortName } from "../../../shared/tools.js";

/** @import { Choice, Group, Model } from "../../../shared/sharpen/model.js" */
/** @typedef {{ tool: string, model: string }} Named */

/** @param {Named} a @param {Named} b */
export const same = (a, b) => a.tool === b.tool && a.model === b.model;

/** @param {Choice} choice @param {Choice[]} recent */
export const withChoice = (choice, recent) => [choice, ...recent.filter((old) => !same(old, choice))].slice(0, 5);

/** @param {Named} choice @param {Group[]} groups */
export const findModel = ({ tool, model }, groups) => groups.find((g) => g.tool === tool)?.models.find((m) => m.id === model);

/** A model with the old effort, else with low, else with the first that it takes. @param {string} tool @param {Model} model @param {string} effort @returns {Choice} */
export function choose(tool, { id, name, efforts }, effort) {
  const level = [effort, "low"].find((e) => efforts.includes(e)) ?? efforts[0] ?? "";
  return { tool, model: id, name, effort: level };
}

/** The effort that a tool takes itself has no word of its own. @param {string} effort */
export const effortLabel = (effort) => effort ? effortName(effort) : "Default";

/** @param {Choice} choice @param {Group[]} [groups] */
export const modelName = (choice, groups = []) => findModel(choice, groups)?.name ?? choice.name;

/** Such as “Opus 5.6 · Low”. @param {Choice} choice @param {Group[]} [groups] */
export const label = (choice, groups) => [modelName(choice, groups), choice.effort && effortName(choice.effort)].filter(Boolean).join(" · ");

/** What to offer when a run fails: a recent model of another tool, any model of another tool, or another recent model. @param {Choice} failed @param {Choice[]} recent @param {Group[]} groups @returns {Choice | undefined} */
export function otherChoice(failed, recent, groups) {
  const loaded = recent.filter((c) => findModel(c, groups)).map((c) => ({ ...c, name: modelName(c, groups) }));
  const group = groups.find((g) => g.tool !== failed.tool);
  return loaded.find((c) => c.tool !== failed.tool)
    ?? (group && choose(group.tool, group.models[0], failed.effort))
    ?? loaded.find((c) => !same(c, failed));
}
