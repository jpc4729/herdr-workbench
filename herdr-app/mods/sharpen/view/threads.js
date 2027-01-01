// The lines of a thread: its row, each prompt with what came of it, the end with the field to go on, and the way back after a deletion.
import { div } from "gpui-kit";
import { Button, TextView, h_flex, v_flex } from "gpui-base";
import { iconButton, linkButton, spacer, textButton } from "../../../shared/ui/controls/button.js";
import { ICON, chevron, chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, MARK, PAD, PANEL_ROW, SMALL, TEXT, faint, focusRing, font, lineHeight, lineSize, spoken, textSize } from "../../../shared/ui/look.js";
import { tryAgain } from "../../../shared/ui/layout/state.js";
import { elapsed, stamp } from "../../../shared/time.js";
import { toolName } from "../../../shared/tools.js";
import { contentOf } from "../../../shared/sharpen/model.js";
import { label, otherChoice } from "../model/models.js";
import { copyResult, pasteResult } from "../state/result.js";
import { exactly, fieldOf, isLive, rowOf, startOf } from "../model/threads.js";
import { problemNote, sendField, shortRepo, sourceChip } from "./parts.js";

/** @import { Color, Context, Element, FocusHandle } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Line, Stop } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Choice, Entry } from "../../../shared/sharpen/model.js" */
/** @import { Thread } from "../model/threads.js" */
/** @import { Fields } from "../state/fields.js" */
/** @import { History } from "../state/history.js" */
/** @import { Models } from "../state/models.js" */
/** @import { Removal, Removed } from "../state/removal.js" */
/** @import { Runs } from "../state/runs.js" */
/** @import { Threads } from "../state/threads.js" */
/** `leaving` is for a button that goes away with its click. @typedef {{ threads: Threads, history: History, models: Models, fields: Fields, runs: Runs, removal: Removal, handle: FocusHandle, leaving: (press: (cx: Context) => void) => (cx: Context) => void, remove: (thread: Thread, cx: Context) => void }} Panel */

const BUTTON = 24, LONGEST = 28; // the px of a button, and the characters of a name on it
export const UNDO = "sharpen-undo";

/** Why no thread shows, or that the list is an old one. @param {Panel} view @param {Thread[]} list @returns {State | null} */
export function nothing(view, list) {
  const { history, removal, threads } = view, { error } = history;
  if (error) return { kind: "failed", title: "Cannot read your prompts", text: error, action: tryAgain("Read the history again", view.leaving((cx) => history.refresh(cx))) };
  if (list.length || removal.last) return null;
  return threads.known ? { title: "No prompts yet", text: "Write a rough prompt above. The result shows here." } : { kind: "loading", title: "Loading prompts…" };
}

/** @param {Panel} view @param {Thread} thread @param {Theme} t @returns {Line} */
export function threadRow({ threads }, { id, title, last }, t) {
  const stop = rowOf(id), open = threads.open.has(id), live = isLive(last), failed = last.state === "failed", place = shortRepo(last.repo), time = live ? "Sharpening…" : stamp(last.at, Date.now());
  const about = spoken(title, last.session && `Session “${last.session.name}”`, last.repo && `Repo ${last.repo.name}`, label(last));
  /** @type {Stop["press"]} */
  const press = (cx) => {
    threads.toggle(id);
    cx.notify();
  };
  return {
    height: PANEL_ROW, stops: [{ id: stop, press }],
    draw: (chosen) => {
      const mine = chosen === stop, quiet = faint(mine, t);
      return focusRing(Button.new(stop), t).flex().w_full().h(PANEL_ROW).items_center().gap(GAP).px(PAD - 1).line_height("20px").cursor_pointer().text_size(SMALL).text_color(quiet)
        .when(open, (el) => el.bg(t.raised)).hover((s) => s.bg(t.hover)).when(mine, (el) => el.bg(t.selected)).tooltip(about)
        .accessibility_label(spoken(title, failed ? "Failed" : "", place, time, open ? "Open" : "Closed")).on_click((_e, cx) => press(cx))
        .child(h_flex().flex_none().w(MARK).justify_center().child(chevron(open)))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT).text_color(t.foreground).child(title))
        .when(Boolean(place), (el) => el.child(div().flex_none().max_w("35%").truncate().child(place)))
        .child(h_flex().flex_none().gap(4).items_center().when(failed, (el) => el.child(icon(chromeIcon("x")).text_color(t.blocked))).when(live, (el) => el.child(spinner(t.accent))).child(time));
    },
  };
}

/** A text of the user or of the model, with a mark before it. @param {Element | null} mark @param {Element} content */
const marked = (mark, content) => h_flex().items_start().gap(GAP)
  .child(h_flex().flex_none().w(MARK).h(lineHeight()).items_center().justify_center().when(Boolean(mark), (el) => el.child(mark))).child(content);

/** What the mouse can select. A prompt and a result have the font of the terminal. @param {string} id @param {string} text @param {Color} color */
const selectable = (id, text, color) => div().flex_1().min_w(0).font_family(font()).text_size(textSize()).line_height(lineHeight()).text_color(color)
  .child(TextView.markdown(id, exactly(text)).raw_html(false).selectable(true).text_color(color));

/** What the user wrote, and what came of it. @param {Panel} view @param {Entry} entry @param {Thread} thread @param {{ name: string } | null} to the shown terminal @param {Theme} t @returns {Line} */
export const turn = (view, entry, { turns, last }, to, t) => ({
  draw: () => v_flex().id(`sharpen-${entry.id}`).role("group").px(PAD).pt(entry === turns[0] ? 8 : 18).gap(8).when(entry === last && isLive(entry), (el) => el.pb(14))
    .child(marked(null, selectable(`prompt-${entry.id}`, entry.prompt, t.muted)))
    .child(isLive(entry) ? running(view, entry, t) : entry.state === "failed" ? failure(view, entry, entry === last, t) : result(entry, to, t)),
});

/** The time is no part of the status, which a screen reader would say again each second. @param {Panel} view @param {Entry} entry @param {Theme} t */
function running(view, entry, t) {
  const { id, name, at } = entry, stopping = view.history.stopping.has(id);
  return marked(spinner(t.accent), h_flex().flex_1().min_w(0).h(lineSize()).gap(GAP).items_center().text_color(t.muted)
    .child(div().id(`sharpen-status-${id}`).role("status").accessibility_label(`${name} is sharpening`).min_w(0).truncate().child(name))
    .child(div().flex_none().child(elapsed(Date.now() - at)))
    .child(textButton({ id: `sharpen-stop-${id}`, text: stopping ? "Stopping…" : "Stop", about: "End this run", off: stopping, press: view.leaving((cx) => view.runs.stop(entry, cx)) }, t).h(BUTTON)));
}

/** @param {Panel} view @param {Entry} entry @param {boolean} last @param {Theme} t */
function failure(view, entry, last, t) {
  const { id, error, unsaved } = entry, { recent, groups } = view.models, other = otherChoice(entry, recent, groups), reads = contentOf(view.threads.reads(entry.thread ?? id, entry));
  /** @param {string} name @param {string} text @param {Choice} choice */
  const again = (name, text, choice) => textButton({
    id: `sharpen-${name}-${id}`, text, about: `Uses ${label(choice)}${reads ? ` and sends ${reads} to ${toolName(choice.tool)}` : ""}`, press: view.leaving((cx) => view.runs.again(entry, choice, cx)),
  }, t).h(BUTTON);
  return marked(icon(chromeIcon("x")).text_color(t.blocked), v_flex().flex_1().min_w(0).gap(8)
    .child(div().id(`sharpen-error-${id}`).role("alert").text_color(t.blocked).child(`${error}${unsaved ? " This prompt is not saved. Copy it before you close Sharpen." : ""}`))
    .when(last, (el) => el.child(h_flex().flex_wrap().gap(6).child(again("again", "Try again", entry)).when(Boolean(other), (row) => row.child(again("other", `Use ${other.name}`, other))))));
}

/** @param {Entry} entry @param {{ name: string } | null} to @param {Theme} t */
function result(entry, to, t) {
  const { id, note, session } = entry, into = session ?? to;
  return marked(icon(ICON.sharpen).text_color(t.accent), v_flex().id(`sharpen-result-${id}`).role("group").accessibility_label("Result").flex_1().min_w(0).gap(6)
    .child(selectable(`result-${id}`, entry.result, t.foreground))
    .when(Boolean(note), (el) => el.child(selectable(`note-${id}`, note, t.muted)))
    .child(h_flex().flex_wrap().gap(6)
      .when(Boolean(into), (el) => el.child(textButton({
        id: `sharpen-paste-${id}`, text: `Paste into ${startOf(into.name, LONGEST)}`, about: `Into ${into.name}, without Enter`, press: (cx) => pasteResult(entry, cx),
      }, t).h(BUTTON)))
      .child(textButton({ id: `sharpen-copy-${id}`, text: "Copy", about: "The full result", press: (cx) => copyResult(entry, cx) }, t).h(BUTTON))));
}

/** The end of an open thread: the field to go on, what it reads, and the way to delete the thread. `problem` is why its last text was not sent, or "". @param {Panel} view @param {Thread} thread @param {string} problem @param {Theme} t @returns {Line} */
export function threadEnd(view, thread, problem, t) {
  const { id, last, results } = thread, { fields, models, threads } = view, field = threads.open.get(id), stop = fieldOf(id), reads = threads.reads(id, last), content = contentOf(reads);
  const full = `${results ? "Enter" : "Try again"} sends ${content ? `${content}, ` : ""}this thread and your text to ${toolName((results ? models.choice : last).tool)}. No other thread goes with it.`;
  return {
    stops: results ? [{ id: stop, press: () => field.input.focus() }] : [],
    draw: (chosen) => v_flex().pl(PAD + MARK + GAP).pr(PAD).pt(10).pb(14).gap(6)
      .when(results > 0, (el) => el.child(sendField({ id: stop, field, label: "Change this prompt. Enter sends it, Shift Enter adds a line", about: "Send (Enter)", chosen: chosen === stop }, fields, t)))
      .child(h_flex().gap(8).items_center()
        .child(sourceChip(`reads-${id}`, reads, {
          full, left: last.session ?? null, leave: (alone, cx) => {
            threads.leaveOut(id, alone);
            (results ? field.input : view.handle).focus();
            cx.notify();
          },
        }, t))
        .child(spacer())
        .when(!isLive(last), (el) => el.child(iconButton({ id: `sharpen-delete-${id}`, icon: ICON.remove, about: "Delete this thread", size: BUTTON, press: view.leaving((cx) => view.remove(thread, cx)) }, t))))
      .when(Boolean(problem), (el) => el.child(problemNote(problem, t))),
  };
}

/** In the place of the thread. @param {Panel} view @param {Removed} removed @param {Theme} t @returns {Line} */
export function deletedLine(view, { busy, thread }, t) {
  const press = view.leaving((cx) => view.removal.undo(cx));
  return {
    height: BUTTON_ROW, stops: [{ id: UNDO, press }],
    draw: (chosen) => h_flex().h(BUTTON_ROW).px(PAD).gap(GAP).items_center().text_color(t.muted)
      .child(div().id("sharpen-deleted").role("status").tooltip(thread.title).min_w(0).truncate().child("Thread deleted"))
      .child(linkButton({ id: UNDO, text: "Undo", about: "Bring back the deleted thread", off: busy, ring: chosen === UNDO, press }, t).h(BUTTON)),
  };
}
