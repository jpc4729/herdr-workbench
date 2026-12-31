// Draws the open prompt or session of detail.js: its title, the message and the ways through it.
import { div } from "gpui-kit";
import { Editor, h_flex, v_flex } from "gpui-base";
import { accountName, toolName } from "../../../../shared/tools.js";
import { SMALL } from "../../../../shared/ui/look.js";
import { tryAgain } from "../../../../shared/ui/layout/state.js";
import { readerState } from "../../view/ui.js";
import { total } from "../../../../shared/words.js";
import { hostName } from "../filters.js";

/** @import { Context } from "gpui-kit" */
/** @import { EditorState } from "gpui-base" */
/** @import { UI } from "../../view/ui.js" */
/** @import { Detail } from "../detail.js" */
/** @import { Cursor, Page } from "../read.js" */

const KB = 1024;

/** @param {UI} ui @param {string} text */
const quiet = (ui, text) => div().role("status").flex_none().whitespace_normal().text_color(ui.t.muted).child(text);
/** @param {UI} ui @param {string} text */
const problem = (ui, text) => div().role("status").flex_none().whitespace_normal().text_color(ui.t.blocked).child(text);

/** The account has a name only if it is not the first one of its tool. @param {string} tool @param {string} profile */
const source = (tool, profile) => !profile || profile === tool || profile === `${tool}-default` ? toolName(tool) : accountName(tool, profile);

/** The name of the session and where it is from. The IDs show on request. @param {Detail} detail @param {UI} ui */
function title(detail, ui) {
  const { row, page } = detail, name = row.name || row.id, from = [hostName(row.machine), source(row.tool, row.profile), row.cwd].filter(Boolean).join(" · ");
  return v_flex().flex_none().gap(4)
    .child(h_flex().flex_none().items_center().gap(8)
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().tooltip(name).child(name))
      .child(ui.button("detail-labels", detail.labels ? "Hide IDs" : "Show IDs", (cx) => {
        if (detail.page !== page || detail.pending) return;
        detail.resetCopy();
        if (detail.labels) detail.back(cx, ui);
        else detail.labels = readerState([name, hostName(row.machine), row.tool, row.profile, row.cwd, row.id].filter(Boolean).join("\n"));
      })))
    .child(div().truncate().text_size(SMALL).text_color(ui.t.muted).tooltip(from).child(from));
}

/** What the saved history does not say about this message. @param {Detail} detail */
function limits({ row, page: { message, messageCount: count, promptCount: prompts, ordered } }) {
  return [
    !count && "Only the title was saved, and no messages",
    !ordered && "The order of the messages is not certain",
    count && prompts === count && "The replies were not saved",
    count && !prompts && "No prompt of yours was saved",
    message?.role === "user" && (message.origin === null ? "It is not known where this prompt comes from" : message.origin && message.origin !== row.sourceKey && "Inherited from another session"),
  ].filter(Boolean).join(" · ");
}

/** The steps through the messages of a session. @param {Detail} detail @param {UI} ui @param {number} width */
function steps(detail, ui, width) {
  const { page } = detail, { at } = page.message, count = page.messageCount;
  /** @param {number} index */
  const go = (index) => /** @param {Context} cx */ (cx) => {
    if (detail.page === page && !detail.prompt && index >= 0 && index < count) detail.load(cx, { at: index });
  };
  const label = `Go to message 1–${count}`;
  return (width < 540 ? v_flex() : h_flex().items_center().justify_between()).flex_none().gap(8)
    .child(h_flex().gap(8).items_center().flex_none().flex_wrap()
      .child(ui.button("previous", "Previous", go(at - 1), { disabled: !at }))
      .child(`Message ${at + 1} of ${count}`)
      .child(ui.button("next", "Next", go(at + 1), { disabled: at + 1 >= count })))
    .child(h_flex().items_center().gap(8).flex_none().flex_wrap().child(label)
      .child(div().w(66).child(ui.input("jump", detail.jump, label, (cx) => detail.submit(cx))))
      .child(ui.button("go", "Go", (cx) => detail.submit(cx), { tooltip: label })));
}

/** The steps through the parts of a long message. @param {Detail} detail @param {UI} ui */
function parts(detail, ui) {
  const { page } = detail, { at, start, end, total: all } = page.message;
  /** @param {Cursor} cursor */
  const part = (cursor) => /** @param {Context} cx */ (cx) => {
    if (detail.page === page) detail.load(cx, { at, cursor });
  };
  return h_flex().items_center().flex_wrap().gap(8).flex_none().child(`Part of a long message: ${Math.floor(start / KB)}–${Math.ceil(end / KB)} KB of ${Math.ceil(all / KB)} KB`)
    .child(h_flex().items_center().gap(8)
      .child(ui.button("earlier", "Earlier", part(page.prev), { disabled: !start }))
      .child(ui.button("later", "Later", part(page.next), { disabled: end >= all })));
}

/** What the message is, and what can be done with it. @param {Detail} detail @param {UI} ui */
function actions(detail, ui) {
  const { page, copying } = detail, { at, role } = page.message;
  const bar = h_flex().flex_none().items_center().flex_wrap().gap(8);
  if (detail.prompt) bar.child(ui.button("context", "View session", () => {
    if (detail.page !== page || !detail.prompt || detail.pending) return;
    detail.showSession();
    ui.focus("jump");
    detail.jump.focus();
  }, { primary: true, tooltip: "Show this prompt in the full session" }));
  if (role === "user") bar.child(ui.button("copy-prompt", copying ? "Cancel copy" : "Copy prompt", (cx) => {
    if (detail.copying === copying) detail.copyPrompt(cx, page);
  }, { disabled: detail.pending }));
  return bar.child(div().text_color(ui.t.muted).child(detail.prompt ? `Message ${at + 1} of ${page.messageCount}` : `${speaker(page)} · ${total(page.promptCount, "prompt")} in this session`));
}

/** @param {Page} page */
const speaker = ({ message }) => message.role === "user" ? "You" : "Assistant";

/** A text that can be selected but not changed. @param {UI} ui @param {EditorState} state @param {string} label */
const reader = (ui, state, label) => ui.bind("reader", div().relative().flex_1().min_w(0).min_h(0).rounded(4).p(6)
  .child(Editor.new(state).size_full().accessibility_label(label)), () => state.focus(), { input: state });

/** `note` says why the result of a search is not in the list. @param {Detail} detail @param {UI} ui @param {number} width @param {string} [note] */
export function drawDetail(detail, ui, width, note = "") {
  const root = v_flex().size_full().min_h(0).min_w(0).gap(8), { page, failed } = detail;
  if (!detail.row) return root;
  if (detail.check) return root.child(ui.note({ title: "Checking the saved message…", kind: "loading" }));
  if (failed && !detail.pending) return root.child(ui.note({
    title: "Cannot read this message", text: detail.copyStatus || "The history changed, or it could not be checked.", kind: "failed",
    action: tryAgain("Read the message again", (cx) => { if (failed === detail.failed) detail.load(cx, failed); }, { id: "detail-retry" }),
  }));
  if (!page || failed) return root.child(ui.note({ title: "Loading message…", kind: "loading" }));
  root.child(title(detail, ui));
  const missing = [note, limits(detail)].filter(Boolean).join(" · "), { message, messageCount: count } = page;
  if (page.stale) root.child(problem(ui, "This session may be out of date"));
  if (missing) root.child(quiet(ui, missing));
  if (detail.labels) return root.child(reader(ui, detail.labels, "The IDs of the session"));
  if (!message) return root;
  if (!detail.prompt) root.child(steps(detail, ui, width));
  root.child(actions(detail, ui));
  if (detail.copyStatus) root.child(quiet(ui, detail.copyStatus));
  if (detail.invalid) root.child(problem(ui, `Enter a message number from 1 to ${count}`));
  if (message.start || message.end < message.total) root.child(parts(detail, ui));
  if (detail.pending) root.child(ui.note({ title: "Loading message…", kind: "loading" }));
  return root.child(reader(ui, page.editor, `${speaker(page)} · Message ${message.at + 1} of ${count}`));
}
