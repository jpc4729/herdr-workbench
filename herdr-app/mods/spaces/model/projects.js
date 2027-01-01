// The projects of Spaces, as the Explorer needs them.
import { baseName } from "../../../shared/paths.js";
import { placeName } from "./places.js";

/** @import { Item } from "./sidebar.js" */
/** @import { Project } from "../../../shared/window/layout/views.js" */

/** What the Explorer shows: each row of Spaces that has a folder. @param {Item[]} items @returns {Project[]} */
export function projectsOf(items) {
  return items.flatMap(({ group, place }) => {
    const places = (group ? group.places : [place]).filter((x) => x.path)
      .map((x) => ({ path: x.path, on: x.machine || null, branch: x.branch || null, label: placeName(x) }));
    // A pinned repo has no open checkout, and its pin names one.
    if (group && !group.places.length && group.path) places.push({ path: group.path, on: null, branch: null, label: baseName(group.path) });
    return places.length ? [{ key: (group ?? place).key, name: group ? group.label : placeName(place), places }] : [];
  });
}
