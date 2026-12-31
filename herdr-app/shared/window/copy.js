// Copies a text, and says so in the same words in each view.
import { notify } from "herdr";

/** @import { AsyncContext, Context } from "gpui-kit" */

/** @param {Context | AsyncContext} cx @param {string} what the noun for the notice, such as "session ID" @param {string} text @param {{ secret?: boolean }} [how] `secret`: the notice does not repeat it */
export function copyText(cx, what, text, { secret = false } = {}) {
  cx.write_to_clipboard(text);
  notify({ title: `${what[0].toUpperCase()}${what.slice(1)} copied`, level: "success", timeout: 2500, ...(!secret && { body: text }) });
}
