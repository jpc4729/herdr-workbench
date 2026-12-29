// The Proof tab: the claims of the agent, each with its evidence. claims.js has the
// rules. A click opens a picture, or asks the session to check one claim.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { proofs } from "./claims.js";
import { Lines } from "../../shared/lines.js";
import { actionButton, alarm } from "../../shared/parts.js";
import { drawing } from "./pictures.js";
import { DRAFT, claimPrompt } from "../../shared/prompts.js";
import { sendBlock, sendPrompt } from "../../shared/send.js";
import { titleOf } from "./sets.js";
import { stepOf } from "./steps.js";
import { Frames, link, monospace, note, openLarge } from "./ui.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Proof as Claim, Proofs } from "./claims.js" */
/** @import { Go } from "./main.js" */
/** @import { Model } from "./sets.js" */
/** @import { Line } from "../../shared/lines.js" */

const THUMB = { width: 114, height: 72 }, THUMB_ROOM = { width: THUMB.width - 2, height: THUMB.height - 2 }; // in its border
const CLAIMS = 24; // a branch can have many, so more come after a click

export class Proof {
  /** @param {Go} go */
  constructor(go) {
    this.go = go;
    this.frames = new Frames();
    this.lines = new Lines();
    this.most = CLAIMS;
    /** The rules run once for each model. @type {{ model: Model | null, proofs: Proofs | null }} */
    this.last = { model: null, proofs: null };
  }

  release() {
    this.lines.release();
  }

  /** @param {KeyEvent} event @param {boolean} focused @param {Context} cx */
  panelKey({ key }, focused, cx) {
    return this.lines.key(key, focused, cx);
  }

  /** @param {Claim} claim @param {Model} model @param {string} busy why the session takes no prompt @param {Record<string, Color>} t @returns {Line} */
  claim({ key, set, place, text, state, status, details, visual, step: ran, command, ask, block: other }, model, busy, t) {
    const { shown, scope } = model, step = ran || stepOf(visual, model);
    const block = other || busy, askId = `ask-${key}`, openId = `claim-open-${key}`, stepId = `claim-step-${key}`;
    const open = visual && (() => openLarge("pictures", visual.key, scope));
    /** @param {Context} cx */
    const show = (cx) => this.go("map", step, cx);
    /** @param {Context} cx */
    const send = (cx) => { if (!block) sendPrompt(shown, claimPrompt(set, place), cx); };
    const color = state === "failed" ? t.ansi1 : state === "attached" || state === "undated" ? t.muted : alarm(t);
    const about = [text, status, ...details, ...other ? [other] : [], ...command ? [`Command: ${command}`] : []].map((part) => part.replace(/\.?$/, ".")).join(" ");
    return { stops: [{ id: key, press: open }, ...step ? [{ id: stepId, press: show }] : [], ...ask ? [{ id: askId, press: send }] : []], draw: (chosen) => v_flex().id(`claim-${key}`).role("list_item").accessibility_label(about)
      .flex_none().px(14).py(12).gap(8).border_t_1().border_color(t.border).when(chosen === key, (el) => el.bg(t.selected))
      .child(div().line_height("18px").font_medium().child(text))
      .when(Boolean(visual), (el) => el.child(h_flex().child(Button.new(`claim-picture-${key}`).flex().flex_none().items_center().justify_center().w(THUMB.width).h(THUMB.height)
        .rounded(6).border_1().border_color(t.border).overflow_hidden().bg(t.canvas).cursor_pointer().tooltip("Open large").accessibility_label(`${visual.caption}. ${titleOf(visual)}. Open large`)
        .hover((s) => s.border_color(t.input)).focus((s) => s.border_color(t.accent)).on_click(open)
        .child(drawing(visual, "thumb", THUMB_ROOM, this.frames.time, t)))))
      .when(Boolean(command), (el) => el.child(div().px(12).py(9).rounded(6).bg(t.canvas).font_family(monospace()).text_size(12).line_height("18px").child(command)))
      .child(h_flex().gap(12).items_center()
        .child(v_flex().flex_1().min_w(0).gap(1).line_height("18px")
          .child(div().text_color(color).child(status))
          .children([...details, ...ask && block ? [block] : []].map((detail) => note(detail, t))))
        .when(Boolean(step), (el) => el.child(link(stepId, "Show step", "Show the step with this evidence in Map", t).when(chosen === stepId, (el) => el.bg(t.selected)).on_click((_e, cx) => show(cx))))
        .child(ask ? actionButton(askId, { button: "Ask to check", about: `Asks the session to check claim ${place} and to save the result. ${DRAFT}`, block }, chosen === askId, t).on_click((_e, cx) => send(cx))
          : visual ? link(openId, "Open", `Open large: ${visual.caption}`, t).on_click(open) : div())) };
  }

  /** @param {Model} model @param {Record<string, Color>} t @returns {Line[]} */
  list(model, t) {
    if (this.last.model !== model) this.last = { model, proofs: proofs(model.look, model.scope, Date.now()) };
    const { claims, summary, notes, why } = this.last.proofs, more = Math.min(claims.length - this.most, CLAIMS), { target } = model.shown;
    const busy = target ? sendBlock(target.terminal) : "";
    /** @param {Context} cx */
    const press = (cx) => { this.most += CLAIMS; cx.notify(); };
    return [
      { draw: () => why ? note(why, t).px(14).pt(12) : v_flex().id("proof-summary").role("status").flex_none().px(14).py(12).line_height("18px")
        .child(div().child(summary)).child(div().text_color(t.muted).child("The agent chose the evidence, so open it to check.")) },
      ...notes.map((text) => ({ draw: () => note(text, t).px(14).pb(12) })),
      ...claims.slice(0, this.most).map((claim) => this.claim(claim, model, busy, t)),
      ...more > 0 ? [{ stops: [{ id: "more", press }], draw: (/** @type {string} */ chosen) => h_flex().flex_none().px(14).py(10)
        .child(link("proof-more", `Show ${more} more`, "Show more claims", t).when(chosen === "more", (el) => el.bg(t.selected)).on_click((_e, cx) => press(cx))) }] : [],
    ];
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {boolean} focused @param {Context} cx */
  panel(model, t, focused, cx) {
    this.frames.start();
    return this.frames.finish(this.lines.draw("visuals-proof", this.list(model, t), focused, cx));
  }
}
