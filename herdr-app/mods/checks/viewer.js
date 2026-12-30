// The dialog of Checks: the picture of a claim, or the output of a step with more
// lines than the panel has room for.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props } from "herdr";
import { LARGE, Output } from "./activity.js";
import { claimsOf, drawing } from "./claims.js";
import { Lines } from "../../shared/lines.js";
import { saidOf } from "./sets.js";
import { factsOf, inputOf, stepsOf, wordsOf } from "./steps.js";
import { Sliced, iconButton, monospace, note } from "./ui.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Shown } from "../../shared/session.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Saved } from "./sets.js" */
/** @import { SessionSteps } from "./steps.js" */
/** @import { Frame, Large } from "./ui.js" */
/** @typedef {{ shown: Shown, saved: { sets: Saved[] | null, failed: boolean }, record: StepRecord | null }} Data */

const LINE = 20;

export class Viewer {
  /** @param {Large} large */
  constructor(large) {
    this.large = large;
    this.lines = new Lines();
    this.output = new Output(LARGE.output);
    this.steps = /** @type {Sliced<SessionSteps>} */ (new Sliced());
    /** @type {{ key: unknown[], lines: Line[] }} */
    this.built = { key: [], lines: [] };
  }

  release() {
    this.lines.release();
  }

  /** The keys scroll the output. @param {string} key @param {Context} cx */
  key(key, cx) {
    if (key === "escape") closeOverlay(props().overlay);
    else if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    else {
      const { scroll } = this.lines, top = scroll.offset().y, last = this.built.lines.length - 1;
      const to = { up: Math.ceil(top / LINE) - 1, down: Math.floor((top + scroll.viewport_size().height) / LINE), home: 0, end: last }[key];
      if (to === undefined) return false;
      if (last >= 0) this.lines.target = Math.max(0, Math.min(last, to));
      cx.notify();
    }
    return true;
  }

  /** @param {string} title @param {string} about @param {Record<string, Color>} t */
  header(title, about, t) {
    return h_flex().flex_none().h(52).pl(18).pr(12).gap(12).items_center()
      .child(div().id("viewer-title").flex_none().max_w("60%").truncate().tooltip(title).text_size(14).font_medium().child(title))
      .child(div().id("viewer-about").role("status").flex_1().min_w(0).truncate().tooltip(about).text_color(t.muted).child(about))
      .child(iconButton("viewer-close", "x", "Close (Esc)", 28, t).on_click(() => closeOverlay(props().overlay)));
  }

  /** @param {string} text @param {Record<string, Color>} t */
  nothing(text, t) {
    return v_flex().size_full().child(this.header("Checks", "", t)).child(note(text, t).id("viewer-note").role("status").px(18));
  }

  /** @param {Data} data @param {Record<string, Color>} t */
  picture({ shown, saved }, t) {
    const { claims, others } = claimsOf(saidOf(saved, shown), Date.now()), claim = [...claims, ...others].find(({ key }) => key === this.large.at);
    if (!claim?.picture) return this.nothing(saved.sets && shown.work ? "A newer save replaced this picture." : "Reading…", t);
    return v_flex().size_full().min_h(0).child(this.header(claim.text, claim.status, t))
      .child(h_flex().id("viewer-picture").role("image").accessibility_label(`Picture of “${claim.text}”. ${claim.status}`).flex_1().min_h(0).px(18).pb(18).items_center().justify_center().child(drawing(claim, "image")));
  }

  /** @param {Data} data @param {Record<string, Color>} t @param {Frame} time @param {Context} cx */
  step({ shown, record }, t, time, cx) {
    if (record && record.key !== this.large.of) return this.nothing("The terminal has another session now.", t);
    const map = record && this.steps.run([shown.version, record], () => stepsOf(shown, record), time), item = map?.places.get(this.large.at)?.item;
    if (!item) return this.nothing(map ? "The record of this session no longer has that step." : "Reading the session…", t);
    this.output.follow(item, record.key, shown.target, cx, (cx) => {
      this.lines.target = item.kind === "command" ? "end" : 0;
      cx.notify();
    });
    const { output } = this, hidden = output.note(item), key = [output.shown, item];
    if (key.some((part, i) => part !== this.built.key[i])) {
      this.built = { key, lines: [...inputOf(item, LARGE.input), ...output.shown?.lines ?? []].map((line) => ({ height: LINE, draw: () => div().h(LINE).px(16).truncate().child(line) })) };
    }
    if (this.lines.target === "end") this.lines.target = this.built.lines.length - 1;
    return v_flex().size_full().min_h(0).child(this.header(wordsOf(item, map).text, factsOf(item, map, Date.now()).join(" "), t))
      .when(Boolean(hidden), (el) => el.child(note(hidden, t).id("viewer-note").role("status").px(18).pb(8)))
      .child(v_flex().flex_1().min_h(0).mx(18).mb(18).py(8).rounded(8).bg(t.canvas).font_family(monospace()).child(this.lines.draw("viewer-output", this.built.lines, false, cx)));
  }

  /** @param {Data} data @param {Record<string, Color>} t @param {Frame} time @param {Context} cx @returns {Element} */
  draw(data, t, time, cx) {
    return this.large.show === "picture" ? this.picture(data, t) : this.step(data, t, time, cx);
  }
}
