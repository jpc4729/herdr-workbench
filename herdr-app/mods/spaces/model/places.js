// The rows of the sidebar as values: the names that they show, and which place or agents one has.
import { folderLabel, withoutPlace } from "../../../shared/sessions/live/place.js";
import { isBusy } from "../../../shared/git/agents.js";

/** @import { Entry, Item, Place, Row } from "./sidebar.js" */
/** @typedef {ReturnType<typeof liveAgents>[number]} LiveAgent */

// The live title of a session that shows a given name in its place, or null.
/** @param {Row} row */
export const hiddenTitle = ({ live, title }) => live && live !== title ? live : null;

// Only shorten the displayed title.
/** @param {string} title @param {Place} place */
export function sessionLabel(title, place) {
  return withoutPlace(title, [place.branch, folderLabel(place)]);
}

/** @param {Place} place */
export const placeName = (place) => place.path && !place.machine && place.branch?.replaceAll("/", "-") === place.label ? place.branch : place.label;

/** The places of a list, also those in a repo. @param {Item[]} items */
export const placesOf = (items) => items.flatMap(({ group, place }) => group?.places ?? [place]);

/** Whether a row can be checked: a session with a pane on this computer. @param {Row} x @param {Place} place */
export const pickable = (x, place) => Boolean(x.kids && x.pane && x.terminal && !place.machine);

/** The sessions that can be checked, in the order of the list. @param {Item[]} items @returns {Entry[]} */
export const pickableIn = (items) => placesOf(items).flatMap((place) => place.entries.filter((e) => pickable(e, place)));

// What the workbench-start popup gets of the sidebar's `items` (see build):
// `sessions`, one { path, title, status, pane, space } per session row in a
// local folder, and `busy`, the working and blocked agents in local folders,
// as liveAgents gives them.
/** @param {Item[]} items */
export function startContext(items) {
  const places = placesOf(items);
  const sessions = places.filter((x) => x.path && !x.machine).flatMap((x) =>
    x.entries.map((e) => ({ path: x.path, title: e.title, status: e.status, pane: e.pane, space: e.space })));
  return { sessions, busy: places.flatMap(liveAgents) };
}

// Local agents in this row, with the folder where each one is working.
/** @param {Place} x */
export const liveAgents = (x) => x.entries.flatMap((e) => [e, ...e.kids]).filter((r) => isBusy(r.status)).flatMap((r) => {
  const { path, machine } = r.place ?? x;
  return path && !machine ? [{ path, cwd: r.cwd ?? null, status: r.status, title: r.title, program: r.program?.name ?? null, terminal: r.terminal }] : [];
});

// The local place at `path` among build's `items`, or null.
/** @param {Item[]} items @param {string} path */
export const placeAt = (items, path) => placesOf(items).find((x) => x.path === path && !x.machine) ?? null;

// The local place that holds the shown session or sub-agent `shown`, or null.
/** @param {Item[]} items @param {Row} shown */
export function shownPlace(items, shown) {
  const x = shown && placesOf(items).find(({ entries }) => entries.some((e) => e === shown || e.kids.some((k) => k === shown)));
  const target = x && (shown.place ?? x);
  return target?.path && !target.machine ? target : null;
}
