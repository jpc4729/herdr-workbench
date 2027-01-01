// How the Explorer tells projects and their checkouts apart.

/** @import { Repo } from "../../../shared/projects/model.js" */
/** @import { Project } from "../../../shared/window/layout/views.js" */
/** @typedef {Project["places"][number]} Place */

/** @param {{ path: string, on: string | null }} place */
export const placeKey = ({ path, on }) => JSON.stringify([on, path]);
/** @param {string} project @param {{ path: string, on: string | null }} place */
export const treeKey = (project, place) => JSON.stringify([project, place.on, place.path]);
/** @param {Place} place */
export const branchOf = ({ branch, label }) => branch || label || "";

/** The repos with the name that the user sees. Two with the same name also say their owner. @param {Repo[]} repos */
export const namesOf = (repos) => repos.map(({ key, label, path }) => ({ key, path, name: repos.some((other) => other.label === label && other.key !== key) ? key : label }));

/** The repo of a folder, from `git rev-parse --show-toplevel --show-prefix`. `prefix`: the way from its root to the folder. @param {string} stdout */
export function rootAndPrefix(stdout) {
  const [, root, prefix] = /^(.*?)\r?\n(.*?)\/?\r?\n$/s.exec(stdout) ?? [];
  return { root, prefix };
}
