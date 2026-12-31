// The new prompt: its text, which each space keeps for itself, the earlier prompts that ↑ and ↓ bring back, and what the next Enter reads.
import { location } from "../../shared/sessions/live/last-terminal.js";
import { RepoSource, SessionSource, checkSession, readsOf } from "../../shared/sharpen/source.js";

/** @import { Context } from "gpui-kit" */
/** @import { Session } from "../../shared/sharpen/model.js" */
/** @import { Fields } from "./fields.js" */
/** `earlier` gives the prompts that the user can bring back, the newest first. @typedef {{ send: (text: string, cx: Context) => void, earlier: () => string[] }} Panel */

export const LOOKING = "Looking at this terminal…";

/** The ID of the space on screen. */
const here = () => location().space ?? "";

export class Composer {
  /** The earlier prompt in the field, and its place from the newest one. @type {{ prompts: string[], at: number } | null} */
  recalled = null;
  /** The ID of the session that the next new prompt leaves out. */
  without = "";
  /** The space on screen, and the text that the user left in the others. @type {string | undefined} */
  space = undefined;
  /** @type {Map<string, string>} */
  drafts = new Map();
  free = true; // what `recalls` gave in the last frame
  drawn = ""; // what the last frame says that Enter reads

  /** @param {Fields} fields @param {Panel} panel */
  constructor(fields, { send, earlier }) {
    this.field = fields.make("Write a rough prompt, then press Enter", 2, send);
    this.earlier = earlier;
    this.source = new SessionSource(checkSession);
    this.repo = new RepoSource();
  }

  release() {
    this.source.closed = true;
    this.field.input.release();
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

  /** Whether another space shows now than the one of the text. */
  get away() {
    this.space ??= here();
    return here() !== this.space;
  }

  /** @param {string} text @param {string} space @returns {boolean} false if the space has another text now */
  giveBack(text, space) {
    const shown = this.space === space;
    if (shown ? this.text : this.drafts.get(space)) return false;
    if (shown) this.field.set(text);
    else this.drafts.set(space, text);
    return true;
  }

  /** Below what the user wrote. @param {string} text */
  add(text) {
    this.field.set([this.text, text].filter(Boolean).join("\n\n"));
  }

  /** Whether Up and Down can replace the text: only an empty one, or an earlier prompt that the user did not change. */
  recalls() {
    const { text } = this;
    return !text || Boolean(this.recalled) && text === this.recalled.prompts[this.recalled.at];
  }

  /** As in a shell: Up brings the prompt before this one, and Down goes back to the empty text. Nothing is sent. @param {1 | -1} by @param {Context} cx @returns {boolean} false if the key is for the text area */
  recall(by, cx) {
    const { text, field: { input } } = this;
    if (!this.recalls() || input.selected_range().start) return false;
    const { prompts, at } = text ? this.recalled : { prompts: [...new Set(this.earlier())], at: -1 };
    if (at + by >= prompts.length) return Boolean(text);
    if (at + by < -1) return false;
    this.recalled = at + by < 0 ? null : { prompts, at: at + by };
    this.field.set(this.recalled ? prompts[at + by] : "");
    input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
    cx.notify();
    return true;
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
    return JSON.stringify([session?.id, repo?.root]);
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
