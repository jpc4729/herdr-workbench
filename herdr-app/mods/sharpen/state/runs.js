// What the user sends: a new prompt, more in a thread, another try and a stop. A text that was not sent goes back to its field, with the reason.
import { errorMessage } from "../../../shared/errors.js";
import { entryId } from "../../../shared/sharpen/model.js";
import { thousands } from "../../../shared/words.js";
import { modelName } from "../model/models.js";
import { PROMPT_CHARACTERS, fieldOf, isLive, rowOf, startOf } from "../model/threads.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice, Entry, Reads } from "../../../shared/sharpen/model.js" */
/** @import { Composer } from "./composer.js" */
/** @import { Fields } from "./fields.js" */
/** @import { History } from "./history.js" */
/** @import { Models } from "./models.js" */
/** @import { Threads } from "./threads.js" */
/** @typedef {{ history: History, models: Models, fields: Fields, composer: Composer, threads: Threads }} Parts */
/** Where a text comes from: the new prompt, with no thread, or the field of a thread. `check`: only if the shown terminal still has the session. @typedef {{ thread?: string | null, typed?: boolean, check?: boolean }} From */

export class Runs {
  /** Why the last text was not sent, in its thread or with none. @type {{ text: string, thread: string | null } | null} */
  problem = null;
  /** The line to show in the next frame, and the run whose end shows it. */
  goal = "";
  awaited = "";

  /** @param {Parts} parts */
  constructor(parts) {
    this.parts = parts;
  }

  /** @param {string} text @param {Context} cx @param {string | null} [thread] */
  refuse(text, cx, thread = null) {
    this.problem = { text, thread };
    cx.notify();
  }

  /** The user goes on. @returns {boolean} whether a problem showed */
  clear() {
    const over = Boolean(this.problem);
    this.problem = null;
    return over;
  }

  /** The line to show now, once. */
  takeGoal() {
    const { goal } = this;
    this.goal = "";
    return goal;
  }

  /** After each read of the history. */
  settle() {
    const { history, threads, fields, composer } = this.parts, awaited = history.entries.find(({ id }) => id === this.awaited);
    if (awaited && !isLive(awaited)) {
      // It does not move the list under a thread where the user writes now.
      if ([null, composer.field, threads.open.get(awaited.thread ?? awaited.id)].includes(fields.typing)) this.goal = awaited.id;
      this.awaited = "";
    }
    threads.settle(history.threads().map(({ id }) => id));
  }

  /** Another window deleted the thread of a text. @param {string} text @param {boolean} typing */
  orphan(text, typing) {
    const { composer } = this.parts;
    composer.add(text);
    if (typing) composer.focus();
    this.problem = { text: "The thread of your text was deleted elsewhere. The text is in this field now.", thread: null };
  }

  /** Start a thread. @param {string} text @param {Context} cx @returns {boolean} whether it went */
  submit(text, cx) {
    if (!text.trim()) return false;
    const { composer, models } = this.parts, refusal = composer.refusal(cx);
    composer.field.set(text); // without the line break of Enter
    if (refusal) {
      composer.follow();
      this.refuse(refusal, cx);
      return false;
    }
    const went = this.send(text, models.choice, composer.reads(), cx, { typed: true, check: true });
    if (went) composer.field.set("");
    return went;
  }

  /** Go on in a thread, with the session or the repo that it had. @param {string} id @param {string} text @param {Context} cx */
  goOn(id, text, cx) {
    const { history, threads, models } = this.parts, field = threads.open.get(id), thread = history.thread(id);
    if (!thread || !text.trim()) return;
    field.set(text);
    if (isLive(thread.last)) return this.refuse("Wait for the result of this prompt first. Nothing was sent.", cx, id);
    if (this.send(text, models.choice, threads.reads(id, thread.last), cx, { thread: id, typed: true })) field.set("");
  }

  /** @param {string} text @param {Choice} choice @param {Reads} reads @param {Context} cx @param {From} from @returns {boolean} false if the text is too long */
  send(text, choice, { session = null, repo = null }, cx, { thread = null, typed = false, check = false }) {
    const { history, threads, composer, models } = this.parts, { space, without } = composer, prompt = text.trim();
    if (prompt.length > PROMPT_CHARACTERS) {
      this.refuse(`Shorten the prompt to ${thousands(PROMPT_CHARACTERS)} characters.`, cx, thread);
      return false;
    }
    const at = Date.now(), id = entryId(at), { tool, model, effort } = choice;
    const request = { state: /** @type {const} */ ("queued"), prompt, tool, model, name: modelName(choice, models.groups), effort, session, repo, thread };
    history.add({ ...request, id, at });
    this.problem = null;
    if (typed && !thread) composer.leaveOut(false); // it was for this prompt only
    threads.show(thread ?? id);
    this.awaited = id;
    // With no result yet, a thread has no field.
    this.goal = thread && history.thread(thread)?.results ? fieldOf(thread) : rowOf(thread ?? id);
    cx.notify();
    cx.spawn(async (cx) => {
      const { saved, error } = await history.start(id, request, () => composer.check(check ? session : null));
      if (!error) history.refresh(cx);
      else if (!saved && typed && (thread ? threads.giveBack(thread, text) : composer.giveBack(text, space, without))) {
        history.drop(id);
        this.refuse(`“${startOf(prompt, 40)}” was not sent. ${errorMessage(error)}`, cx, thread);
      } else if (!history.fail(id, `Sharpen could not start: ${errorMessage(error)}`, !saved)) this.refuse(errorMessage(error), cx, thread);
      cx.notify();
    });
    return true;
  }

  /** Run a failed entry again, with a choice that stays. One that was never saved gives its place to the new one. @param {Entry} entry @param {Choice} choice @param {Context} cx */
  again(entry, choice, cx) {
    const { id, unsaved, prompt, thread } = entry, { history, models, threads } = this.parts;
    if (choice !== entry) models.set(choice);
    if (unsaved) history.drop(id);
    this.send(prompt, choice, threads.reads(thread ?? id, entry), cx, { thread: thread ?? (unsaved ? null : id), check: unsaved && !thread });
  }

  /** @param {Entry} entry @param {Context} cx */
  stop({ id, thread }, cx) {
    cx.spawn(async (cx) => {
      try { await this.parts.history.stop(id); }
      catch (e) { this.refuse(errorMessage(e), cx, thread ?? id); }
    });
  }
}
