// The editor of the verify recipe, which takes the place of the list.
import { div } from "gpui-kit";
import { Textarea, v_flex } from "gpui-base";
import { askFirst } from "../../shared/window/ask.js";
import { buttonRow, textButton } from "../../shared/ui/controls/button.js";
import { fieldFrame } from "../../shared/ui/controls/field.js";
import { PAD, TEXT } from "../../shared/ui/look.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Recipe } from "./recipe.js" */

/** The command that says yes to the question below, for this editor only. @param {Recipe} recipe */
export const discardCommand = ({ key }) => `discard-recipe:${JSON.stringify(key)}`;

/** Unlike the way back, this loses the edits. @param {Recipe} recipe */
const askDiscard = (recipe) => askFirst({
  title: "Discard your edits?", detail: `Your changes to the verify recipe for “${recipe.name}” go away. Workbench keeps no copy.`,
  verb: "Discard edits", destructive: true, command: { name: `workbench-sources.${discardCommand(recipe)}` },
});

/** @param {Recipe} recipe @param {(cx: Context) => void} saved runs when a save closed the editor @param {Theme} t */
export function recipePage(recipe, saved, t) {
  const { busy, error, name, typing } = recipe, dirty = recipe.dirty(), label = `Verify recipe for ${name}`;
  return v_flex().id("recipe-editor").flex_1().min_h(0).px(PAD).pb(12).gap(10).line_height("18px")
    .child(v_flex().flex_none().child(div().child(`For ${name}`))
      .child(div().text_color(t.muted).child("Agents follow it when they try a change. It stays on this Mac, outside the repository.")))
    .child(fieldFrame("recipe-field", { typing }, t).flex_1().min_h(0).p(8).child(Textarea.new(recipe.input).accessibility_label(label).size_full().text_size(TEXT).line_height("18px").text_color(t.foreground)))
    .when(Boolean(error), (el) => el.child(div().id("recipe-error").role("alert").flex_none().text_color(t.blocked).child(error)))
    .child(buttonRow(
      textButton({ id: "recipe-discard", text: "Discard edits…", about: "Closes the editor without your edits", off: !dirty || busy, press: () => askDiscard(recipe) }, t),
      textButton({ id: "recipe-save", text: busy ? "Saving…" : "Save", about: "Gives it to all agents", kind: "primary", off: !dirty, busy, press: (cx) => recipe.save(cx, saved) }, t),
    ));
}
