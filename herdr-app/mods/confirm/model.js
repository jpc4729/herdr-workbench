// The data of the workbench-confirm dialog, with no UI and no herdr import, so that
// node can test it.

/** @import { Question } from "../../shared/window/ask.js" */

// What the dialog shows for its props: `title` asks the question, `detail`
// says in one or two sentences what runs, `lines` holds one line each (an agent that
// works there), `verb` names the primary button and `destructive` marks an
// action that throws work away.
/** @param {Partial<Question> | null} p */
export function confirmView(p) {
  return {
    title: p?.title || "Are you sure?",
    detail: p?.detail ?? "",
    lines: (p?.lines ?? []).map((line) => typeof line === "string" ? { text: line, as: null } : line),
    verb: p?.verb || "Confirm",
    destructive: p?.destructive === true,
  };
}

// What the key event `e` does: "yes" runs the primary button's command, "no"
// cancels, "held" is an Enter that repeats while held down, which the dialog
// swallows so that holding Enter on a menu item cannot confirm at once, and
// null leaves the key to others.
/** @param {{key: string, is_held?: boolean}} e */
export function confirmKey(e) {
  if (e.key === "enter") return e.is_held ? "held" : "yes";
  return e.key === "escape" ? "no" : null;
}
