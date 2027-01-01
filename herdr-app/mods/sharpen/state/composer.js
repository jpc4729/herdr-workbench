// The new prompt: its text, which each space keeps for itself, and what the next Enter reads.
import { location } from "../../../shared/window/last-terminal.js";
import { RepoSource, SessionSource } from "../../../shared/sharpen/source.js";
import { checkSession } from "../../../shared/sharpen/programs.js";
import { readsOf } from "../../../shared/sharpen/model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Session } from "../../../shared/sharpen/model.js" */
/** @import { Fields } from "./fields.js" */
/** `earlier` gives the prompts that the user can bring back, the newest first. @typedef {{ send: (text: string, cx: Context) => void, earlier: () => string[] }} Panel */

export const LOOKING = "Looking at this terminal…";

/** The ID of the space on screen. */
const here = () => location().space ?? "";

export class Composer {
  /** The ID of the session that the next new prompt leaves out. */
  without = "";
  /** The space of the text. */
  space = here();
  /** What the user left in the others. @type {Map<string, string>} */
  drafts = new Map();
  drawn = ""; // what the last frame says that Enter reads

  /** @param {Fields} fields @param {Panel} panel */
  constructor(fields, { send, earlier }) {
    this.field = fields.make("Write a rough prompt, then press Enter", 2, send, earlier);
    this.source = new SessionSource(checkSession);
    this.repo = new RepoSource();
  }

  // ---- The text --------------------------------------------------------------

  get text() {
    return this.field.input.value();
  }

  focus() {
    this.field.input.focus();
  }

  /** Bring the text of the space that shows now. Not in `render`: a field is native state. */
  follow() {
    this.drafts.set(this.space, this.text);
    this.space = here();
    this.field.set(this.drafts.get(this.space) ?? "");
  }

  /** Whether another space shows now. */
  get away() {
    return here() !== this.space;
  }

  /** @param {string} text @param {string} space @param {string} without the session that it left out @returns {boolean} false if the space has another text now */
  giveBack(text, space, without) {
    const shown = this.space === space;
    if (shown ? this.text : this.drafts.get(space)) return false;
    if (shown) this.field.set(text);
    else this.drafts.set(space, text);
    this.without ||= without;
    return true;
  }

  /** Below what the user wrote. @param {string} text */
  add(text) {
    this.field.set([this.text, text].filter(Boolean).join("\n\n"));
  }

  // ---- What it reads ---------------------------------------------------------

  /** Look at the terminal of this moment. @param {Context} cx */
  look(cx) {
    this.source.now(cx);
    this.repo.now(cx);
  }

  /** Look again at the next frame, such as after another opening of the panel. */
  forget() {
    this.source.forget();
    this.repo.forget();
  }

  /** Leave out the session of the next new prompt, or take it back. @param {boolean} alone */
  leaveOut(alone) {
    this.without = alone ? this.source.found.session.id : "";
  }

  /** What the next Enter reads. */
  reads() {
    return readsOf(this.source.found, this.repo.found, this.without);
  }

  /** The session that the user left out, if the terminal still has it. @returns {Session | null} */
  get left() {
    return this.without ? this.source.found.session : null;
  }

  /** The session and the repo of the next Enter, to compare. */
  key() {
    const { session, repo } = this.reads();
    return `${session?.id}:${repo?.root}`;
  }

  /** Call it where the prompt is drawn, for what the user saw. */
  see() {
    this.drawn = this.key();
  }

  /** Why Enter sends nothing now, or "". The user must see first what it sends. @param {Context} cx */
  refusal(cx) {
    this.look(cx);
    if (this.reads().looking) return `${LOOKING} Nothing was sent. Press Enter again in a moment.`;
    return this.away || this.drawn && this.drawn !== this.key() ? "The terminal changed, so nothing was sent. See what Enter sends now, then press it again." : "";
  }

  /** The terminal can have another session since the last frame. @param {Session | null} session */
  async check(session) {
    if (!session || await this.source.confirm(session)) return;
    this.source.forget();
    throw Error("This terminal has another session now. See what Enter sends, then press it again.");
  }
}
