// The view of a prompt review: the exact request to check, before anything is sent.
import { div } from "gpui-kit";
import { Editor, h_flex, v_flex } from "gpui-base";

/** @import { Review, Preview } from "./review.js" */
/** @import { Context } from "gpui-kit" */

/** @param {string} value */
function line(value) {
  return div().min_w(0).truncate().tooltip(value).child(value);
}

/** @param {Review} review @param {string} value @param {string} label */
function reader(review, value, label) {
  const { ui, text } = review;
  if (text.value() !== value) text.set_value(value);
  const body = div().relative().min_h(68).min_w(0).flex_1().rounded(7).p(8).bg(ui.t.raised)
    .child(Editor.new(text).size_full().accessibility_label(label));
  return ui.bind("review-text", body, () => text.focus(), { input: text, tooltip: label });
}

/** @param {Preview} p */
function route(p) {
  return [p.recipient, p.provider, p.model, p.account, p.organization, p.billing].join(" · ");
}

/** @param {Preview} p */
function disclosure(p) {
  return [
    "Recipient  " + p.recipient, "Provider  " + p.provider, "Model  " + p.model, "Account  " + p.account,
    "Organization  " + p.organization, "Billing  " + p.billing,
    p.usage, "", p.bodyBytes + " message bytes", p.instructionBytes + " instruction bytes",
    p.framingBytes + " framing bytes", p.inputBytes + " bytes in total", p.outputLimit + " output bytes allowed",
    "", p.gaps, p.reason,
  ].join("\n");
}

/** @param {Review} review */
function preview(review) {
  const { preview: p, ui, destination, cursors } = review;
  const panel = v_flex().flex_1().min_h(0).min_w(0).gap(8);
  const expires = new Date(p.expires).toLocaleTimeString();
  const coverage = p.included + " messages included · " + p.omitted + " omitted";
  panel.child(h_flex().gap(8).items_center().flex_none()
    .child(line(coverage).flex_1().font_medium())
    .child(ui.button("destination", destination ? "Exact request" : "Destination", () => { review.destination = !destination; })))
    .child(line("Sending unavailable").tooltip(route(p)).flex_none())
    .child(line("Expires at " + expires + " · " + p.inputBytes + " bytes").text_color(ui.t.muted).flex_none());
  if (p.gaps) panel.child(h_flex().flex_none().gap(6).items_center()
    .child(line(p.gaps).flex_1().text_color(ui.t.muted))
    .when(Number.isSafeInteger(p.omittedAt), (el) => el.child(ui.button("omission", "Open omission",
      (cx) => review.showSource(cx, p.omittedAt)))));
  panel.child(reader(review, destination ? disclosure(p) : p.input, destination ? "Destination and usage" : "Exact request"));
  if (!destination && (cursors.length > 1 || p.next)) panel.child(h_flex().items_center().gap(8).flex_none()
    .child(ui.button("previous-preview", "Previous", (cx) => review.move(cx, -1), { disabled: cursors.length === 1 }))
    .child(div().child("Page " + cursors.length))
    .child(ui.button("next-preview", "Next", (cx) => review.move(cx, 1), { disabled: !p.next })));
  return panel.child(div().flex_none().gap(4).whitespace_normal().text_size(12)
    .child("Messages may contain secrets. Sending shares this request with the provider and may use your quota."))
    .child(div().role("status").flex_none().whitespace_normal().text_color(ui.t.blocked).child(p.reason));
}

/** @param {Review} review */
export function reviewPanel(review) {
  const { ui, stage } = review;
  const title = stage === "preview" ? "Check the request" : stage === "failed" ? "No feedback received" : "Preparing preview…";
  const panel = v_flex().flex_1().min_w(0).min_h(0).px(16).py(12).gap(10)
    .child(line(title).role("status").text_size(15).font_medium().flex_none());
  const checking = !!review.detail.check;
  if (checking) panel.child(div().role("status").flex_1().child("Checking saved history…"));
  else if (stage === "preview") panel.child(preview(review));
  else if (stage === "failed") panel.child(div().role("status").whitespace_normal().flex_1().child(review.notice));
  else panel.child(reader(review, "Checking the selected history on this Mac…", title));
  const actions = h_flex().items_center().gap(8).flex_none().flex_wrap()
    .child(ui.button("cancel-review", stage === "failed" ? "‹ Back" : "Cancel", () => review.back()));
  if (!checking && stage === "preview") actions.child(ui.button("send-review", "Send", () => {},
    { disabled: true, tooltip: "Send this exact request once" }));
  if (!checking && stage === "failed") actions.child(ui.button("retry-review", "Preview again", (cx) => review.open(cx)));
  return panel.child(actions);
}
