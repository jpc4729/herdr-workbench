// What is folded in the list. Other windows share the storage, so each change starts from what it holds now.
import { machines } from "herdr";
import { hasKid, toggleHerds } from "../model/folds.js";
import { sidebar } from "../../state/sidebar.js";
import { store, stored } from "../../state/stored.js";

/** @import { Context } from "gpui-kit" */
/** @import { Entry } from "../../model/sidebar.js" */

const FOLDED = "workbench-spaces.folded", HERDS = "workbench-spaces.herds", GROUPS = "workbench-spaces.sessions-folded";

export class Folds {
  /** The keys of the repos, checkouts and folders. */
  folded = stored(FOLDED);
  /** The ids of the sessions with collapsed sub-agents. */
  herds = stored(HERDS);
  /** The ids of the groups of Sessions. */
  groups = stored(GROUPS);
  /** The reveal target on which the user shut its collapsed session again, until the reveal moves on. @type {string | null} */
  keepShut = null;

  /** @param {string} key @param {boolean} folded @param {Context} cx */
  set(key, folded, cx) {
    if (this.folded.has(key) === folded) return;
    this.folded = store(FOLDED, key, folded);
    cx.notify();
  }

  /** @param {string} id @param {boolean} folded @param {Context} cx */
  setGroup(id, folded, cx) {
    if (this.groups.has(id) === folded) return;
    this.groups = store(GROUPS, id, folded);
    cx.notify();
  }

  // The chip of the session `e`: an `open` one collapses, also while it only
  // shows to reveal `target`, which then stays hidden. A machine whose layout is not
  // ready can hold live sessions that the sidebar does not have, so keep their ids.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Context} cx */
  toggleHerd(e, open, target, cx) {
    if (!open) this.keepShut = null;
    else if (hasKid(e, target)) this.keepShut = target;
    const ids = toggleHerds(stored(HERDS), e.id, open, sidebar().rows, machines().every((m) => m.layout === "ready"));
    localStorage.setItem(HERDS, JSON.stringify(ids));
    this.herds = new Set(ids);
    cx.notify();
  }

  /** The list reveals `target` now, and null for a new jump. A chip click from an earlier reveal no longer holds. @param {string | null} target */
  reveal(target) {
    if (this.keepShut !== target) this.keepShut = null;
  }
}
