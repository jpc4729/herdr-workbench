// The two choices that a row keeps: a pinned repo, and the account of a project. Each write goes on when the popup closes,
// and Workbench does them on disk one after the other.
import { pinsChanged } from "../../../shared/projects/pins.js";
import { setPin } from "../../../shared/projects/repos.js";
import { clearForProject, useForProject } from "../../../shared/sessions/profiles.js";
import { outlive } from "../../../shared/window/outlive.js";
import { nameOf } from "../../../shared/tools.js";
import { orSay } from "./launch.js";

/** @import { Context } from "gpui-kit" */
/** @import { Repo } from "../model/rows.js" */
/** @import { Startable } from "../../../shared/sessions/accounts.js" */
/** @import { Steps } from "./steps.js" */

export class Marks {
  /** The repos whose pin is being written. @type {Set<string>} */
  pins = new Set();
  /** The account whose choice for the project is being written. @type {string | null} */
  account = null;

  /** @param {Steps} steps */
  constructor(steps) {
    this.steps = steps;
  }

  /** Pins or unpins a repo here and in Spaces. @param {Repo} repo @param {Context} cx */
  togglePin({ key, pinned }, cx) {
    if (this.pins.has(key)) return;
    const { steps } = this;
    this.pins.add(key);
    steps.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      const pins = await orSay(outlive(cx, () => setPin(key, !pinned)), `Cannot ${pinned ? "unpin" : "pin"} ${key}`);
      if (pins) pinsChanged();
      // A later snapshot may already include this change.
      if (pins && steps.reads.lists.repos.find((repo) => repo.key === key)?.pinned === pinned) {
        steps.reads.setPins(pins);
        if (steps.step === "repos" && !steps.rows[0]?.folder) steps.updateChoices(steps.rows[steps.at]?.repo?.key);
      }
      this.pins.delete(key);
      cx.notify();
    });
  }

  /** Makes an account the one of the project for its tool, or clears that. @param {Startable} profile @param {Context} cx */
  toggleProject({ id, tool, project }, cx) {
    const { steps } = this, { target, projectFolder } = steps;
    if (this.account || steps.reads.readingProject) return;
    this.account = id;
    steps.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      const saved = await orSay(outlive(cx, () => project ? clearForProject(projectFolder, tool) : useForProject(projectFolder, id)),
        project ? "Cannot clear the account of this project" : `Cannot use ${nameOf(id)} for this project`);
      this.account = null;
      if (saved && target === steps.target && steps.reads.lists.profiles) steps.projectSaved(saved);
      cx.notify();
    });
  }
}
