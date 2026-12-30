// The top of the panel: the field for a new prompt, which always starts a thread, what Enter sends with it, and the model.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spacer } from "../../../shared/ui/button.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { toolName } from "../../../shared/tools.js";
import { contentOf } from "../../../shared/sharpen/source.js";
import { LOOKING } from "../composer.js";
import { CONTROL, problemNote, sendField, sourceChip } from "./parts.js";

/** @import { Context, KeyBinding } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { default as Sharpen } from "../main.js" */

const DRAFT = "SharpenDraft"; // the key context of a text that Up and Down can replace
/** The action of a key. @param {string} key */
const action = (key) => `workbench-sharpen.${key}`;
/** The text area's own bindings take Up and Down before a key handler does. */
export const KEYS = ["up", "down"].map((keystroke) => ({ keystroke, action: action(keystroke), context: `${DRAFT} > Input` }));

/** `problem` is why nothing was sent, or "". @param {Sharpen} view @param {string} problem @param {Theme} t */
export function newPrompt({ composer, fields, models, picker }, problem, t) {
  const reads = composer.reads(), { looking, reason } = reads, { last } = composer.source.found, content = contentOf(reads);
  composer.drawn = composer.key();
  composer.free = composer.recalls();
  const full = `Enter sends ${content ? `${content} and your text` : "only your text"} to ${toolName(models.choice.tool)}.${reads.session && last ? ` Its last prompt: “${last}”` : ""}`;
  /** @param {1 | -1} by @returns {(e: unknown, cx: Context) => void} */
  const recall = (by) => (_e, cx) => { if (!composer.recall(by, cx)) cx.propagate(); };
  const chip = looking ? div().id("sharpen-reads").role("status").h(CONTROL).pt(4).min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(LOOKING)
    : sourceChip("sharpen-reads", reads, {
      full, left: composer.left, leave: (alone, cx) => {
        composer.without = alone ? reads.session.id : "";
        composer.focus();
        cx.notify();
      },
    }, t);
  return v_flex().id("sharpen-new").flex_none().px(PAD).pb(10).gap(6)
    .child(div().id("sharpen-composer").when(composer.free, (el) => el.key_context(DRAFT)).on_action(action("up"), recall(1)).on_action(action("down"), recall(-1))
      .child(sendField({
        id: "sharpen-draft", field: composer.field, about: "Sharpen (Enter)",
        label: "Rough prompt. Enter sharpens it, Shift Enter adds a line, Up in the empty text brings earlier prompts",
      }, fields, t)))
    .child(h_flex().gap(8).items_center().child(chip).child(spacer()).child(picker.render(t)))
    .when(Boolean(reason), (el) => el.child(div().id("sharpen-reason").text_size(SMALL).text_color(t.muted).child(reason)))
    .when(Boolean(problem), (el) => el.child(problemNote(problem, t)));
}
