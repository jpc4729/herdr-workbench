// The verify recipe of the repository: its line in the list, and its editor, which takes the place of the list.
import { div } from "gpui-kit";
import { Textarea, h_flex, v_flex } from "gpui-base";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { fieldFrame } from "../../../shared/ui/controls/field.js";
import { GAP, PAD, SMALL, TEXT, faint, spoken } from "../../../shared/ui/look.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Line } from "../../../shared/ui/lists/lines.js" */
/** @import { Recipe, RecipeState } from "../state/recipe.js" */

const LINE = "18px";

/** @param {RecipeState} state @param {(cx: Context) => void} press opens the editor @param {Theme} t @returns {Line} */
export function recipeLine({ title, details, action, failed }, press, t) {
  const id = "recipe", turn = "recipe-edit";
  return {
    stops: [{ id }, ...action ? [{ id: turn, press }] : []],
    draw: (chosen) => h_flex().id(id).role("list_item").flex_none().px(PAD).py(5).gap(GAP).items_center().line_height(LINE).when(chosen === id, (el) => el.bg(t.selected))
      .accessibility_label(spoken(`Verify recipe: ${title}`, ...details))
      .child(v_flex().flex_1().min_w(0).child(div().child("Verify recipe")).child(div().text_size(SMALL).text_color(failed ? t.blocked : faint(chosen === id, t)).child(title))
        .children(details.map((line) => div().text_size(SMALL).text_color(faint(chosen === id, t)).child(line))))
      .when(Boolean(action), (el) => el.child(textButton({ id: turn, text: action, about: "Opens the verify recipe in this panel", ring: chosen === turn, press }, t))),
  };
}

/** @param {Recipe} recipe @param {(cx: Context) => void} saved runs when a save closed the editor @param {Theme} t */
export function recipePage(recipe, saved, t) {
  const { busy, name, typing } = recipe, error = [recipe.unkept, recipe.error].filter(Boolean).join("\n"), dirty = recipe.dirty(), label = `Verify recipe for ${name}`;
  return v_flex().id("recipe-editor").flex_1().min_h(0).px(PAD).pb(12).gap(10).line_height(LINE)
    .child(v_flex().flex_none().child(div().child(`For ${name}`))
      .child(div().text_color(t.muted).child("Agents follow it when they try a change. It stays on this Mac, outside the repository.")))
    .child(fieldFrame("recipe-field", { typing }, t).flex_1().min_h(0).p(8).child(Textarea.new(recipe.input).accessibility_label(label).size_full().text_size(TEXT).line_height(LINE).text_color(t.foreground)))
    .when(Boolean(error), (el) => el.child(div().id("recipe-error").role("alert").flex_none().text_color(t.blocked).child(error)))
    .child(buttonRow(
      textButton({ id: "recipe-discard", text: "Discard edits…", about: "Closes the editor without your edits", off: !dirty || busy, press: () => recipe.askDiscard() }, t),
      textButton({ id: "recipe-save", text: busy ? "Saving…" : "Save", about: "Gives it to all agents", kind: "primary", off: !dirty, busy, press: (cx) => recipe.save(cx, saved) }, t),
    ));
}
