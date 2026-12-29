// The Sources panel: which rules, skills, roles and plugins the shown session loads,
// and from which folder each one comes. workbench-sources.py reads the folders, and
// the switches change only what Workbench adds.
import { View, div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, terminals, theme, window } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { Filter } from "../../shared/filter.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { tilde, workbenchPath, workbenchRoot } from "../../shared/paths.js";
import { KIND, TOOLS, banner, count, isLoaded, isTool, ordered, switchAbout, switchArgs } from "./model.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Group, Item, Sources } from "./model.js" */
/** What the list is for. `tool` is "" with no agent in the terminal, and `pid` 0 for a new session. @typedef {{ tool: string, folder: string, pid: number, machine: string, name: string }} Target */

const TICK = 500;
const POLL = 10_000; // for changes of the files, as Files and Changes do

/** @param {unknown} error */
const message = (error) => (error instanceof Error ? error.message : String(error)).replace(/^workbench: /, "");

/** @param {string} command @param {string[]} args */
async function output(command, args) {
  const r = await exec(command, args, { timeout: 30_000 });
  if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "Workbench could not read the sources.");
  return r.stdout;
}

/** The session of the shown terminal. @returns {Target} */
function shownTarget() {
  const shown = shownTerminal();
  if (!shown) return { tool: "", folder: home(), pid: 0, machine: "", name: "" };
  const { pane, name } = shown, terminal = terminals().find((t) => t.address === pane.terminal);
  const program = pane.program ?? terminal?.program, tool = program && !program.shell && isTool(program.key) ? program.key : "";
  return { tool, folder: pane.cwd, pid: tool ? terminal?.foreground?.pid ?? 0 : 0, machine: pane.terminal.includes("/") ? pane.terminal.split("/")[0] : "", name };
}

/** @param {string} id @param {string} text @param {string} said @param {Record<string, Color>} t @param {boolean} [off] */
const button = (id, text, said, t, off = false) => Button.new(id).disabled(off).flex().flex_none().items_center().h(20).px(7).rounded(5).text_size(12)
  .bg(t.raised).text_color(off ? t.dim : t.foreground).tooltip(said).accessibility_label(said).focus((s) => s.bg(t.selected))
  .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))).child(text);

export default class SourcesPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "sources", lines: this.lines, back: (cx) => this.focus(cx) });
    this.opening = new Opening("sources");
    /** The tool that the user chose, until another session shows. @type {string} */
    this.chosen = "";
    /** The session of that choice. @type {string} */
    this.session = "";
    /** @type {Map<string, boolean>} */
    this.folds = new Map();
    /** The answer for `key`. @type {{ key: string, at: number, sources: Sources | null, error: string }} */
    this.result = { key: "", at: 0, sources: null, error: "" };
    this.reading = this.busy = this.closed = false;
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  close() {
    this.closed = true;
    this.handle.release();
    this.lines.release();
    this.filter.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify();
  }

  /** What the list is for: the shown session, or a new session of the tool that the user chose. @returns {Target} */
  target() {
    const shown = shownTarget(), session = JSON.stringify([shown.tool, shown.pid, shown.folder]);
    if (session !== this.session) {
      this.session = session;
      this.chosen = "";
    }
    const tool = this.chosen || shown.tool || "claude";
    return tool === shown.tool ? shown : { ...shown, tool, pid: 0 };
  }

  /** Read again if the target changed or the answer is old. @param {Context} cx */
  follow(cx) {
    if (this.reading || this.busy || window()?.visible === false || !panelShown("sources")) return;
    const target = this.target(), key = JSON.stringify(target);
    if (target.machine || key === this.result.key && Date.now() - this.result.at < POLL) return;
    this.read(target, key, cx);
  }

  /** @param {Target} target @param {string} key @param {Context} cx */
  read(target, key, cx) {
    this.reading = true;
    cx.spawn(async (cx) => {
      let sources = null, error = "";
      try {
        const { tool, folder, pid } = target;
        sources = JSON.parse(await output("python3", ["-I", `${workbenchRoot(appHome())}/bin/workbench-sources.py`, tool, folder, ...pid ? [`${pid}`] : []]));
      } catch (e) { error = message(e); }
      this.reading = false;
      if (this.closed) return;
      const old = this.result;
      this.result = { key, at: Date.now(), sources, error };
      if (old.key !== key || JSON.stringify([old.sources, old.error]) !== JSON.stringify([sources, error])) cx.notify();
    });
  }

  /** Change or build the setup, then read it again. @param {string[]} args @param {Context} cx */
  setup(args, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let failed = "";
      try { await output(workbenchPath(appHome()), args); }
      catch (e) { failed = message(e); }
      this.busy = false;
      if (this.closed) return;
      if (failed) this.result = { ...this.result, at: Date.now(), error: failed };
      else this.result.at = 0;
      this.follow(cx);
      cx.notify();
    });
  }

  /** @param {Item} item @param {Context} cx */
  open({ source }, cx) {
    cx.spawn((cx) => openFile({ path: source }, cx));
  }

  /** @param {string} id @param {string} text @param {Record<string, Color>} t @returns {Line} */
  note(id, text, t) {
    return { stops: [{ id }], draw: (chosen) => div().id(id).flex_none().px(14).py(9).text_size(12).line_height("17px").text_color(t.muted).when(chosen === id, (el) => el.bg(t.selected)).child(text) };
  }

  /** @param {Sources} sources @param {Record<string, Color>} t @returns {Line[]} */
  banner(sources, t) {
    const found = banner(sources);
    if (!found) return [];
    const { text, build } = found, id = "banner";
    /** @param {Context} cx */
    const press = (cx) => this.setup(["--setup"], cx);
    return [{
      stops: [{ id, press: build && press }],
      draw: (chosen) => h_flex().id(id).role("status").flex_none().mx(14).mb(4).px(10).py(8).gap(10).items_center().rounded(8).bg(t.raised).text_size(12).line_height("17px")
        .border_1().border_color(chosen === id ? t.accent : t.border)
        .child(div().flex_1().min_w(0).child(text))
        .when(Boolean(build), (el) => el.child(button("sources-build", this.busy ? "Building…" : build, build, t, this.busy).bg(t.selected).on_click((_e, cx) => press(cx)))),
    }];
  }

  /** With `found`, the filter decides what shows, and the group does not fold. @param {Sources} sources @param {Group} group @param {boolean} folded @param {Record<string, Color>} t @param {number} [found] @returns {Line} */
  header(sources, group, folded, t, found) {
    const id = `group-${group.id}`, filtered = found !== undefined, total = filtered ? `${found} found` : count(sources, group);
    /** @param {Context} cx */
    const press = (cx) => { this.folds.set(group.id, !folded); cx.notify(); };
    return { stops: filtered ? [] : [{ id, press }], draw: (chosen) => Button.new(id).flex().flex_none().w_full().px(14).pt(10).pb(4).gap(8).items_center()
      .tooltip(group.folder).accessibility_label(`${group.name}, ${group.shown}, ${total}, ${folded ? "folded" : "open"}`)
      .focus((s) => s.bg(t.selected)).when(chosen === id, (el) => el.bg(t.selected))
      .when(!filtered, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => press(cx)))
      .child(div().flex_none().font_medium().child(group.name))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(group.shown))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(filtered ? total : `${total} · ${folded ? "Show" : "Hide"}`)) };
  }

  /** @param {string} at the group and place of the item @param {Item} item @param {boolean} loaded @param {Record<string, Color>} t @returns {Line} */
  row(at, item, loaded, t) {
    const id = `item-${at}`, turn = `switch-${at}`, { name, kind, note, source, on = true, missing } = item, live = loaded && on && !missing;
    /** @param {Context} cx */
    const open = (cx) => this.open(item, cx), press = (/** @type {Context} */ cx) => this.setup(switchArgs(item), cx);
    const opens = kind !== "plugin" && !missing;
    const words = [`${name}, ${KIND[kind]}`, on ? "" : "Off", note, item.about, source].filter(Boolean);
    return {
      stops: [{ id, press: opens ? open : undefined }, ...item.switch ? [{ id: turn, press }] : []],
      draw: (chosen) => h_flex().role("list_item").flex_none().px(14).gap(8).items_center().when(chosen === id, (el) => el.bg(t.selected))
        .child(Button.new(id).flex().flex_1().min_w(0).py(4).gap(8).items_center().rounded(5).accessibility_label(words.join(". ")).tooltip(words.slice(1).join("\n"))
          .focus((s) => s.bg(t.selected)).when(opens, (el) => el.cursor_pointer().hover((s) => s.text_color(t.accent)).on_click((_e, cx) => open(cx)))
          .child(v_flex().flex_1().min_w(0).line_height("18px")
            .child(div().truncate().when(!live, (el) => el.text_color(t.dim)).child(name))
            .when(Boolean(note), (el) => el.child(div().text_size(12).line_height("16px").text_color(missing ? t.ansi1 : t.muted).child(note))))
          .child(div().flex_none().text_size(12).text_color(t.muted).child(KIND[kind])))
        .when(Boolean(item.switch), (el) => el.child(button(turn, on ? "On" : "Off", switchAbout(item), t, this.busy).w(34).justify_center()
          .border_1().border_color(chosen === turn ? t.accent : "#00000000").on_click((_e, cx) => press(cx)))),
    };
  }

  /** @param {Target} target @param {Record<string, Color>} t @returns {Line[]} */
  list(target, t) {
    const { key, sources, error } = this.result;
    if (target.machine) return [this.note("remote", "Sources reads only this computer. This session runs on another one.", t)];
    if (key !== JSON.stringify(target)) return [this.note("reading", "Reading…", t)];
    const failed = error ? [this.note("error", error, t)] : [];
    if (!sources) return failed;
    if (this.filter.query()) {
      const found = sources.groups.flatMap((group) => {
        const loaded = isLoaded(sources, group);
        const rows = ordered(group).flatMap((item, i) => this.filter.matches(item.name, KIND[item.kind], item.note, item.about, item.source, group.name) ? [this.row(`${group.id}-${i}-${item.name}`, item, loaded, t)] : []);
        return rows.length ? [this.header(sources, group, false, t, rows.length), ...rows] : [];
      });
      return [...failed, ...found.length ? found : [this.note("nothing", this.filter.nothing(), t)]];
    }
    return [...failed, ...this.banner(sources, t), ...sources.groups.flatMap((group) => {
      const loaded = isLoaded(sources, group), folded = this.folds.get(group.id) ?? !loaded;
      const items = folded ? [] : ordered(group).map((item, i) => this.row(`${group.id}-${i}-${item.name}`, item, loaded, t));
      return [this.header(sources, group, folded, t), ...items, ...folded || items.length ? [] : [this.note(`empty-${group.id}`, "Nothing here.", t)]];
    })];
  }

  /** @param {Target} target @param {Record<string, Color>} t */
  tools(target, t) {
    return h_flex().id("sources-tools").flex_none().mx(14).mb(8).p(2).gap(2).rounded(7).bg(t.canvas).text_size(12).line_height("18px")
      .children(TOOLS.map(({ id, name, full }) => {
        const on = id === target.tool, said = `What ${full} loads here`;
        return Button.new(`sources-${id}`).selected(on).flex().flex_1().justify_center().py(2).rounded(5).cursor_pointer().tooltip(said).accessibility_label(said)
          .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected)).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.chosen = id; this.follow(cx); cx.notify(); }).child(name);
      }));
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event, used = this.filter.key(event, this.handle.is_focused(), cx);
    if (used === "text") return;
    if (!used) {
      if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
      else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    }
    cx.stop_propagation();
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), target = checking() ? { tool: "claude", folder: "/", pid: 0, machine: "", name: "" } : this.target();
    this.opening.now(cx, (cx) => this.focus(cx));
    const { sources } = this.result, place = target.folder === home() ? "~" : tilde(target.folder, home());
    const which = sources ? [target.pid ? target.name : "New session", sources.account || "no account", place].filter(Boolean).join(" · ") : place;
    return v_flex().id("sources").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Sources").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(v_flex().flex_none().px(14).pt(10).pb(9).line_height("19px")
        .child(h_flex().justify_between().child(div().font_medium().child("Sources")).child(this.filter.button(t)))
        .child(div().id("sources-session").truncate().text_size(12).text_color(t.muted).tooltip(which).child(which)))
      .child(this.tools(target, t))
      .when(this.filter.open, (el) => el.child(this.filter.field(t)))
      .child(this.lines.draw("sources-list", this.list(target, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx));
  }
}
