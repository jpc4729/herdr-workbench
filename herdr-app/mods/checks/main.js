// The Checks panel: what the agent of the shown session checked, what nobody checked, and how good the result is.
// The agent writes the report, and the session record proves it. report.js reads it. The panel only shows it, in
// the look of the terminal: nothing here guesses, and nothing sends a prompt.
import { View, div, image } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, notify, run, settings, theme } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { Lines } from "../../shared/lines.js";
import { errorMessage } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { changedAfter, clock } from "../../shared/record.js";
import { request } from "../../shared/search.js";
import { SessionData } from "../../shared/session.js";
import { SavedReports, changedText, counted, currentOf, placeText, summaryOf } from "./report.js";
import { linesOf } from "./text.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Shown } from "../../shared/session.js" */
/** @import { Check, Command, Current, Missing, Picture, Review } from "./report.js" */
/** @typedef {Record<string, Color>} Theme */
/** The end of what a command printed. `gone`: the record has none, as for a background command. @typedef {{ state: "reading" | "failed" | "gone" | "none" | "done", lines: string[], hidden: number, cut: boolean }} Output */

const PAD = 14, MARK = 14, GAP = 8; // px from the edge, of the mark, and between it and the text
const OUTPUT = { passed: 8, failed: 16 }, REPORT = 24, INPUT = 6; // lines of an output, of a review and of a command
const TALLEST = 480; // px of a picture in the list

/** @param {string} title @param {unknown} error */
const failed = (title, error) => notify({ title, body: errorMessage(error), level: "error" });

/** The yellow of a dark theme is as bright as a warning. @param {Theme} t @returns {Color} */
const amber = (t) => settings().dark ? "#E0B264" : t.ansi3;

/** The size of the text of the terminal. */
const textSize = () => Number(settings().font_size) || 13;
/** Between two lines of text. A button does not take it from what is around it. @returns {`${number}px`} */
const lineHeight = () => `${Math.round(textSize() * 1.5)}px`;

/** Each part as a sentence. @param {(string | null)[]} parts */
const spoken = (...parts) => parts.filter(Boolean).map((part) => part.replace(/[.:]?$/, ".")).join(" ");

/** @param {string} image a name that report.js checked @param {string} id */
const fileOf = (image, id) => `data/checks/${id}/${image}`;

/** What proves a check, in a word. A command in another checkout proves less of this one. @param {Check} check */
const proofOf = ({ picture, command, review }) => picture ? "picture" : command ? command.here ? "command" : "elsewhere" : review ? "review" : "note";

export default class ChecksPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.session = new SessionData("checks");
    this.session.follow(cx);
    this.saved = new SavedReports(() => panelShown("checks"));
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.opening = new Opening("checks");
    /** In px, of the panel. @type {number} */
    this.width = 0;
    /** The checks that the user opened or closed, by the session and their text, so that a newer report keeps them. @type {Map<string, boolean>} */
    this.folds = new Map();
    /** By the session and the step. @type {Map<string, Output>} */
    this.outputs = new Map();
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  close() {
    this.handle.release();
    this.lines.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify(); // draw the chosen row
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key }, cx) {
    if (key === "escape") {
      const beside = shownTerminal();
      if (beside) run("pane.focus", { pane: beside.pane.pane });
    } else if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    // A button that has the keyboard itself, as after a click, presses itself.
    else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    cx.stop_propagation();
  }

  /** @param {{ width: number }} size in px of the window @param {Context} cx */
  measure(size, cx) {
    const width = Math.floor(size.width / (Number(settings().zoom) || 1));
    if (width === this.width) return;
    this.width = width;
    cx.notify();
  }

  // ---- The proof of a check --------------------------------------------------

  /** What the command printed. The report has no copy, so this reads it from the session record when the check opens. @param {Command} command @param {Shown} shown @param {Context} cx */
  outputOf({ step, exit }, { target, work }, cx) {
    if (work?.status !== "ok") return null;
    const { tool, profile, id } = work.session, key = JSON.stringify([tool, profile, id, step]), known = this.outputs.get(key);
    if (known) return known;
    /** @type {Output} */
    const output = { state: "reading", lines: [], hidden: 0, cut: false };
    this.outputs.set(key, output);
    cx.spawn(async (cx) => {
      try {
        const reply = await request(target.machine, { op: "work", live: target.live, output: step });
        // The terminal can show another session by now.
        if (reply.status !== "ok" || reply.session.tool !== tool || reply.session.profile !== profile || reply.session.id !== id) throw Error("no output");
        const text = reply.output?.text;
        if (text?.trim()) Object.assign(output, linesOf(text, exit ? OUTPUT.failed : OUTPUT.passed, true), { state: "done", cut: Boolean(reply.output.cut) });
        else output.state = text === undefined ? "gone" : "none";
      } catch { output.state = "failed"; }
      cx.notify();
    });
    return output;
  }

  /** @param {Command} command @param {string | null} checkout of the report @param {Shown} shown @param {Theme} t @param {Context} cx @returns {Element[]} */
  command(command, checkout, shown, t, cx) {
    const { exit } = command, input = linesOf(command.text, INPUT), output = this.outputOf(command, shown, cx);
    const muted = (/** @type {string} */ text) => div().text_color(t.muted).child(text);
    const more = output?.hidden ? `${counted(output.hidden, "line")}${output.cut ? " or more" : ""} before this` : output?.cut ? "Some lines before this" : "";
    const about = { reading: "Reading the output…", failed: "The session record cannot give the output now.", gone: "The session record does not have its output.", none: "It printed nothing.", done: "" }[output?.state ?? "failed"];
    return [
      ...input.lines.map((line, i) => div().child(`${i ? "  " : "$ "}${line}`)), ...input.hidden ? [muted(`  … ${counted(input.hidden, "line")} more`)] : [],
      ...[about, more && `… ${more}`].filter(Boolean).map(muted), ...(output?.lines ?? []).map((line) => muted(line || " ")),
      div().text_color(exit ? t.ansi9 : t.muted).child(`exit code ${exit} at ${clock(command.end ?? command.at, Date.now())}${placeText(command, checkout, home())}`),
    ];
  }

  /** @param {Review} review @param {Theme} t @returns {Element[]} */
  review({ at, ready, reason, report }, t) {
    const { lines, hidden } = linesOf(report, REPORT);
    return [
      div().text_color(ready ? t.foreground : t.ansi9).child(`${ready ? "Ready" : "Not ready"} at ${clock(at, Date.now())}: ${reason}`),
      ...report.trim() ? lines.map((line) => div().text_color(t.muted).child(line || " ")) : [],
      ...hidden ? [div().text_color(t.muted).child(`… ${counted(hidden, "line")} more in the session`)] : [],
    ];
  }

  /** @param {Picture} picture @param {string} report its ID */
  openPicture({ image }, report) {
    exec("/usr/bin/open", [`${appHome()}/${fileOf(image, report)}`]).then(({ code, stderr }) => {
      if (code !== 0) throw Error(stderr.trim() || "macOS did not open it.");
    }).catch((e) => failed("Cannot open the picture", e));
  }

  /** Never enlarged, and never higher than the list needs. @param {Picture} picture @param {Check} check @param {string} report @param {boolean} chosen @param {Theme} t @returns {Element} */
  picture(picture, { id, text }, report, chosen, t) {
    if (!picture.image) return div().text_color(t.muted).child("The picture is gone. Ask in the session: “update the checks”.");
    const room = Math.max(120, (this.width || 360) - 2 * PAD - MARK - GAP - 2), scale = Math.min(1, room / picture.width, TALLEST / picture.height);
    return Button.new(`picture-${id}`).flex_none().p(0).border_1().border_color(chosen ? t.accent : t.border).cursor_pointer().focus((s) => s.border_color(t.accent))
      .tooltip("Open the picture").accessibility_label(`Picture of “${text}”. Open it`).on_click(() => this.openPicture(picture, report))
      .child(image(fileOf(picture.image, report)).w(picture.width * scale).h(picture.height * scale));
  }

  // ---- The rows --------------------------------------------------------------

  /** The name of a group is part of its first line, so that the keys show it too. @param {string} name @param {boolean} first of the list @param {Element} row @param {Theme} t */
  under(name, first, row, t) {
    return v_flex().flex_none().child(div().role("heading").px(PAD).pt(first ? 4 : 14).pb(4).font_bold().text_color(t.foreground).child(name)).child(row);
  }

  /** @param {Check} check @param {Current} current @param {Shown} shown @param {Theme} t @param {Context} cx @returns {Line} */
  check(check, { id: report, report: { checkout } }, shown, t, cx) {
    const { id, text, note, picture, command, review } = check, key = JSON.stringify([shown.work?.status === "ok" && shown.work.session.id, text]);
    const open = this.folds.get(key) ?? check.failed, proof = proofOf(check), pictureStop = `${id}-picture`;
    /** @param {Context} cx */
    const press = (cx) => {
      this.folds.set(key, !open);
      for (const [step, output] of this.outputs) if (output.state === "failed") this.outputs.delete(step); // to open it again reads it again
      cx.notify();
    };
    return {
      stops: [{ id, press }, ...open && picture?.image ? [{ id: pictureStop, press: () => this.openPicture(picture, report) }] : []],
      draw: (chosen) => v_flex().flex_none().role("list_item")
        .child(Button.new(id).flex().w_full().items_start().gap(GAP).px(PAD).py(4).line_height(lineHeight()).cursor_pointer().when(open, (el) => el.bg(t.raised))
          .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).when(chosen === id, (el) => el.bg(t.selected))
          .accessibility_label(spoken(`${check.failed ? "Failed" : "Passed"}: ${text}`, `Proof: ${proof}`, open ? "Open" : "Closed")).on_click((_e, cx) => press(cx))
          // A check with no proof but the word of the agent, or from another checkout, is not green.
          .child(div().flex_none().w(MARK).text_color(check.failed ? t.ansi9 : proof === "note" || proof === "elsewhere" ? t.muted : t.ansi2).child(check.failed ? "✗" : "✓"))
          .child(div().flex_1().min_w(0).text_color(t.foreground).child(text))
          .child(div().flex_none().text_color(t.muted).child(proof)))
        .when(open, (el) => el.child(v_flex().id(`proof-${id}`).role("group").pl(PAD + MARK + GAP).pr(PAD).pt(6).pb(10).items_start()
          .when(Boolean(note), (el) => el.child(div().text_color(t.foreground).when(proof !== "note", (el) => el.pb(6)).child(note)))
          .when(Boolean(picture), (el) => el.child(this.picture(picture, check, report, chosen === pictureStop, t)))
          .children(command ? this.command(command, checkout, shown, t, cx) : review ? this.review(review, t) : []))),
    };
  }

  /** @param {Missing} missing @param {Theme} t @returns {Line} */
  missing({ id, text, why, blocks }, t) {
    return {
      stops: [{ id }],
      draw: (chosen) => h_flex().id(id).role("list_item").flex_none().items_start().gap(GAP).px(PAD).py(4).when(chosen === id, (el) => el.bg(t.selected))
        .accessibility_label(spoken(`Missing: ${text}`, why, blocks ? "Needed before the release" : ""))
        .child(div().flex_none().w(MARK).text_color(blocks ? amber(t) : t.muted).child("–"))
        .child(v_flex().flex_1().min_w(0).child(div().child(text)).child(div().text_color(t.muted).child(why)))
        .when(blocks, (el) => el.child(div().flex_none().text_color(amber(t)).child("blocker"))),
    };
  }

  /** What failed and what is missing come first, because they decide. @param {Current} current @param {Shown} shown @param {Theme} t @param {Context} cx @returns {Line[]} */
  list(current, shown, t, cx) {
    const { groups, missing } = current.report, line = (/** @type {Check} */ check) => this.check(check, current, shown, t, cx);
    const parts = [
      { name: "Failed", lines: groups.flatMap(({ checks }) => checks.filter(({ failed }) => failed)).map(line) },
      { name: "Missing", lines: [...missing].sort((a, b) => Number(b.blocks) - Number(a.blocks)).map((one) => this.missing(one, t)) },
      ...groups.map(({ name, checks }) => ({ name, lines: checks.filter(({ failed }) => !failed).map(line) })),
    ].filter(({ lines }) => lines.length);
    return parts.flatMap(({ name, lines: [first, ...others] }, i) => [{ ...first, draw: (/** @type {string} */ chosen) => this.under(name, !i, first.draw(chosen), t) }, ...others]);
  }

  /** The answer of the panel, which stays above the list. @param {Current} current @param {Shown} shown @param {Theme} t */
  header({ at, report }, { work, tree }, t) {
    const { rate, verdict, groups } = report, bad = rate <= 4 || groups.some(({ checks }) => checks.some(({ failed }) => failed));
    const later = work?.status === "ok" ? changedText(changedAfter(work, tree, at)) : "", summary = summaryOf(report);
    return v_flex().id("checks-result").role("status").flex_none().px(PAD).pt(12).pb(8).gap(2).accessibility_label(spoken(`Rate ${rate} of 10`, verdict, summary, later))
      .child(h_flex().items_start().gap(GAP).font_bold()
        .child(div().flex_none().text_color(bad ? t.ansi9 : rate <= 7 ? amber(t) : t.ansi2).child(`${rate}/10`))
        .child(div().flex_1().min_w(0).child(verdict)))
      .child(div().text_color(t.muted).child(summary))
      .when(Boolean(later), (el) => el.child(div().id("checks-later").text_color(amber(t)).child(later)));
  }

  /** @param {string[]} why @param {boolean} again @param {Theme} t */
  nothing(why, again, t) {
    return v_flex().id("checks-note").role("status").flex_none().p(PAD).gap(10).items_start()
      .children(why.map((text, i) => div().text_color(i ? t.muted : t.foreground).child(text)))
      .when(again, (el) => el.child(Button.new("checks-retry").cursor_pointer().text_color(t.accent).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
        .accessibility_label("Read the session again").on_click((_e, cx) => {
          this.handle.focus(); // the button can go away, and GPUI would drop the keyboard
          this.session.retry(cx);
        }).child("Try again")));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), font = String(settings().font_family ?? "JetBrains Mono");
    const shown = this.session.now(cx), { current, why, again } = currentOf(this.saved.now(cx), shown);
    this.opening.now(cx, (cx) => this.focus(cx));
    const root = v_flex().id("checks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).font_family(font).text_size(textSize()).line_height(lineHeight())
      .accessibility_label("Checks").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx)).on_size_change((size, cx) => this.measure(size, cx));
    if (!current) {
      // Enter presses the button, and never a line of the last report.
      this.lines.place(again ? [{ stops: [{ id: "checks-retry", press: (cx) => this.session.retry(cx) }], draw: () => div() }] : []);
      return root.child(this.nothing(why, Boolean(again), t));
    }
    return root.child(this.header(current, shown, t)).child(this.lines.draw("checks-list", this.list(current, shown, t, cx), !checking() && this.handle.is_focused(), cx));
  }
}
