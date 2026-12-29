// The Map tab: the recorded steps as a list in the panel, and as lanes in the large
// view. steps.js and lanes.js have the rules, and record.js the steps. Both views
// draw only what is on screen, and read the output of a step only when it is selected.
import { div, svg } from "gpui-kit";
import { Button, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, settings } from "herdr";
import { clock } from "../../shared/checks.js";
import { alarm, fileRow } from "../../shared/parts.js";
import { BOX, lanesOf } from "./lanes.js";
import { Filter } from "../../shared/filter.js";
import { location } from "../../shared/last-terminal.js";
import { Lines, UNIT, placeOf, watched } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { olderState, readOlder, readOutput } from "./record.js";
import { counted, unread } from "./sets.js";
import { factsOf, hasOutput, inputOf, linesOf, mapOf, visible, visualsOf, visualsText, wordsOf } from "./steps.js";
import { Frames, Sliced, iconButton, link, monospace, note, openLarge } from "./ui.js";
import { RowViewport } from "../../shared/viewport.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Box, Lane, Lanes } from "./lanes.js" */
/** @import { Go } from "./main.js" */
/** @import { Model, Scope } from "./sets.js" */
/** @import { Target } from "../../shared/session.js" */
/** @import { Item, MapFile, SessionSteps, Shown, Turn } from "./steps.js" */
/** @import { Line } from "../../shared/lines.js" */
/** `state` is "" once the read has ended, and `shown` is null if the record has no output. @typedef {{ of: string, state: "" | "reading" | "failed", shown: Shown | null, cut: boolean }} Output */

const PANEL = { input: 3, output: 12 }, LARGE = { input: 40, output: 2000 }; // lines of a step
const ROW = 30, TEXT = 18;
const LABELS = 152; // the names of the lanes
const NO_OUTPUT = /** @type {Output} */ ({ of: "", state: "", shown: null, cut: false });

/** As in a diagram. @param {Color} color */
const tint = (color) => /** @type {Color} */ (`${color}2b`);
/** @param {{ x: number }} box */
const startOf = ({ x }) => x;
/** @param {Lane} lane */
const topOf = ({ top }) => top;

/** The step that the large view showed last. The panel goes on from there. */
let left = { key: "", step: "" };

export class SessionMap {
  /** @param {Go} go @param {boolean} large @param {(cx: Context) => void} focus gives the keyboard to the panel */
  constructor(go, large, focus) {
    this.go = go;
    this.isLarge = large;
    // What the last frame was drawn with.
    /** @type {Record<string, Color>} */
    this.t = {};
    /** @type {Scope} */
    this.scope = "session";
    this.now = 0;
    /** @type {Target | null} */
    this.target = null;
    this.frames = new Frames();
    this.steps = /** @type {Sliced<SessionSteps>} */ (new Sliced());
    /** The record that all of this is about. */
    this.key = "";
    this.selected = "";
    /** A step to select once its page is read. */
    this.wanted = "";
    /** Why it could not be. */
    this.lost = "";
    /** @type {Output} */
    this.output = NO_OUTPUT;
    /** The turns that the user opened or closed. @type {Map<string, boolean>} */
    this.turns = new Map();
    /** The groups of quiet steps that the user opened. @type {Set<string>} */
    this.groups = new Set();
    /** Counts the changes of what is open or selected. */
    this.version = 0;
    // In the panel, a list. In the large view, the output.
    this.lines = new Lines();
    /** @type {{ key: unknown[], lines: Line[] }} */
    this.list = { key: [], lines: [] };
    /** Only the panel has one. */
    this.filter = large ? null : new Filter({ name: "steps", lines: this.lines, back: focus });
    // The large view.
    this.lanes = /** @type {Sliced<Lanes>} */ (new Sliced());
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport(UNIT);
    this.all = false;
    /** The lanes of the last frame. @type {Lanes | null} */
    this.drawn = null;
    /** The box that the keys chose. "" is the last one. */
    this.chosen = "";
    this.moving = true;
    /** How far the lanes are to the left, and the width of the room for them. */
    this.x = 0;
    this.room = 0;
  }

  release() {
    this.lines.release();
    this.filter?.release();
    this.viewport.pause();
    this.scroll.release();
  }

  /** Select a step, also one that is in an older page. @param {string} id @param {Context} cx */
  show(id, cx) {
    this.wanted = id;
    this.lost = "";
    if (this.filter?.open) this.filter.hide(cx); // it could hide the step
    cx.notify();
  }

  leave() {
    left = { key: this.key, step: this.selected };
  }

  /** @param {Context} cx */
  back(cx) {
    if (left.key === this.key && left.step) this.show(left.step, cx);
  }

  /** @param {Context} cx */
  changed(cx) {
    this.version++;
    cx.notify();
  }

  // ---- The data ------------------------------------------------------------

  /** All that both views need, or null while it is not ready. @param {Model} model @param {Context} cx */
  read(model, cx) {
    const { shown: { target }, record } = model;
    if (!record) return null;
    if (record.key !== this.key) {
      if (this.key) Object.assign(this, { selected: "", wanted: "", lost: "" });
      Object.assign(this, { key: record.key, output: NO_OUTPUT, chosen: "", moving: true, drawn: null, steps: new Sliced(), lanes: new Sliced(), turns: new Map(), groups: new Set() });
      this.version++;
    }
    this.target = target;
    const map = this.steps.run([model], () => mapOf(model), this.frames.time);
    if (!map) return null;
    if (this.wanted) this.find(map, cx);
    const item = map.places.get(this.selected)?.item;
    if (item) this.follow(item, cx);
    return map;
  }

  /** @param {SessionSteps} map @param {Context} cx */
  find(map, cx) {
    const place = map.places.get(this.wanted);
    if (place) {
      this.turns.set(place.turn.id, true);
      if (place.group) this.groups = new Set(this.groups).add(place.group.id);
      this.selected = this.chosen = this.wanted;
      this.moving = true;
      if (!this.isLarge) this.lines.choose(this.selected);
    } else if (map.record.older && !olderState()) return readOlder(this.target, cx, this.wanted);
    // The page can be here already, and wait for the next frame.
    else if (olderState() === "reading" || this.frames.time.late) return;
    else this.lost = olderState() ? "The panel could not read the older steps." : "The record of this session no longer has that step.";
    this.wanted = "";
    this.version++;
  }

  /** Read the output of the selected step, and again when the step has ended. @param {Item} item @param {Context} cx */
  follow(item, cx) {
    const of = `${item.id}/${item.state}`;
    if (this.output.of === of) return;
    /** @type {Output} */
    const output = this.output = { of, state: "", shown: null, cut: false };
    if (!hasOutput(item)) return;
    output.state = "reading";
    const { target, key } = this;
    cx.spawn(async (cx) => {
      const reply = await readOutput(target, key, item.id);
      if (this.key !== key || this.output !== output) return;
      const text = reply?.output?.text;
      // The end of the output of a command says the most.
      output.shown = text?.trim() ? linesOf(text, (this.isLarge ? LARGE : PANEL).output, item.kind === "command") : null;
      output.cut = Boolean(reply?.output?.cut);
      output.state = reply ? "" : "failed";
      if (!this.isLarge) this.lines.target = `large/${item.id}`;
      else this.lines.target = item.kind === "command" ? "end" : 0;
      this.changed(cx);
    });
  }

  /** What stands in place of the output, or is left out of it. @param {Item} item */
  outputNote(item) {
    const { state, shown, cut } = this.output;
    if (state) return state === "reading" ? "Reading the output…" : "The panel cannot read the output.";
    if (!hasOutput(item)) return "";
    if (!shown) return "This step has no output in the record.";
    return shown.hidden || cut ? `${shown.hidden ? `${counted(shown.hidden, "line")}${cut ? " or more" : ""}` : "Some lines"} ${item.kind === "command" ? "before" : "after"} these ${shown.hidden === 1 ? "is" : "are"} not shown.` : "";
  }

  /** @param {Item} item @param {Context} cx */
  press(item, cx) {
    this.chosen = item.id;
    if (item.kind === "group") {
      const groups = new Set(this.groups);
      if (!groups.delete(item.id)) groups.add(item.id);
      this.groups = groups;
      if (this.isLarge) this.chosen = item.steps[0].id; // they take the place of the group
    } else this.selected = this.selected === item.id ? "" : item.id;
    if (!this.selected) this.output = NO_OUTPUT; // to select it again reads it again
    this.lost = "";
    if (!this.isLarge) {
      this.lines.choose(item.id);
      if (this.selected === item.id) this.lines.target = `large/${item.id}`; // what opens below it
    }
    this.changed(cx);
  }

  /** @param {Context} cx */
  older(cx) {
    readOlder(this.target, cx);
    this.changed(cx);
  }

  /** @param {number} count */
  olderText(count) {
    const state = olderState();
    return state === "reading" ? "Reading older steps…" : `${state ? "The panel could not read them. " : ""}Show older steps (${count})`;
  }

  // ---- In the panel --------------------------------------------------------

  /** @param {KeyEvent} event @param {boolean} focused @param {Context} cx */
  panelKey(event, focused, cx) {
    const { key } = event, used = this.filter.key(event, focused, cx);
    if (used) return used === "done";
    if (key === "pageup" || key === "pagedown") {
      this.lines.page(key === "pageup" ? -1 : 1, cx);
      return true;
    }
    return this.lines.key(key, focused, cx);
  }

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
    const { id } = item, open = item.kind === "group" ? this.groups.has(id) : this.selected === id, visuals = visualsOf(item, map);
    /** @param {Context} cx */
    const press = (cx) => this.press(item, cx);
    /** @param {Context} cx */
    const pictures = (cx) => this.go("pictures", visuals[0].key, cx);
    /** @type {Line} */
    const row = { height: ROW + 2, stops: [{ id, press }, ...visuals.length ? [{ id: `pictures/${id}`, press: pictures }] : []], draw: (chosen) => {
      const t = this.t, { who, text, side, alarm: gap } = wordsOf(item, map), time = clock(item.at, this.now), images = visualsText(visuals);
      return h_flex().flex_none().h(ROW).mx(14).rounded(6).when(open || gap, (el) => el.bg(gap ? tint(alarm(t)) : t.raised)).when(chosen === id, (el) => el.bg(t.selected))
        .child(Button.new(`step-${id}`).selected(open).flex().flex_1().min_w(0).h(ROW).pl(inner ? 18 : 8).pr(8).items_center().rounded(6).cursor_pointer()
          .tooltip(text).accessibility_label([time, who, text, side, item.kind === "group" ? open ? "open" : "closed" : ""].filter(Boolean).join(". "))
          .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => press(cx))
          .child(div().w(inner ? 36 : 46).flex_none().truncate().text_size(12).text_color(t.muted).child(time.slice(0, 5)))
          .child(div().w(66).flex_none().pr(8).truncate().text_size(12).text_color(t.muted).child(who))
          .child(div().flex_1().min_w(0).truncate().when(gap, (el) => el.text_color(alarm(t))).child(text))
          .when(Boolean(side), (el) => el.child(div().flex_none().pl(8).text_color(gap ? alarm(t) : t.muted).child(side))))
        .when(visuals.length > 0, (el) => el.child(div().flex_none().pr(4).child(link(`pictures-${id}`, images, `Show ${images} in Pictures`, t)
          .when(chosen === `pictures/${id}`, (el) => el.bg(t.selected)).on_click((_e, cx) => pictures(cx)))));
    } };
    if (!open) return [row];
    return [row, ...item.kind === "group" ? item.steps.flatMap((step) => this.item(step, map, true)) : [this.detail(item, map)]];
  }

  /** The selected step. @param {Item} item @param {SessionSteps} map @returns {Line} */
  detail(item, map) {
    const [when, ...more] = factsOf(item, map, this.now), hidden = this.outputNote(item), id = `large/${item.id}`;
    const text = [...inputOf(item, PANEL.input), ...this.output.shown?.lines ?? []];
    const press = () => openLarge("map", item.id, this.scope);
    return { height: 20 + text.length * TEXT + (text.length ? 6 : 0) + (hidden ? TEXT : 0) + 24 + 4, stops: [{ id, press }], draw: (chosen) => {
      const t = this.t;
      return v_flex().id("map-step").flex_none().mx(14).mb(4).px(12).py(10).rounded(6).bg(t.canvas)
        .when(text.length > 0, (el) => el.child(v_flex().pb(6).font_family(monospace()).text_size(12).children(text.map((line) => div().h(TEXT).flex_none().truncate().child(line)))))
        .when(Boolean(hidden), (el) => el.child(note(hidden, t).id("map-output-note").role("status").h(TEXT).truncate()))
        .child(h_flex().h(24).gap(8).items_center()
          .child(div().id("map-facts").flex_1().min_w(0).truncate().tooltip([when, ...more].join(" ")).text_size(12).text_color(t.muted).child(more.join(" ") || when)) // the row has the time
          .child(link(`large-${item.id}`, "Open large", "Show this step in the large view", t).when(chosen === id, (el) => el.bg(t.selected)).on_click(press)));
    } };
  }

  /** @param {string} text @param {number} [height] @returns {Line} */
  words(text, height = 28) {
    return { height, draw: () => note(text, this.t).h(height).px(14).pt(3).truncate() };
  }

  /** A changed file. A press opens it. @param {MapFile} file @returns {Line} */
  file({ path, name, text }) {
    const id = `map-file-${name}`, { target } = this;
    /** @param {Context} cx */
    const press = (cx) => { cx.spawn((cx) => openFile({ path, on: target?.machine || null, space: location().space, preview: true }, cx)); };
    return { height: 24, stops: [{ id, press }], draw: (chosen) => fileRow(id, { path: name, added: null, removed: null }, this.t, text).role("button").cursor_pointer()
      .hover((s) => s.bg(this.t.hover)).when(chosen === id, (el) => el.bg(this.t.selected)).on_click((_e, cx) => press(cx)) };
  }

  /** @returns {Line} */
  filesHead() {
    return { height: 52, draw: () => div().h(52).px(14).pt(12).child(div().h(40).pt(14).border_t_1().border_color(this.t.border).font_medium().child("Files")) };
  }

  /** What the filter leaves: the steps with the words, also those of closed prompts and groups, each below its prompt. @param {SessionSteps} map @returns {Line[]} */
  found(map) {
    /** @param {Item} item */
    const fits = (item) => {
      const { who, text, side } = wordsOf(item, map);
      return this.filter.matches(who, text, side, "text" in item ? item.text : "", ...item.kind === "edit" ? item.files.map(({ path }) => path) : []);
    };
    const turns = [...map.turns].reverse().flatMap((turn) => {
      const steps = turn.items.flatMap((item) => item.kind === "group" ? item.steps : [item]).filter(fits);
      const asked = turn.prompt && this.filter.matches(wordsOf(turn.prompt, map).text, turn.prompt.text);
      return steps.length || asked ? [this.turn(turn, map, steps.length), ...steps.flatMap((step) => this.item(step, map))] : [];
    });
    const files = map.files.filter(({ name, text }) => this.filter.matches(name, text));
    return [
      ...turns.length || files.length ? [] : [this.words(this.filter.nothing())],
      ...turns, ...files.length ? [this.filesHead(), ...files.map((file) => this.file(file))] : [],
      ...map.record.older ? [this.words("The filter does not look at the older steps before you show them."), this.olderLine(map.record.older)] : [],
    ];
  }

  /** @param {number} older @returns {Line} */
  olderLine(older) {
    return { height: 34, stops: [{ id: "older", press: (cx) => this.older(cx) }], draw: (chosen) => h_flex().h(34).px(14).items_center()
      .child(link("map-older", this.olderText(older), "Show older steps", this.t).when(chosen === "older", (el) => el.bg(this.t.selected)).on_click((_e, cx) => this.older(cx))) };
  }

  /** The lines of the list, the newest prompt first and its steps in the order of time. @param {SessionSteps} map @returns {Line[]} */
  build(map) {
    const { summary } = map, filtered = Boolean(this.filter.query());
    const large = () => openLarge("map", this.selected, this.scope);
    return [
      // With words in the filter, the keys begin at the first thing found.
      { height: 40, stops: filtered ? [] : [{ id: "open", press: large }], draw: (chosen) => h_flex().h(40).px(14).gap(8).items_center()
        .child(div().id("map-summary").flex_1().min_w(0).truncate().text_color(this.t.muted).child(summary))
        .child(this.filter.button(this.t))
        .child(link("map-open", "Open large", "Open the map large", this.t).when(chosen === "open", (el) => el.bg(this.t.selected)).on_click(large)) },
      ...filtered ? this.found(map) : this.whole(map),
    ];
  }

  /** @param {SessionSteps} map @returns {Line[]} */
  whole(map) {
    const { record, turns, files, notes } = map;
    return [
      ...this.scope === "pr" ? [this.words("Only the steps of this session, not of the whole PR.")] : [],
      ...this.lost ? [this.words(this.lost)] : [],
      ...turns.length ? [] : [this.words("This session has no steps yet.")],
      ...[...turns].reverse().flatMap((turn) => [this.turn(turn, map), ...this.isOpen(turn, map) ? turn.items.flatMap((item) => this.item(item, map)) : []]),
      ...record.older ? [this.olderLine(record.older)] : [],
      ...files.length ? [this.filesHead(), ...files.map((file) => this.file(file))] : [],
      ...notes.map((text) => this.words(text)),
    ];
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {boolean} focused @param {Context} cx */
  panel(model, t, focused, cx) {
    this.frames.start();
    Object.assign(this, { t, scope: model.scope, now: Date.now() });
    const map = this.read(model, cx);
    if (!map) return this.frames.finish(note(unread(model.shown) || "Reading the session…", t).id("visuals-map").px(14).pt(12));
    const { filter } = this, key = [map, this.version, this.scope, olderState(), filter.query(), filter.open];
    if (key.some((part, i) => part !== this.list.key[i])) this.list = { key, lines: this.build(map) };
    const list = this.lines.draw("visuals-map", this.list.lines, focused || filter.typing, cx);
    return this.frames.finish(filter.open ? v_flex().flex_1().min_h(0).pt(10).child(filter.field(t)).child(list) : list);
  }

  // ---- In the large view ---------------------------------------------------

  /** @param {string} key @param {Context} cx */
  largeKey(key, cx) {
    if (key === "pageup" || key === "pagedown") {
      this.lines.page(key === "pageup" ? -1 : 1, cx);
      return true;
    }
    const { value: lanes } = this.lanes;
    if (!lanes?.boxes.length) return false;
    const now = this.index(lanes);
    if (key === "enter" || key === "space") {
      const { item } = lanes.boxes[now];
      if (item) this.press(item, cx);
      return true;
    }
    const to = { left: this.along(lanes, now, -1), right: this.along(lanes, now, 1), home: this.along(lanes, -1, 1), end: this.along(lanes, lanes.boxes.length, -1), up: this.beside(lanes, now, -1), down: this.beside(lanes, now, 1) }[key];
    if (to === undefined) return false;
    this.chosen = lanes.boxes[to].key;
    this.moving = true;
    cx.notify();
    return true;
  }

  /** The place of the box that the keys chose. @param {Lanes} lanes */
  index(lanes) {
    const found = lanes.boxes.findIndex(({ key }) => key === this.chosen);
    return found < 0 ? this.along(lanes, lanes.boxes.length, -1) : found;
  }

  /** The next box in time. The boxes of an edit in the lanes of its files are the same step again. @param {Lanes} lanes @param {number} now @param {-1 | 1} by */
  along({ boxes }, now, by) {
    let next = now + by;
    while (boxes[next]?.item && boxes[next].file) next += by;
    return boxes[next] ? next : now;
  }

  /** The nearest box in the next lane that has one. @param {Lanes} lanes @param {number} now @param {-1 | 1} by */
  beside({ boxes }, now, by) {
    let best = now, least = Infinity;
    const from = boxes[now];
    for (const [i, { lane, x }] of boxes.entries()) {
      const down = (lane.top - from.lane.top) * by, far = down * 1e6 + Math.abs(x - from.x);
      if (down > 0 && far < least) [best, least] = [i, far];
    }
    return best;
  }

  /** @param {number} x @param {Lanes} lanes */
  slide(x, { width }) {
    this.x = Math.max(0, Math.min(width - this.room, x));
  }

  /** With new steps before or between them, the boxes on screen stay where they are. A view of the newest steps follows them. @param {Lanes} lanes */
  keep(lanes) {
    const old = this.drawn, box = old?.boxes[placeOf(old.boxes, this.x, startOf)];
    this.drawn = lanes;
    if (!box || old === lanes) return;
    if (!this.chosen && this.x >= old.width - this.room) this.moving = true;
    const now = lanes.boxes.find(({ key }) => key === box.key);
    if (now) this.x += now.x - box.x;
  }

  /** Bring the chosen box on screen. @param {Lanes} lanes */
  reveal(lanes) {
    const box = lanes.boxes[this.index(lanes)];
    if (box) this.slide(Math.min(box.x, Math.max(this.x, box.x + box.width - this.room)), lanes);
    this.scroll.scroll_to_item(0);
    this.moving = false;
  }

  /** @param {Box} box @param {SessionSteps} map @param {boolean} on whether the keys chose it */
  box({ key, lane, x, width, item, file }, map, on) {
    const t = this.t, selected = Boolean(item) && item.id === this.selected, visuals = item ? visualsOf(item, map) : [];
    const words = item ? wordsOf(item, map) : { text: file, side: "", alarm: false }, gap = words.alarm && !file, time = item ? clock(item.at, this.now) : "";
    const side = visuals.length ? visualsText(visuals) : words.side || time;
    const label = [item ? time : "", lane.name, words.text, file || side].filter(Boolean).join(". ");
    const el = Button.new(`box-${key}`).selected(selected).absolute().left(x - this.x).top(lane.top + 8).w(width).h(lane.height - (file ? 15 : 17)).flex().flex_col().justify_center().px(10).rounded(7)
      .border(on ? 2 : 1).border_color(on ? t.foreground : selected ? t.accent : gap ? alarm(t) : t.border).bg(selected ? t.selected : gap ? tint(alarm(t)) : item?.kind === "prompt" ? tint(t.accent) : t.raised)
      .tooltip(words.text).accessibility_label(label).focus((s) => s.border_color(t.foreground)).when(Boolean(item), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.press(item, cx)));
    if (file) return el.child(div().w_full().truncate().line_height("18px").text_color(t.muted).child(file));
    return el.child(div().w_full().truncate().line_height("18px").when(gap, (el) => el.text_color(alarm(t))).child(words.text))
      .child(div().w_full().truncate().text_size(12).line_height("16px").text_color(t.muted).child(side));
  }

  /** @param {Lane} lane */
  label({ name, about, sub, top, height }) {
    const t = this.t;
    return v_flex().absolute().left(0).top(top).w(LABELS).h(height).pl(18).pr(8).justify_center().id(`lane-${top}`).role("list_item").tooltip([about, ...sub].join("\n")).accessibility_label([...new Set([name, about]), ...sub].join(". "))
      .child(div().truncate().line_height("18px").child(name))
      .children(sub.slice(0, 2).map((line) => div().truncate().text_size(12).line_height("16px").text_color(t.muted).child(line))); // no space for more
  }

  /** The lanes that are on screen, with the boxes that are. @param {Lanes} lanes @param {SessionSteps} map @param {Context} cx */
  stage(lanes, map, cx) {
    const t = this.t, { viewport, scroll } = this, rows = Math.ceil(lanes.height / UNIT);
    this.keep(lanes);
    if (this.room && this.moving && !this.frames.time.late) { // else these lanes can be without the box
      this.reveal(lanes);
      viewport.watch(scroll, cx);
    } else this.slide(this.x, lanes);
    if (rows !== viewport.count) viewport.watch(scroll, cx);
    viewport.count = rows;
    const chosen = this.index(lanes), low = viewport.first * UNIT, high = viewport.end * UNIT, right = this.x + this.room;
    const shown = lanes.lanes.slice(placeOf(lanes.lanes, low, topOf), placeOf(lanes.lanes, high, topOf) + 1), boxes = [];
    // A box that starts before the left edge can still end after it.
    for (let i = placeOf(lanes.boxes, this.x - BOX.prompt, startOf); i < lanes.boxes.length && lanes.boxes[i].x < right; i++) {
      const box = lanes.boxes[i];
      if (box.x + box.width > this.x && box.lane.top + box.lane.height > low && box.lane.top < high) boxes.push(this.box(box, map, i === chosen));
    }
    const end = lanes.width - this.room;
    /** @param {string} id @param {string} icon @param {string} tip @param {number} by @param {boolean} off */
    const move = (id, icon, tip, by, off) => iconButton(id, icon, tip, 22, t).disabled(off).when(off, (el) => el.text_color(t.dim)).on_click((_e, cx) => {
      this.slide(this.x + by * this.room * 0.8, lanes);
      cx.notify();
    });
    const ticks = lanes.ticks.slice(placeOf(lanes.ticks, this.x, startOf), placeOf(lanes.ticks, right, startOf) + 1);
    return v_flex().id("map-stage").flex_1().min_h(0).max_h(lanes.height + 32).bg(t.canvas)
      .child(h_flex().flex_none().h(32).items_center()
        .child(h_flex().w(LABELS).flex_none().pl(12).gap(4).child(move("map-earlier", "chevron-left", "Earlier steps", -1, this.x <= 0)).child(move("map-later", "chevron-right", "Later steps", 1, this.x >= end)))
        .child(div().relative().flex_1().h(32).overflow_hidden().children(ticks.map(({ x, text }) => div().absolute().left(x - this.x).top(8).whitespace_nowrap().text_size(12).line_height("17px").text_color(t.muted).child(text)))))
      .child(watched(v_flex().id("map-lanes").relative().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll), viewport, scroll)
        .child(div().absolute().left(0).top(lanes.boxes[chosen]?.lane.top ?? 0).w(1).h(lanes.boxes[chosen]?.lane.height ?? 1))
        .child(div().relative().flex_none().w_full().h(lanes.height)
          // The list scrolls down itself. To the side, only the boxes on screen are drawn.
          .on_scroll_wheel(({ delta }, cx) => {
            if (!delta.x) return;
            this.slide(this.x - delta.x, lanes);
            cx.notify();
            if (!delta.y) cx.stop_propagation(); // else the list goes down by it
          })
          .children(shown.map(({ top }) => div().absolute().left(18).right(18).top(top).h(1).bg(t.border)))
          .children(shown.map((lane) => this.label(lane)))
          .child(div().id("map-boxes").absolute().left(LABELS).right(18).top(0).h(lanes.height).overflow_hidden().on_size_change(({ width }, cx) => {
            const room = Math.floor(width / (Number(settings().zoom) || 1));
            if (room === this.room) return;
            this.room = room;
            cx.notify();
          }).children(boxes))));
  }

  /** The selected step below the lanes. @param {SessionSteps} map @param {Context} cx */
  step(map, cx) {
    const t = this.t, item = map.places.get(this.selected)?.item;
    if (!item) return note(this.lost || "Choose a step to see its output.", t).id("map-output-note").role("status").px(18).py(14);
    const hidden = this.outputNote(item), visuals = visualsOf(item, map), images = visualsText(visuals), { text, alarm: gap } = wordsOf(item, map);
    const input = inputOf(item, LARGE.input), key = [this.output, this.output.state, item];
    if (key.some((part, i) => part !== this.list.key[i])) {
      this.list = { key, lines: [...input, ...this.output.shown?.lines ?? []].map((line) => ({ height: 20, draw: () => div().h(20).px(16).truncate().child(line) })) };
    }
    if (this.lines.target === "end") this.lines.target = this.list.lines.length - 1;
    return v_flex().id("map-step").flex_1().min_h(170).px(18).pb(18)
      .child(h_flex().flex_none().h(44).gap(10).items_center()
        .child(div().id("map-step-text").max_w("50%").truncate().tooltip(text).font_medium().when(gap, (el) => el.text_color(alarm(t))).child(text))
        .child(div().id("map-facts").role("status").flex_1().min_w(0).truncate().text_color(t.muted).child(factsOf(item, map, this.now).join(" ")))
        .when(visuals.length > 0, (el) => el.child(link("map-pictures", images, `Show ${images} in Pictures`, t).on_click((_e, cx) => this.go("pictures", visuals[0].key, cx)))))
      .when(Boolean(hidden), (el) => el.child(note(hidden, t).id("map-output-note").role("status").pb(6)))
      .when(this.list.lines.length > 0, (el) => el.child(v_flex().flex_1().min_h(0).py(8).rounded(8).bg(t.canvas).font_family(monospace()).child(this.lines.draw("map-output", this.list.lines, false, cx))));
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {Context} cx */
  large(model, t, cx) {
    this.frames.start();
    Object.assign(this, { t, scope: model.scope, now: Date.now() });
    const map = this.read(model, cx), { all, groups } = this;
    const lanes = map && this.lanes.run([map, all, groups], () => lanesOf(map, (id) => all || groups.has(id), this.now), this.frames.time);
    const quiet = map?.turns.some(({ items }) => items.some(({ kind }) => kind === "group")), grouped = !all && !groups.size;
    const header = h_flex().flex_none().h(56).pl(18).pr(12).gap(12).items_center()
      .child(div().id("map-title").max_w("40%").truncate().text_size(14).font_medium().child(`Map of ${visible(model.shown.target?.name ?? "the session")}`))
      .child(div().id("map-summary").flex_1().min_w(0).truncate().text_color(t.muted).child(map?.summary ?? ""))
      .when(map?.record.older > 0, (el) => el.child(link("map-older", this.olderText(map.record.older), "Show older steps", t).on_click((_e, cx) => this.older(cx))))
      .when(quiet, (el) => el.child(h_flex().flex_none().gap(4).items_center().text_color(t.muted).when(grouped, (el) => el.child("Quiet steps are grouped"))
        .child(link("map-all", grouped ? "Show all" : "Group quiet steps", grouped ? "Show each quiet step: those with no failure and no known change" : "Group the steps with no failure and no known change", t).on_click((_e, cx) => {
          this.all = grouped;
          this.groups = new Set();
          this.moving = true;
          this.changed(cx);
        }))))
      .child(iconButton("map-close", "x", "Close (Esc)", 28, t).on_click(() => closeOverlay(props().overlay)));
    const root = v_flex().size_full().min_h(0).child(header);
    if (!lanes) return this.frames.finish(root.child(note(unread(model.shown) || "Reading the session…", t).px(18)));
    if (!lanes.boxes.length) return this.frames.finish(root.child(note("This session has no steps yet.", t).px(18)));
    return this.frames.finish(root.child(this.stage(lanes, map, cx)).child(this.step(map, cx)));
  }
}
