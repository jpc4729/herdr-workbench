// Activity: the recorded steps of the session under each of its prompts. steps.js
// has the rules, and record.js the steps. The output of a step is read only when
// it is selected, and the dialog in viewer.js has the most of it.
import { div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { clock } from "../../shared/checks.js";
import { alarm } from "./parts.js";
import { olderState, readOlder, readOutput } from "./record.js";
import { factsOf, hasOutput, inputOf, linesOf, stepsOf, wordsOf } from "./steps.js";
import { Sliced, counted, heading, link, monospace, note, openLarge } from "./ui.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Filter } from "../../shared/filter.js" */
/** @import { Lines } from "../../shared/lines.js" */
/** @import { Shown as Session, Target } from "../../shared/session.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Item, SessionSteps, Shown, Turn } from "./steps.js" */
/** @import { Frame, Line } from "./ui.js" */

export const MOST = { input: 3, output: 12 }, LARGE = { input: 40, output: 2000 }; // lines of a step
const ROW = 30, TEXT = 18;

/** @param {Color} color */
const tint = (color) => /** @type {Color} */ (`${color}2b`);

/** The output of one step, as the panel or the dialog shows it. */
export class Output {
  /** @param {number} most lines */
  constructor(most) {
    this.most = most;
    this.clear();
  }

  clear() {
    /** The step and its state. @type {string} */
    this.of = "";
    this.id = "";
    /** @type {"" | "reading" | "failed"} */
    this.state = "";
    /** null if the record has no output. @type {Shown | null} */
    this.shown = null;
    this.cut = false;
  }

  /** Read the output of the item, and again when the step has ended. @param {Item} item @param {string} key of the record @param {Target} target @param {Context} cx @param {(cx: Context, first: boolean) => void} done `first`: not a later read of the same step */
  follow(item, key, target, cx, done) {
    const of = `${key}/${item.id}/${item.state}`;
    if (this.of === of) return;
    const first = this.id !== item.id;
    this.clear();
    Object.assign(this, { of, id: item.id });
    if (!hasOutput(item)) return;
    this.state = "reading";
    cx.spawn(async (cx) => {
      const reply = await readOutput(target, key, item.id);
      if (this.of !== of) return;
      const text = reply?.output?.text;
      // The end of the output of a command says the most.
      this.shown = text?.trim() ? linesOf(text, this.most, item.kind === "command") : null;
      this.cut = Boolean(reply?.output?.cut);
      this.state = reply ? "" : "failed";
      done(cx, first);
    });
  }

  /** What stands in place of the output, or is left out of it. @param {Item} item */
  note(item) {
    const { state, shown, cut } = this;
    if (state) return state === "reading" ? "Reading the output…" : "The panel cannot read the output.";
    if (!hasOutput(item)) return "";
    if (!shown) return "This step has no output in the record.";
    return shown.hidden || cut ? `${shown.hidden ? `${counted(shown.hidden, "line")}${cut ? " or more" : ""}` : "Some lines"} ${item.kind === "command" ? "before" : "after"} these ${shown.hidden === 1 ? "is" : "are"} not shown.` : "";
  }
}

export class Activity {
  /** @param {Lines} lines the list that shows these lines @param {Filter} filter */
  constructor(lines, filter) {
    this.lines = lines;
    this.filter = filter;
    // What the last frame was drawn with.
    /** @type {Record<string, Color>} */
    this.t = {};
    this.now = 0;
    /** @type {Target | null} */
    this.target = null;
    this.output = new Output(MOST.output);
    this.reset("");
    /** Counts the changes of what is open or selected. */
    this.version = 0;
    /** @type {{ key: unknown[], lines: Line[] }} */
    this.built = { key: [], lines: [] };
  }

  /** @param {string} key of the record that all of this is about */
  reset(key) {
    this.key = key;
    this.selected = "";
    /** A step to select once its page is read. */
    this.wanted = "";
    /** Why it could not be. */
    this.lost = "";
    /** The turns that the user opened or closed. @type {Map<string, boolean>} */
    this.turns = new Map();
    /** The groups of quiet steps that the user opened. @type {Set<string>} */
    this.groups = new Set();
    this.steps = /** @type {Sliced<SessionSteps>} */ (new Sliced());
    this.output.clear();
  }

  /** Select a step, also one that is in an older page. @param {string} id @param {Context} cx */
  show(id, cx) {
    this.wanted = id;
    this.lost = "";
    if (this.filter.open) this.filter.hide(cx); // it could hide the step
    cx.notify();
  }

  /** @param {Context} cx */
  changed(cx) {
    this.version++;
    cx.notify();
  }

  // ---- The data ------------------------------------------------------------

  /** @param {Session} shown @param {StepRecord} record @param {Frame} time @param {Context} cx */
  read(shown, record, time, cx) {
    if (record.key !== this.key) {
      this.reset(record.key);
      this.version++;
    }
    this.target = shown.target;
    const map = this.steps.run([shown.version, record], () => stepsOf(shown, record), time);
    if (!map) return null;
    if (this.wanted) this.find(map, time, cx);
    const item = map.places.get(this.selected)?.item;
    if (item) this.output.follow(item, this.key, this.target, cx, (cx, first) => {
      if (first) this.lines.target = `output/${item.id}`; // not again when it ends, because the user can be elsewhere in the list
      this.changed(cx);
    });
    return map;
  }

  /** @param {SessionSteps} map @param {Frame} time @param {Context} cx */
  find(map, time, cx) {
    const place = map.places.get(this.wanted);
    if (place) {
      this.turns.set(place.turn.id, true);
      if (place.group) this.groups = new Set(this.groups).add(place.group.id);
      this.selected = this.wanted;
      this.choose();
    } else if (map.record.older && !olderState()) return readOlder(this.target, cx, this.wanted);
    // The page can be here already, and wait for the next frame.
    else if (olderState() === "reading" || time.late) return;
    else {
      this.lost = olderState() ? "The panel could not read the older steps." : "The record of this session no longer has that step.";
      this.lines.choose("activity-lost");
    }
    this.wanted = "";
    this.version++;
  }

  /** Go to the selected step, with what opens below it. */
  choose() {
    this.lines.choose(this.selected);
    this.lines.target = `output/${this.selected}`;
  }

  /** @param {Item} item @param {Context} cx */
  press(item, cx) {
    if (item.kind === "group") {
      const groups = new Set(this.groups);
      if (!groups.delete(item.id)) groups.add(item.id);
      this.groups = groups;
    } else this.selected = this.selected === item.id ? "" : item.id;
    if (!this.selected) this.output.clear(); // to select it again reads it again
    this.lost = "";
    if (this.selected === item.id) this.choose();
    else this.lines.choose(item.id);
    this.changed(cx);
  }

  /** @param {Context} cx */
  older(cx) {
    readOlder(this.target, cx);
    this.changed(cx);
  }

  // ---- The lines -----------------------------------------------------------

  /** @param {Turn} turn @param {SessionSteps} map */
  isOpen(turn, map) {
    return this.turns.get(turn.id) ?? turn === map.turns.at(-1);
  }

  /** With `found`, the filter decides what shows, and the turn does not fold. @param {Turn} turn @param {SessionSteps} map @param {number} [found] @returns {Line} */
  turn(turn, map, found) {
    const { id, prompt, count } = turn, filtered = found !== undefined, open = filtered || this.isOpen(turn, map), steps = filtered ? `${found} found` : open ? "" : counted(count, "step");
    const text = prompt ? wordsOf(prompt, map).text : map.record.older ? "Steps of an earlier prompt" : "Before the first prompt";
    /** @param {Context} cx */
    const press = (cx) => {
      this.turns.set(id, !open);
      this.lines.choose(`turn/${id}`);
      this.changed(cx);
    };
    return { height: 40, stops: found ? [] : [{ id: `turn/${id}`, press: filtered ? undefined : press }], draw: (chosen) => {
      const t = this.t, on = chosen === `turn/${id}`;
      return Button.new(`turn-${id}`).flex().flex_none().items_center().h(34).mx(14).px(8).gap(8).rounded(7).border_1().border_color(on ? t.foreground : open ? t.accent : t.border).bg(open ? tint(t.accent) : t.raised)
        .tooltip(text).accessibility_label(`${prompt ? `${clock(prompt.at, this.now)}. ` : ""}${text}. ${filtered ? steps : `${counted(count, "step")}, ${open ? "open" : "closed"}`}`)
        .focus((s) => s.border_color(t.foreground))
        .when(!filtered, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx)).child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none()))
        .when(Boolean(prompt), (el) => el.child(div().flex_none().text_size(12).text_color(t.muted).child(clock(prompt.at, this.now))))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(text))
        .child(div().flex_none().text_size(12).text_color(t.muted).child(steps));
    } };
  }

  /** @param {Item} item @param {SessionSteps} map @param {boolean} inner whether it is in an open group @returns {Line[]} */
  item(item, map, inner = false) {
    const { id } = item, open = item.kind === "group" ? this.groups.has(id) : this.selected === id;
    /** @param {Context} cx */
    const press = (cx) => this.press(item, cx);
    /** @type {Line} */
    const row = { height: ROW + 2, stops: [{ id, press }], draw: (chosen) => {
      const t = this.t, { who, text, side, alarm: gap } = wordsOf(item, map), time = clock(item.at, this.now);
      return Button.new(`step-${id}`).selected(open).flex().flex_none().h(ROW).mx(14).pl(inner ? 18 : 8).pr(8).items_center().rounded(6).cursor_pointer()
        .when(open || gap, (el) => el.bg(gap ? tint(alarm(t)) : t.raised)).when(chosen === id, (el) => el.bg(t.selected))
        .tooltip(text).accessibility_label([time, who, text, side, item.kind === "group" ? open ? "open" : "closed" : ""].filter(Boolean).join(". "))
        .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => press(cx))
        .child(div().w(inner ? 36 : 46).flex_none().truncate().text_size(12).text_color(t.muted).child(time.slice(0, 5)))
        .child(div().w(66).flex_none().pr(8).truncate().text_size(12).text_color(t.muted).child(who))
        .child(div().flex_1().min_w(0).truncate().when(gap, (el) => el.text_color(alarm(t))).child(text))
        .when(Boolean(side), (el) => el.child(div().flex_none().pl(8).text_color(gap ? alarm(t) : t.muted).child(side)));
    } };
    if (!open) return [row];
    return [row, ...item.kind === "group" ? item.steps.flatMap((step) => this.item(step, map, true)) : [this.detail(item, map)]];
  }

  /** The selected step. @param {Item} item @param {SessionSteps} map @returns {Line} */
  detail(item, map) {
    const [when, ...more] = factsOf(item, map, this.now), hidden = this.output.note(item), id = `output/${item.id}`;
    const text = [...inputOf(item, MOST.input), ...this.output.shown?.lines ?? []];
    const press = text.length ? () => openLarge({ show: "output", at: item.id, of: this.key }) : undefined;
    return { height: 20 + text.length * TEXT + (text.length ? 6 : 0) + (hidden ? TEXT : 0) + 24 + 4, stops: [{ id, press }], draw: (chosen) => {
      const t = this.t;
      return v_flex().id("activity-step").flex_none().mx(14).mb(4).px(12).py(10).rounded(6).bg(t.canvas)
        .when(text.length > 0, (el) => el.child(v_flex().pb(6).font_family(monospace()).text_size(12).children(text.map((line) => div().h(TEXT).flex_none().truncate().child(line)))))
        .when(Boolean(hidden), (el) => el.child(note(hidden, t).id("activity-note").role("status").h(TEXT).truncate()))
        .child(h_flex().h(24).gap(8).items_center()
          .child(div().id("activity-facts").flex_1().min_w(0).truncate().tooltip([when, ...more].join(" ")).text_size(12).text_color(t.muted).child(more.join(" ") || when)) // the row has the time
          .when(Boolean(press), (el) => el.child(link(`large-${item.id}`, "Open large", "Show this step in a large view", t).when(chosen === id, (el) => el.bg(t.selected)).on_click(press))));
    } };
  }

  /** @param {string} id @param {string} text @returns {Line} */
  words(id, text) {
    return { height: 28, stops: [{ id }], draw: (chosen) => note(text, this.t).id(id).h(28).px(14).pt(5).truncate().tooltip(text).when(chosen === id, (el) => el.bg(this.t.selected)) };
  }

  /** The steps with the words of the filter, also those of closed prompts and groups, each below its prompt. @param {SessionSteps} map @returns {Line[]} */
  found(map) {
    /** @param {Item} item */
    const fits = (item) => {
      const { who, text, side } = wordsOf(item, map);
      return this.filter.matches(who, text, side, "text" in item ? item.text : "", ...item.kind === "edit" ? item.files.map(({ path }) => path) : []);
    };
    return [...map.turns].reverse().flatMap((turn) => {
      const steps = turn.items.flatMap((item) => item.kind === "group" ? item.steps : [item]).filter(fits);
      const asked = turn.prompt && this.filter.matches(wordsOf(turn.prompt, map).text, turn.prompt.text);
      return steps.length || asked ? [this.turn(turn, map, steps.length), ...steps.flatMap((step) => this.item(step, map))] : [];
    });
  }

  /** @param {number} older @returns {Line} */
  olderLine(older) {
    const state = olderState(), text = state === "reading" ? "Reading older steps…" : `${state ? "The panel could not read them. " : ""}Show older steps (${older.toLocaleString("en")})`;
    return { height: 34, stops: [{ id: "older", press: (cx) => this.older(cx) }], draw: (chosen) => h_flex().h(34).px(14).items_center()
      .child(link("activity-older", text, "Show older steps", this.t).when(chosen === "older", (el) => el.bg(this.t.selected)).on_click((_e, cx) => this.older(cx))) };
  }

  /** What a search says of the steps that it does not have. @param {SessionSteps} map @returns {Line[]} */
  unsearched({ record: { older } }) {
    return older ? [this.words("activity-unsearched", "Older steps are not searched before you show them."), this.olderLine(older)] : [];
  }

  /** The newest prompt first, and its steps in the order of time. @param {SessionSteps} map @returns {Line[]} */
  whole(map) {
    const { record, turns, notes } = map;
    return [
      ...this.lost ? [this.words("activity-lost", this.lost)] : [],
      ...turns.length ? [] : [this.words("activity-none", "This session has no steps yet.")],
      ...[...turns].reverse().flatMap((turn) => [this.turn(turn, map), ...this.isOpen(turn, map) ? turn.items.flatMap((item) => this.item(item, map)) : []]),
      ...record.older ? [this.olderLine(record.older)] : [],
      ...notes.map((text, i) => this.words(`activity-note-${i}`, text)),
    ];
  }

  /** The lines, which stay the same until something changes. @param {SessionSteps} map @param {Record<string, Color>} t @returns {Line[]} */
  list(map, t) {
    Object.assign(this, { t, now: Date.now() });
    const query = this.filter.query(), key = [map, this.version, olderState(), query];
    if (key.some((part, i) => part !== this.built.key[i])) {
      const lines = query ? this.found(map) : this.whole(map);
      this.built = { key, lines: lines.length ? [{ height: 44, draw: (chosen) => heading("activity", "Activity", query ? "" : map.summary, this.t).draw(chosen).mb(6) }, ...lines] : [] };
    }
    return this.built.lines;
  }
}
