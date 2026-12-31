// The writes that ask before they run: a conflict that is resolved, a discard, a commit beside an agent, Undo and Amend.
import { readTextFile } from "herdr";
import { shortName } from "../../shared/window/ask.js";
import { baseName } from "../../shared/window/files/open.js";
import { Asked, agentCount, flat } from "./ask.js";
import { COMMIT } from "./view/form.js";
import { amend, commit, discard, markedLines, planDiscard, stagedNow, undo } from "./git/commands.js";

/** @import { Context } from "gpui-kit" */
/** @import { Question } from "../../shared/window/ask.js" */
/** @import { Commit } from "./git/commands.js" */
/** @import Changes from "./main.js" */
/** @import { File } from "./git/status.js" */

/** The name of a file in a title. @param {string} path */
export const quoted = (path) => `“${shortName(flat(baseName(path.replace(/\/$/, ""))))}”`;

/** What a discard loses. @param {File} file @param {Awaited<ReturnType<typeof planDiscard>>} plan */
function losses({ group }, { trash, lost, partial }) {
  if (trash) return `No commit has this file.${group === "staged" && partial ? " Only the version in the folder goes to the Trash, and the staged version is lost." : ""}`;
  if (lost) return "No commit has this file, and it is gone from the folder. The staged copy is the last one. You cannot undo this.";
  const back = group === "changes" && partial ? "The staged version comes back." : "The version of the last commit comes back.";
  return `${back}${group === "staged" && partial ? " Its changes that are not staged go too." : ""} You cannot undo this.`;
}

/** @param {string | null} text of the file, or null if it is gone or cannot be read */
function resolved(text) {
  const marks = text === null ? null : markedLines(text);
  if (!marks) return `Staging a file with a conflict tells Git that you resolved it. ${text === null ? "Check that no conflict marks are left." : "The file has no conflict marks."}`;
  return `This file still has conflict marks in ${marks.first === marks.last ? `line ${marks.first}` : `lines ${marks.first} to ${marks.last}`}. Git takes it as resolved with them.`;
}

export class Questions {
  /** @param {Changes} panel */
  constructor(panel) {
    this.panel = panel;
    this.open = new Asked();
  }

  /** @param {Omit<Question, "command">} question @param {(cx: Context) => void} act @param {Context} cx @param {string[]} [agents] */
  ask(question, act, cx, agents = this.panel.agents()) {
    const { panel } = this, { context } = panel;
    this.open.ask(question, agents, act, () => panel.current(context));
    panel.overlayOpens();
    cx.notify();
  }

  /**
   * Reads what the question must say, and asks it if the user is still here. `what` is what cannot run if that fails. `waits`: the answer can come after the current write.
   * @param {string} what @param {Context} cx @param {() => Promise<() => void>} read @param {{ waits?: boolean }} [more]
   */
  prepare(what, cx, read, { waits = false } = {}) {
    const { panel } = this, { context } = panel;
    if (!panel.root) return;
    if (panel.busy && !waits) {
      panel.showNote("Git still works on another change. Try again after it.");
      return cx.notify();
    }
    panel.clearNote();
    cx.spawn(async (cx) => {
      try {
        const ask = await read();
        if (panel.current(context)) ask();
      } catch (e) {
        if (panel.current(context)) panel.fail(what, e);
      }
      cx.notify();
    });
  }

  /** @param {File} file @param {(cx: Context) => void} act @param {Context} cx */
  resolve(file, act, cx) {
    const { panel } = this;
    this.prepare(`stage ${quoted(file.path)}`, cx, async () => {
      const text = await readTextFile(`${panel.root}/${file.path}`, { on: panel.on }).catch(/** @returns {null} */ () => null);
      return () => this.ask({ title: `Mark ${quoted(file.path)} as resolved?`, detail: resolved(text), lines: [{ text: flat(file.path), as: "!" }], verb: "Mark as resolved" }, act, cx);
    }, { waits: true });
  }

  /** @param {File} file @param {Context} cx */
  discard(file, cx) {
    const { panel } = this, name = quoted(file.path), what = `discard the changes in ${name}`;
    this.prepare(what, cx, async () => {
      const plan = await planDiscard(panel.at(), file), { trash, stamp } = plan;
      return () => this.ask({
        title: trash ? `Move ${name} to the Trash?` : `Discard the changes in ${name}?`, detail: losses(file, plan),
        lines: [{ text: flat(file.path), as: file.status }], verb: trash ? "Move to Trash" : "Discard changes", destructive: true,
      }, (cx) => panel.write(cx, what, (at) => discard(at, file, stamp)), cx);
    });
  }

  /** Asks only if an agent works here. @param {string} message @param {"staged" | "changes"} group @param {Context} cx */
  commit(message, group, cx) {
    const { panel } = this, agents = panel.agents();
    const { root, branch } = panel, checkout = panel.checkout(), staged = panel.context.staged;
    /** @param {Context} cx */
    const run = (cx) => panel.write(cx, COMMIT, async (at, context) => {
      if (panel.error || context.dirtyAt || at.root !== root || panel.root !== root) throw Error("Git cannot read the changes any more. Nothing was committed."); // since the question
      const note = await commit(at, message, group, { branch, staged, changed: () => Boolean(context.dirtyAt) });
      if (note) panel.writes.remember(checkout, context, note);
      panel.form.committed(checkout, message);
    }, { message });
    if (!agents.length) return run(cx);
    this.ask({
      title: `Commit while ${agentCount(agents.length)} here?`,
      detail: group === "staged" ? "The commit has only the staged files. An agent can stage files too." : "The commit has all files, also those that an agent has not finished.",
      verb: "Commit anyway",
    }, run, cx, agents);
  }

  /** @param {Commit} last @param {Context} cx */
  undo(last, cx) {
    const { panel } = this, merge = last.parents.length > 1 ? " It is a merge, and the link to the merged branch goes away." : "";
    this.ask({
      title: "Undo the last commit?", detail: `Its changes stay in your files, staged. As far as the last fetch shows, no remote has it.${merge}`,
      lines: [{ text: last.subject || "No message", as: "commit" }], verb: "Undo commit",
    }, (cx) => panel.write(cx, "undo the last commit", async (at, context) => {
      const message = await undo(at, last.id);
      if (panel.current(context) && !panel.form.message.trim()) panel.form.set(message);
    }), cx);
  }

  /** @param {Commit} last @param {Context} cx */
  amend(last, cx) {
    const { panel } = this, { branch } = panel, checkout = panel.checkout(), message = panel.form.message.trim(), what = "amend the last commit";
    this.prepare(what, cx, async () => {
      const staged = await stagedNow(panel.at());
      const count = Math.floor(staged.split("\0").length / 2); // each file has two fields, and the list of the panel can be old
      const adds = count ? `${count} staged ${count === 1 ? "file goes" : "files go"} into it.` : "No staged files go into it.";
      return () => this.ask({
        title: "Amend the last commit?", detail: `${adds} ${message ? "Your message takes the place of the old one." : "Its message stays."} As far as the last fetch shows, no remote has it.`,
        lines: [{ text: last.subject || "No message", as: "commit" }, ...message ? [`New: ${message.split("\n")[0]}`] : []], verb: "Amend commit",
      }, (cx) => panel.write(cx, what, async (at, context) => {
        if (panel.checkout() !== checkout) throw Error("The checkout changed. Look at the changes again.");
        const note = await amend(at, last.id, message, staged, { branch, changed: () => Boolean(context.dirtyAt) });
        if (note) panel.writes.remember(checkout, context, note);
        panel.form.committed(checkout, message);
      }, { message }), cx);
    });
  }
}
