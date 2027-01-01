// The top of the panel: the field for a new prompt, which always starts a thread, what Enter sends with it, and the model.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spacer } from "../../../shared/ui/controls/button.js";
import { recallKeys, recalling } from "../../../shared/ui/controls/message.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { toolName } from "../../../shared/tools.js";
import { contentOf } from "../../../shared/sharpen/model.js";
import { LOOKING } from "../state/composer.js";
import { CONTROL, problemNote, sendField, sourceChip } from "./parts.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Composer } from "../state/composer.js" */
/** @import { Fields } from "../state/fields.js" */
/** @import { Models } from "../state/models.js" */
/** @import { ModelPicker } from "./models.js" */
/** @typedef {{ composer: Composer, fields: Fields, models: Models, picker: ModelPicker }} Parts */

const DRAFT = "SharpenDraft";
export const KEYS = recallKeys(DRAFT);

/** `problem` is why nothing was sent, or "". @param {Parts} parts @param {string} problem @param {Theme} t */
export function newPrompt({ composer, fields, models, picker }, problem, t) {
  const reads = composer.reads(), { looking, reason } = reads, { last } = composer.source.found, content = contentOf(reads);
  composer.see();
  const full = `Enter sends ${content ? `${content} and your text` : "only your text"} to ${toolName(models.choice.tool)}.${reads.session && last ? ` Its last prompt: “${last}”` : ""}`;
  const chip = looking ? div().id("sharpen-reads").role("status").h(CONTROL).pt(4).min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(LOOKING)
    : sourceChip("sharpen-reads", reads, {
      full, left: composer.left, leave: (alone, cx) => {
        composer.leaveOut(alone);
        composer.focus();
        cx.notify();
      },
    }, t);
  return v_flex().id("sharpen-new").flex_none().px(PAD).pb(10).gap(6)
    .child(recalling(div().id("sharpen-composer"), composer.field, DRAFT)
      .child(sendField({
        id: "sharpen-draft", field: composer.field, about: "Sharpen (Enter)",
        label: "Rough prompt. Enter sharpens it, Shift Enter adds a line, Up in the empty text brings earlier prompts",
      }, fields, t)))
    .child(h_flex().gap(8).items_center().child(chip).child(spacer()).child(picker.render(t)))
    .when(Boolean(reason), (el) => el.child(div().id("sharpen-reason").text_size(SMALL).text_color(t.muted).child(reason)))
    .when(Boolean(problem), (el) => el.child(problemNote(problem, t)));
}
