// The state of a prompt review: prepares the request and cancels it when the view changes.
import { machines } from "herdr";
import { request } from "../../shared/search.js";
import { readerState } from "./ui.js";

/** @import { EditorState } from "gpui-base" */
/** @import { Context } from "gpui-kit" */
/** @import { Detail } from "./detail.js" */
/** @import { UI } from "./ui.js" */
/** @import { Insights } from "./metrics.js" */
/** @typedef {{reference: string, expires: number, input: string, next?: string, reason: string, recipient: string, provider: string, model: string, account: string, organization: string, billing: string, usage: string, gaps: string, included: number, omitted: number, omittedAt?: number, inputBytes: number, bodyBytes: number, instructionBytes: number, framingBytes: number, outputLimit: number}} Preview */

const ready = () => machines().some((host) => !host.name && host.layout === "ready");

/** @param {unknown} code */
function failure(code) {
  if (code === "expired") return "This preview expired.";
  if (code === "changed") return "The history or destination changed.";
  return "Could not confirm the review.";
}

/** @param {string} reference */
async function cancel(reference) {
  if (!reference) return;
  try {
    await request("", { op: "assess-cancel", reference });
  } catch {
    // The preview expires by itself.
  }
}

export class Review {
  /** @type {"idle" | "loading" | "preview" | "failed"} */
  stage = "idle";
  /** @type {Preview | null} */
  preview = null;
  /** @type {string[]} */
  cursors = [];
  generation = 0;
  destination = false;
  notice = "";
  /** @type {EditorState} */
  text;

  /** @param {Detail} detail @param {UI} ui @param {Insights} model */
  constructor(detail, ui, model) {
    this.detail = detail;
    this.ui = ui;
    this.model = model;
  }

  get active() {
    return this.stage !== "idle";
  }

  get eligible() {
    const d = this.detail;
    return d.row?.machine === "" && ready() && d.page?.message && d.page.promptCount > 0 && !d.page.stale
      && !d.failed && !d.loading && !d.copying && !this.model.unavailable;
  }

  get target() {
    const { row, page, prompt } = this.detail;
    const { at, role, turn, anchor } = page.message;
    return { machine: "", key: row.sourceKey, sessionRevision: row.sessionRevision,
      kind: prompt ? "prompt" : "session", at, role, turn, anchor };
  }

  close() {
    const reference = this.preview?.reference;
    this.generation++;
    this.stage = "idle";
    this.preview = null;
    this.cursors = [];
    this.notice = "";
    this.destination = false;
    this.text?.blur();
    this.text?.release();
    this.text = null;
    return cancel(reference);
  }

  back() {
    void this.close();
    this.ui.focus("review");
  }

  /** @param {number} generation */
  current(generation) {
    return this.generation === generation && this.active;
  }

  /** @param {Context} cx */
  open(cx) {
    if (!this.eligible || this.detail.check) return;
    if (this.active) void this.close();
    this.text = readerState();
    const target = this.target, generation = ++this.generation;
    this.stage = "loading";
    this.ui.focus("cancel-review");
    cx.spawn(async (cx) => {
      try {
        await this.prepare(cx, generation, { op: "assess-prepare", ...target }, [""]);
      } catch (error) {
        this.reject(cx, generation, error);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx @param {number} generation @param {{op: string} & Record<string, unknown>} input @param {string[]} cursors */
  async prepare(cx, generation, input, cursors) {
    /** @type {Preview} */
    const p = await request("", input);
    if (!this.current(generation)) return cancel(p.reference);
    if (!this.eligible || !p.reference || typeof p.input !== "string" || !Number.isSafeInteger(p.expires)
      || (this.preview && (p.reference !== this.preview.reference || p.expires !== this.preview.expires))
      || (p.next && cursors.includes(p.next))) {
      void cancel(p.reference);
      return this.fail("Could not verify this preview.");
    }
    this.preview = p;
    this.cursors = cursors;
    this.stage = "preview";
    this.destination = false;
    this.text.set_value(p.input);
    this.ui.focus("cancel-review");
    const delay = p.expires - Date.now();
    if (delay <= 0) return this.fail("This preview expired.");
    cx.timer.after(delay, (cx) => {
      if (this.current(generation) && this.stage === "preview") {
        this.fail("This preview expired.");
        cx.notify();
      }
    });
  }

  /** @param {Context} cx @param {number} delta */
  move(cx, delta) {
    const p = this.preview;
    if (this.stage !== "preview" || (delta < 0 ? this.cursors.length < 2 : !p.next)) return;
    const cursors = delta < 0 ? this.cursors.slice(0, -1) : [...this.cursors, p.next];
    const generation = ++this.generation;
    this.stage = "loading";
    this.ui.focus("cancel-review");
    cx.spawn(async (cx) => {
      try {
        await this.prepare(cx, generation, { op: "assess-prepare", machine: "", reference: p.reference, cursor: cursors.at(-1) }, cursors);
      } catch (error) {
        this.reject(cx, generation, error);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx @param {number} generation @param {unknown} error */
  reject(cx, generation, error) {
    if (!this.current(generation)) return;
    const code = error && typeof error === "object" && "code" in error ? error.code : "";
    this.fail(failure(code));
    const host = this.model.hosts.get("");
    if (code === "changed" && host?.layout === "ready") this.model.refresh(cx, host);
  }

  /** @param {string} reason */
  fail(reason) {
    void this.close();
    this.stage = "failed";
    this.notice = reason + " Nothing was sent.";
    this.ui.focus("cancel-review");
  }

  /** @param {Context} cx @param {number} at */
  showSource(cx, at) {
    const d = this.detail;
    if (!Number.isSafeInteger(at) || at < 0 || at >= d.page.messageCount) return;
    this.back();
    if (d.prompt) {
      d.origin = d.page;
      d.prompt = false;
    }
    if (d.page.message.at !== at) d.load(cx, { at });
    this.ui.focus("back");
  }
}
