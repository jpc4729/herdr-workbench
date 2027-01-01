// What the user does with the checkout. A write that can lose work asks first: a conflict that is resolved, a discard, a
// commit beside an agent, Undo and Amend.
import { flat, shortName } from "../../../shared/words.js";
import { baseName } from "../../../shared/paths.js";
import { location } from "../../../shared/window/last-terminal.js";
import { amend, commit, undo } from "../data/commit.js";
import { discard, planDiscard } from "../data/discard.js";
import { stagedNow, textOf } from "../data/git.js";
import { stage, stageAll, unstage, unstageAll } from "../data/stage.js";
import { markedLines } from "../diff/model/marks.js";
import { openDiff } from "../diff/state/shown.js";
import { CHECKOUT_CHANGED, agentCount } from "../model/words.js";
import { askSidebar } from "./sidebar.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitOp } from "../../../shared/git/menu.js" */
/** @import { Question } from "../../../shared/window/ask.js" */
/** @import { File } from "../model/status.js" */
/** @import { Target } from "../diff/state/shown.js" */
/** @import { Commit } from "../model/history.js" */
/** @import { Checkout, Look } from "./checkout.js" */
/** `asks`: a question opens and gets the keyboard. `leaves`: a file goes to the other group. @typedef {{ asks: () => void, leaves: (file: File) => void }} Tell */

export const COMMIT = "commit changes"; // what runs meanwhile

/** The name of a file in a title. @param {string} path */
const quoted = (path) => `“${shortName(flat(baseName(path.replace(/\/$/, ""))))}”`;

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

export class Actions {
  /** @param {Checkout} checkout @param {Tell} tell */
  constructor(checkout, tell) {
    this.checkout = checkout;
    this.tell = tell;
  }

  /** @param {Omit<Question, "command">} question @param {(cx: Context) => void} act @param {Context} cx @param {string[]} [agents] */
  ask(question, act, cx, agents = this.checkout.agents()) {
    const { checkout } = this, { context } = checkout;
    checkout.asked.ask(question, agents, act, () => checkout.current(context));
    this.tell.asks();
    cx.notify();
  }

  /**
   * Reads what the question must say, and asks it if the user is still here. `what` is what cannot run if that fails. `waits`: the answer can come after the current write.
   * @param {string} what @param {Context} cx @param {() => Promise<() => void>} read @param {{ waits?: boolean }} [more]
   */
  prepare(what, cx, read, { waits = false } = {}) {
    const { checkout } = this, { context, writes } = checkout;
    if (!checkout.root) return;
    cx.notify();
    if (checkout.busy && !waits) return writes.show("Git still works on another change. Try again after it.");
    writes.clear();
    cx.spawn(async (cx) => {
      try {
        const ask = await read();
        if (checkout.current(context)) ask();
      } catch (e) {
        if (checkout.current(context)) writes.fail(what, e);
      }
      cx.notify();
    });
  }

  // ---- The files ----

  /** @param {File} file @param {Context} cx */
  toggleStaged(file, cx) {
    const { checkout } = this, name = quoted(file.path), staged = file.group === "staged";
    /** @param {Context} cx */
    const run = (cx) => {
      this.tell.leaves(file);
      checkout.writes.start(cx, `${staged ? "unstage" : "stage"} ${name}`, (at) => (staged ? unstage : stage)(at, file), { waits: true });
    };
    if (file.group !== "conflicts") return run(cx);
    this.prepare(`stage ${name}`, cx, async () => {
      const text = await textOf(checkout.at(), file.path);
      return () => this.ask({ title: `Mark ${name} as resolved?`, detail: resolved(text), lines: [{ text: flat(file.path), as: "!" }], verb: "Mark as resolved" }, run, cx);
    }, { waits: true });
  }

  /** @param {File["group"]} group @param {Context} cx */
  toggleAll(group, cx) {
    const staged = group === "staged";
    this.checkout.writes.start(cx, `${staged ? "unstage" : "stage"} all files`, staged ? unstageAll : stageAll);
  }

  /** @param {File} file @param {Context} cx */
  discard(file, cx) {
    const { checkout } = this, name = quoted(file.path), what = `discard the changes in ${name}`;
    this.prepare(what, cx, async () => {
      const plan = await planDiscard(checkout.at(), file), { trash, stamp } = plan;
      return () => this.ask({
        title: trash ? `Move ${name} to the Trash?` : `Discard the changes in ${name}?`, detail: losses(file, plan),
        lines: [{ text: flat(file.path), as: file.status }], verb: trash ? "Move to Trash" : "Discard changes", destructive: true,
      }, (cx) => checkout.writes.start(cx, what, (at) => discard(at, file, stamp)), cx);
    });
  }

  /** @param {Pick<Target, "file" | "commit">} target @param {string} name */
  openTab(target, name) {
    const { space } = location(), { root, on } = this.checkout, { cwd, above } = this.checkout.location();
    if (space && root) openDiff(space, { root, on, cwd, ...above ? { above } : {}, ...target }, name);
  }

  /** @param {File} file */
  openFile({ group, path, status, fresh }) {
    this.openTab({ file: { group, path, status, fresh } }, `${flat(baseName(path))} (${group === "staged" ? "staged" : "diff"})`);
  }

  // ---- The commits ----

  /** @param {Commit} commit */
  openCommit({ id, subject, author }) {
    this.openTab({ commit: { id, subject, author } }, `Commit ${id.slice(0, 7)}`);
  }

  /** A click can come during a refresh, because no draw turned the button off. It waits for the end of it. @param {Context} cx */
  commitWhenLoaded(cx) {
    const { checkout } = this, { context, draft } = checkout, { message } = draft;
    if (!checkout.loading) return this.commit(cx);
    const shown = checkout.drawn.files ? checkout.drawn : checkout.look();
    cx.notify();
    cx.spawn(async (cx) => {
      while (checkout.loading && checkout.context === context) await cx.sleep(25);
      if (checkout.context === context && draft.message === message) this.commit(cx, shown);
    });
  }

  /** Asks only if an agent works here. `shown` is what the user saw. @param {Context} cx @param {Partial<Look>} [shown] */
  commit(cx, shown = this.checkout.drawn) {
    const { checkout } = this, { context, root, branch, draft, writes, preview } = checkout, message = draft.message.trim();
    if (!message || !root || checkout.busy || checkout.loading || checkout.error || !checkout.current(context)) return;
    // The preview can still be loading after the model has moved to a new selection.
    if (preview.mismatch || shown.files && (shown.root !== root || shown.staged !== context.staged || JSON.stringify(shown.branch) !== JSON.stringify(branch))) {
      writes.fail(COMMIT, Error(CHECKOUT_CHANGED));
      if (preview.mismatch) checkout.refresh(cx, true);
      return cx.notify();
    }
    if (checkout.totals.conflicts) {
      writes.fail(COMMIT, Error("Resolve the conflicts first."));
      return cx.notify();
    }
    const id = checkout.id(), group = checkout.group(), agents = checkout.agents(), { staged } = context;
    /** @param {Context} cx */
    const run = (cx) => writes.start(cx, COMMIT, async (at, context) => {
      if (checkout.error || context.dirtyAt || at.root !== root || checkout.root !== root) throw Error("Git cannot read the changes any more. Nothing was committed."); // since the question
      const note = await commit(at, message, group, { branch, staged, changed: () => Boolean(context.dirtyAt) });
      if (note) writes.remember(id, context, note);
      draft.committed(id, message);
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
    const { checkout } = this, merge = last.parents.length > 1 ? " It is a merge, and the link to the merged branch goes away." : "";
    this.ask({
      title: "Undo the last commit?", detail: `Its changes stay in your files, staged. As far as the last fetch shows, no remote has it.${merge}`,
      lines: [{ text: last.subject || "No message", as: "commit" }], verb: "Undo commit",
    }, (cx) => checkout.writes.start(cx, "undo the last commit", async (at, context) => {
      const message = await undo(at, last.id);
      if (checkout.current(context) && !checkout.draft.message.trim()) checkout.draft.set(message);
    }), cx);
  }

  /** @param {Commit} last @param {Context} cx */
  amend(last, cx) {
    const { checkout } = this, { branch, draft, writes } = checkout, id = checkout.id(), message = draft.message.trim(), what = "amend the last commit";
    this.prepare(what, cx, async () => {
      const staged = await stagedNow(checkout.at());
      const count = Math.floor(staged.split("\0").length / 2); // each file has two fields, and the list of the panel can be old
      const adds = count ? `${count} staged ${count === 1 ? "file goes" : "files go"} into it.` : "No staged files go into it.";
      return () => this.ask({
        title: "Amend the last commit?", detail: `${adds} ${message ? "Your message takes the place of the old one." : "Its message stays."} As far as the last fetch shows, no remote has it.`,
        lines: [{ text: last.subject || "No message", as: "commit" }, ...message ? [`New: ${message.split("\n")[0]}`] : []], verb: "Amend commit",
      }, (cx) => writes.start(cx, what, async (at, context) => {
        if (checkout.id() !== id) throw Error(CHECKOUT_CHANGED);
        const note = await amend(at, last.id, message, staged, { branch, changed: () => Boolean(context.dirtyAt) });
        if (note) writes.remember(id, context, note);
        draft.committed(id, message);
      }, { message }), cx);
    });
  }

  /** The sidebar works on the folder of the last terminal, as this panel does. @param {GitOp} op @param {Context} cx */
  askSidebar(op, cx) {
    const { checkout } = this, { root, branch, pull, writes, draft } = checkout, finish = op === "finish";
    if (!root || checkout.busy || !branch || op === "conflicts" || !checkout.current(checkout.context)) return;
    if (finish && !branch.branch) return;
    writes.clear();
    if (finish || op === "push" || op === "sync") pull.pushAsked(checkout.pullCheckout(), branch);
    const { above, cwd } = checkout.location(), folder = above ? { above, cwd } : {}, more = finish ? { ...folder, ...draft.hand() } : { ...folder, op };
    cx.spawn((cx) => askSidebar(finish ? "finish" : "git", root, branch, cx, more));
    cx.notify();
  }
}
