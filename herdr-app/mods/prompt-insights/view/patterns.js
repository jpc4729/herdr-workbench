// The page of one repeated pattern in Insights: its counts, examples and suggested rule.
import { div } from "gpui-kit";
import { Editor, h_flex, ScrollHandle, v_flex } from "gpui-base";
import { machines } from "herdr";
import { chromeIcon, icon } from "../../../shared/ui/icon.js";
import { SMALL, faint } from "../../../shared/ui/look.js";
import { tryAgain } from "../../../shared/ui/layout/state.js";
import { readerState } from "./ui.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Feedback, Insights, Pattern, Row } from "../data/metrics.js" */
/** @import { UI } from "./ui.js" */

const CHECK = chromeIcon("check");
/** @param {Pattern} p */
const counts = (p) => p.occurrences + " occurrences · " + p.sessions + " sessions";
/** @param {Pattern} p */
const origins = (p) => p.independent + " independent " + (p.independent === 1 ? "session" : "sessions") + " · " + (p.machine || "This Mac");

export class Patterns {
  scroll = ScrollHandle.new();
  rule = readerState();
  copyStatus = "";
  alternate = false;

  /** @param {Context} cx @param {Insights} m @param {Pattern} p */
  open(cx, m, p) {
    this.alternate = false;
    this.clearRule();
    this.scroll.scroll_to_item(0);
    m.choosePattern(cx, p);
  }

  clearRule() {
    this.copyStatus = "";
    if (this.rule.value()) this.rule.set_value("");
  }

  close() {
    this.rule.blur();
    this.rule.release();
    this.scroll.release();
  }

  /** @param {UI} ui @param {Pattern} p @param {boolean} selected @param {(cx: Context) => void} open @param {() => void} reveal */
  item(ui, p, selected, open, reveal) {
    const { t } = ui, useful = p.feedback === "useful", status = p.feedback === "dismissed" ? "Dismissed" : useful ? "Useful" : "";
    /** @param {string} text */
    const line = (text) => div().truncate().text_size(SMALL).text_color(faint(selected, t)).child(text);
    const row = v_flex().flex_none().rounded(4).gap(3).px(8).py(7).aria_selected(selected)
      .when(selected, (el) => el.bg(t.selected))
      .child(h_flex().min_w(0).items_center().gap(6)
        .when(selected, (el) => el.child(icon(CHECK).text_color(t.accent)))
        .child(div().flex_1().min_w(0).truncate().child(p.name))
        .when(!!status, (el) => el.child(h_flex().flex_none().items_center().gap(4).text_size(SMALL)
          .when(useful, (part) => part.child(icon(CHECK))).child(status))))
      .child(line(counts(p)))
      .child(line(origins(p)));
    return ui.bind("pattern-" + p.key, row, open, {
      group: "results", role: "list_box_option", reveal,
      tooltip: [p.name, counts(p), origins(p), status].filter(Boolean).join("\n"),
    });
  }

  /** @param {UI} ui @param {Insights} m */
  toggle(ui, m) {
    this.alternate = !this.alternate;
    this.copyStatus = "";
    ui.focus((m.view === "recommendations") !== this.alternate ? "show-pattern" : "show-recommendation");
  }

  /** @param {UI} ui @param {Insights} m @param {Pattern} p */
  recommendation(ui, m, p) {
    const dismissed = p.feedback === "dismissed", useful = p.feedback === "useful";
    const current = () => m.pattern === p && !m.selected && !m.unavailable && !m.loading && !m.evidenceLoading
      && !m.patternError && m.examples.length && machines().some((h) => (h.name ?? "") === p.machine && h.layout === "ready");
    /** @param {Feedback} value */
    const mark = (value) => /** @param {Context} cx */ (cx) => {
      if (!current()) return;
      this.copyStatus = "";
      m.feedback(cx, value);
    };
    const section = v_flex().flex_none().min_w(0).gap(6);
    if (dismissed) return section.child(h_flex().items_center().gap(10)
      .child(div().role("status").child("Recommendation dismissed"))
      .child(ui.button("restore", "Restore", mark(""))));
    if (this.rule.value() !== p.rule) this.rule.set_value(p.rule);
    return section
      .child(div().font_semibold().child("Suggested instruction"))
      .child(ui.bind("rule", div().h(58).min_w(0).rounded(4).p(8).bg(ui.t.raised)
        .child(Editor.new(this.rule).size_full().accessibility_label("Suggested instruction")),
        () => this.rule.focus(), { input: this.rule }))
      .child(h_flex().items_center().flex_wrap().gap(6)
        .child(ui.button("copy-rule", "Copy rule", (cx) => {
          if (!current()) return;
          try {
            cx.write_to_clipboard(p.rule);
            this.copyStatus = "Rule copied";
          } catch {
            this.copyStatus = "Cannot write to the clipboard";
          }
        }, { primary: true, tooltip: "Copy rule to the clipboard" }))
        .child(ui.button("useful", "Useful", mark("useful"), { disabled: useful, icon: useful ? CHECK : undefined }))
        .child(ui.button("dismiss", "Dismiss", mark("dismissed"))))
      .child(div().role("status").text_size(SMALL).text_color(ui.t.muted)
        .child(this.copyStatus || "Copying leaves project files unchanged."));
  }

  /** @param {UI} ui @param {Insights} m @param {(row: Row, i: number) => Element} example */
  render(ui, m, example) {
    const p = m.pattern, { t } = ui;
    const panel = v_flex().flex_1().min_w(0).min_h(0).gap(10);
    if (!p) return panel.child(ui.note({ title: `Select a ${m.view === "patterns" ? "pattern" : "recommendation"} to see its examples`,
      text: "A phrase counts once per prompt. A rule needs three independent sessions on one machine, with no conflicting instructions." }));
    if (m.patternError) return panel.child(ui.note({ kind: "failed", title: "Cannot show the examples", text: m.patternError,
      // A pattern that is gone has nothing to read again.
      action: m.patterns.some((row) => row.key === p.key) ? tryAgain("Read the examples again", (cx) => m.pageExamples(cx, 0), { id: "retry-examples" }) : undefined }));
    const showRule = (m.view === "recommendations") !== this.alternate;
    const ready = !m.loading && !m.evidenceLoading && !!m.examples.length;
    const title = h_flex().items_center().gap(8).flex_none()
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().tooltip(p.name).child(p.name));
    if (ready && p.rule) title.child(ui.button(showRule ? "show-pattern" : "show-recommendation",
      showRule ? "View pattern" : "View recommendation", () => this.toggle(ui, m)).flex_none());
    panel.child(v_flex().flex_none().min_w(0).gap(4).child(title)
      .child(div().truncate().text_color(t.muted).tooltip(counts(p)).child(counts(p)))
      .child(div().truncate().text_color(t.muted).tooltip(origins(p)).child(origins(p))));
    if (!ready) return panel.child(ui.note({ kind: "loading", title: "Loading examples…" }));
    if (!p.rule) panel.child(div().role("status").whitespace_normal().text_color(t.muted)
      .child(p.reason || "These examples do not establish a rule."));
    else if (showRule) panel.child(this.recommendation(ui, m, p));
    const heading = h_flex().items_center().gap(8).flex_none().flex_wrap()
      .child(div().flex_1().min_w(0).truncate().font_semibold().child("Matching prompts"));
    if (m.examplePage || m.moreExamples) {
      /** @param {number} delta */
      const page = (delta) => /** @param {Context} cx */ (cx) => {
        if (m.pattern !== p) return;
        m.pageExamples(cx, delta);
        this.scroll.scroll_to_item(0);
        ui.focus("back");
      };
      heading.child(ui.button("prev-examples", "Previous", page(-1), { disabled: !m.examplePage, tooltip: "Previous examples" }))
        .child(div().text_color(t.muted).child("Page " + (m.examplePage + 1)))
        .child(ui.button("next-examples", "Next", page(1), { disabled: !m.moreExamples, tooltip: "Next examples" }));
    }
    // The rows stand out by their padding, so that their text lines up with the title. A scroll area cuts its own margin off, so the part around it has it.
    return panel.child(heading).child(v_flex().flex_1().min_h(0).min_w(0).mx(-8).child(v_flex().id("examples").role("list_box").accessibility_label("Matching prompts")
      .flex_1().min_h(0).min_w(0).overflow_y_scrollbar().track_scroll(this.scroll).gap(2).children(m.examples.map(example))));
  }
}
