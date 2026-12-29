// The questions of the user about the shown visual, with one small field below it. A new run of the
// tool answers from the visual and the transcript, so the session gets no prompt and keeps no answer.
import { div, svg } from "gpui-kit";
import { Button, Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { askAbout, isLive, isStopping, jobsError, questionsOf, stop, watchJobs } from "./jobs.js";
import { link, note } from "./ui.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Job } from "./jobs.js" */
/** @import { Visual } from "./sets.js" */

const LONGEST = 2000; // as in workbench-visuals.py
const TOOLS = { claude: "Claude", codex: "Codex" };

/** The name of the tool that answers for an account. @param {{ profile: string }} session */
export const answerer = ({ profile }) => TOOLS[/** @type {keyof typeof TOOLS} */ (profile.split("-")[0])] ?? "";

/** The line of a run: what it does, and a way to stop it. @param {string} id @param {string} text @param {Record<string, Color>} t */
export function running(id, text, t) {
  const stopping = isStopping(id);
  return h_flex().gap(6).items_center().child(div().id(`visuals-running-${id}`).role("status").min_w(0).text_color(t.muted).child(text))
    .child(link(`visuals-stop-${id}`, stopping ? "Stopping…" : "Stop", "Stop this run", t).disabled(stopping).on_click((_e, cx) => stop(id, cx)));
}

export class Ask {
  /** Call in `init`: no native state can start during `render`. @param {(cx: Context) => void} back gives the keyboard to the panel */
  constructor(back) {
    this.back = back;
    /** Whether the field has the keyboard. */
    this.typing = false;
    /** Whether the user closed the answers. */
    this.folded = false;
    this.scroll = ScrollHandle.new();
    /** The last question that the list showed and its state, to go to a new one and to its answer. */
    this.last = "";
    /** @type {Visual | null} */
    this.visual = null;
    this.input = InputState.new({ placeholder: "Ask about this visual…" });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  release() {
    this.input.release();
    this.scroll.release();
  }

  /** Whether a key is for the field. Escape leaves it. @param {string} key @param {Context} cx @returns {"" | "done" | "text"} */
  key(key, cx) {
    if (!this.typing) return "";
    if (key !== "escape") return "text";
    this.typing = false;
    this.back(cx);
    return "done";
  }

  /** Why Enter asks nothing now, or "". */
  block() {
    const length = [...this.input.value().trim()].length;
    if (questionsOf(this.visual).some(isLive)) return "Wait for the answer, or stop it.";
    return length > LONGEST ? `Shorten the question to ${LONGEST.toLocaleString("en")} characters.` : "";
  }

  /** @param {Context} cx */
  submit(cx) {
    const question = this.input.value().trim();
    if (!question || !this.visual || this.block()) return;
    this.input.set_value("");
    this.folded = false;
    askAbout(question, this.visual, cx);
  }

  /** @param {Job} job @param {Record<string, Color>} t */
  answer(job, t) {
    const { id, prompt, state, result, error } = job;
    return v_flex().id(`visuals-answer-${id}`).flex_none().gap(3).line_height("18px")
      .child(div().font_medium().child(prompt))
      .child(isLive(job) ? running(id, `${answerer(job.session)} is answering…`, t)
        : state === "failed" ? v_flex().items_start().gap(2).child(div().role("alert").text_color(t.ansi1).child(error))
          .child(link(`visuals-again-${id}`, "Ask again", "Ask the same question again", t).on_click((_e, cx) => { if (!this.block()) askAbout(prompt, this.visual, cx); }))
          : div().child(result));
  }

  /** @param {Visual} visual @param {number} height of the answers at most @param {Record<string, Color>} t @param {Context} cx */
  draw(visual, height, t, cx) {
    this.visual = visual;
    watchJobs(cx);
    const jobs = questionsOf(visual), name = answerer(visual.owner.session), block = this.block(), off = Boolean(block) || !this.input.value().trim();
    const last = JSON.stringify([jobs.at(-1)?.id, jobs.at(-1)?.state]);
    if (last !== this.last) {
      this.last = last;
      if (jobs.length) this.scroll.scroll_to_item(jobs.length - 1);
    }
    const fold = `${this.folded ? "Show" : "Hide"} the answers`;
    const about = visual.kind === "picture" ? `${name} knows only the caption of this picture, and can be wrong.` : `${name} can be wrong.`;
    return v_flex().id("visuals-ask").flex_none().px(14).pt(6).pb(6).gap(4).border_t_1().border_color(t.border)
      .when(jobs.length > 0, (el) => el.child(h_flex().child(Button.new("visuals-answers").flex().flex_none().items_center().gap(5).h(20).pr(4).rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
        .tooltip(fold).accessibility_label(fold).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => { this.folded = !this.folded; cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${this.folded ? "right" : "down"}.svg`).size(11).flex_none()).child(jobs.length === 1 ? "1 question" : `${jobs.length} questions`))))
      .when(jobs.length > 0 && !this.folded, (el) => el.child(v_flex().id("visuals-thread").max_h(height).gap(12).overflow_y_scrollbar().track_scroll(this.scroll).children(jobs.map((job) => this.answer(job, t)))))
      .child(h_flex().flex_none().h(28).pl(8).pr(2).gap(6).items_center().rounded(7).border_1().border_color(this.typing ? t.accent : t.input).bg(t.background)
        .child(div().flex_1().min_w(0).child(Input.new(this.input).w_full().h(24).text_size(12.5).text_color(t.foreground).accessibility_label("Ask about this visual. Enter sends the question, and Escape leaves the field")))
        .child(Button.new("visuals-ask-send").disabled(off).flex().flex_none().items_center().h(24).px(9).rounded(5).text_size(12.5).font_medium().accessibility_label(`Ask. ${block || "Sends the question"}`)
          .text_color(off ? t.dim : t.accent).when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.submit(cx))).focus((s) => s.bg(t.selected)).child("Ask")))
      .child(note(jobsError() ? `The earlier answers cannot be read. ${jobsError()}` : block || `Not sent to the session. ${about}`, t).px(2).id("visuals-ask-note"));
  }
}
