// The Rules & skills panel: which rules, skills, roles and plugins the shown session loads,
// and from which folder each one comes. workbench-sources.py reads the folders, and
// the switches change only what Workbench adds. recipe.js has the verify recipe of the repository.
import { View, div } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, settings, terminals, theme, window } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { Filter } from "../../shared/filter.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { helperPath, tilde, workbenchPath } from "../../shared/paths.js";
import { KIND, POLL, TOOLS, banner, count, isLoaded, isTool, message, ordered, switchAbout, switchArgs } from "./model.js";
import { Recipe } from "./recipe.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Group, Item, Sources } from "./model.js" */
/** What the list is for. `tool` is "" with no agent in the terminal, and `pid` 0 for a new session. @typedef {{ tool: string, folder: string, pid: number, machine: string, name: string }} Target */

const TICK = 500;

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

/** A button of the editor. `block` says why it is off. @param {string} id @param {{ text: string, about: string, block: string, primary?: boolean }} action @param {Record<string, Color>} t */
function editorButton(id, { text, about, block, primary }, t) {
  const [back, ink] = block ? [t.raised, t.dim] : primary ? [t.accent, t.accent_foreground] : [t.raised, t.foreground];
  return Button.new(id).disabled(Boolean(block)).flex().flex_none().items_center().h(28).px(10).rounded(7).border_1().border_color(back === t.accent ? back : t.border)
    .bg(back).text_color(ink).font_medium().tooltip(block || about).accessibility_label(`${text}. ${block || about}`)
    .focus((s) => s.border_color(t.foreground)).when(!block, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88))).child(text);
}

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
    this.recipe = new Recipe();
    this.reading = this.busy = this.closed = false;
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  async close() {
    this.closed = true;
    this.handle.release();
    this.lines.release();
    this.filter.release();
    if (!this.recipe.input) return this.recipe.release();
    this.recipe.shut();
    await localStorage.flush(); // the app can end right after this
  }

  /** @param {Context} cx */
  focus(cx) {
    if (this.recipe.input) this.recipe.input.focus();
    else this.handle.focus();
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
    if (window()?.visible === false || !panelShown("sources")) return;
    const target = this.target(), key = JSON.stringify(target);
    this.recipe.follow(target.machine ? "" : target.folder, cx);
    if (this.reading || this.busy) return;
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
        sources = JSON.parse(await output("python3", ["-I", helperPath(appHome(), "sources"), tool, folder, ...pid ? [`${pid}`] : []]));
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

  /** @param {Context} cx @param {boolean} [discard] */
  closeRecipe(cx, discard) {
    this.recipe.shut(discard);
    this.recipeClosed(cx);
  }

  /** The shown folder can be another one since the edit started. @param {Context} cx */
  recipeClosed(cx) {
    this.follow(cx);
    this.focus(cx);
  }

  /** The state of the recipe in words, and if the user can edit it. @param {string} folder @returns {{ text: string, details: string[], edit?: boolean }} */
  recipeWords(folder) {
    const { recipe } = this;
    if (recipe.folder === folder && recipe.error) return { text: "Cannot be read", details: [recipe.error] };
    if (recipe.folder !== folder || recipe.text === undefined) return { text: "Reading…", details: [] };
    if (!recipe.path) return { text: "Only for a folder in a Git repository", details: [] };
    const [text, about] = recipe.exists() ? ["Saved for this repository", "Agents follow it when they try a change."]
      : ["None for this repository", "Ask a session for one, such as “write a verify recipe”."];
    return { text, details: [about, ...recipe.draft() ? ["Your last edits are not saved."] : []], edit: true };
  }

  /** The verify recipe of the repository, if the filter does not hide it. @param {Target} target @param {Record<string, Color>} t @returns {Line[]} */
  recipeRow(target, t) {
    const id = "recipe", turn = "recipe-edit", name = "Verify recipe", { text, details, edit } = this.recipeWords(target.folder);
    if (!this.filter.matches(name, text, ...details)) return [];
    /** @param {Context} cx */
    const press = (cx) => { this.recipe.edit(); cx.notify(); };
    return [{
      stops: [{ id }, ...edit ? [{ id: turn, press }] : []],
      draw: (chosen) => h_flex().id(id).role("list_item").accessibility_label([`${name}: ${text}`, ...details].join(". ")).flex_none().px(14).py(6).gap(8).items_center().when(chosen === id, (el) => el.bg(t.selected))
        .child(v_flex().flex_1().min_w(0).line_height("18px")
          .child(div().font_medium().child(name))
          .children([text, ...details].map((line) => div().text_size(12).line_height("16px").text_color(t.muted).child(line))))
        .when(Boolean(edit), (el) => el.child(button(turn, "Edit", "Edit the verify recipe in this panel", t)
          .border_1().border_color(chosen === turn ? t.accent : "#00000000").on_click((_e, cx) => press(cx)))),
    }];
  }

  /** @param {Record<string, Color>} t */
  recipeEditor(t) {
    const { recipe } = this, dirty = recipe.dirty(), busy = recipe.busy ? "Saving…" : "", title = `Verify recipe for ${recipe.name}`;
    const close = dirty ? { text: "Discard edits", about: "Closes the editor and drops your edits." } : { text: "Close", about: "Closes the editor." };
    return v_flex().id("recipe-editor").flex_1().min_h(0).px(14).pb(12).gap(10)
      .child(v_flex().flex_none().gap(1).line_height("19px")
        .child(div().font_medium().child(title))
        .child(div().text_size(12).line_height("17px").text_color(t.muted).child("Agents follow it when they try a change. It stays on this Mac, outside the repository.")))
      .child(div().flex_1().min_h(0).p(10).rounded(10).bg(t.canvas).border_1().border_color(t.border)
        .child(Textarea.new(recipe.input).accessibility_label(title).size_full().text_size(13).line_height("19px").text_color(t.foreground)))
      // The yellow of a dark theme is as bright as a warning.
      .when(Boolean(recipe.error), (el) => el.child(div().id("recipe-error").role("status").flex_none().text_size(12).line_height("17px").text_color(settings().dark ? "#E0B264" : t.ansi3).child(recipe.error)))
      .child(h_flex().flex_none().gap(8)
        .child(editorButton("recipe-save", { text: "Save", about: "Saves the recipe for all agents.", block: busy || (dirty ? "" : "Nothing changed."), primary: true }, t).on_click((_e, cx) => recipe.save(cx, (cx) => this.recipeClosed(cx))))
        .child(editorButton("recipe-close", { ...close, block: busy }, t).on_click((_e, cx) => this.closeRecipe(cx, true))));
  }

  /** @param {Target} target @param {Record<string, Color>} t @returns {Line[]} */
  list(target, t) {
    const { key, sources, error } = this.result;
    if (target.machine) return [this.note("remote", "This panel reads only this computer. This session runs on another one.", t)];
    const recipe = this.recipeRow(target, t);
    if (key !== JSON.stringify(target)) return [this.note("reading", "Reading…", t), ...recipe];
    const failed = error ? [this.note("error", error, t)] : [];
    if (!sources) return [...failed, ...recipe];
    if (this.filter.query()) {
      const found = sources.groups.flatMap((group) => {
        const loaded = isLoaded(sources, group);
        const rows = ordered(group).flatMap((item, i) => this.filter.matches(item.name, KIND[item.kind], item.note, item.about, item.source, group.name) ? [this.row(`${group.id}-${i}-${item.name}`, item, loaded, t)] : []);
        return rows.length ? [this.header(sources, group, false, t, rows.length), ...rows] : [];
      });
      return [...failed, ...recipe, ...recipe.length || found.length ? found : [this.note("nothing", this.filter.nothing(), t)]];
    }
    return [...failed, ...this.banner(sources, t), ...recipe, ...sources.groups.flatMap((group) => {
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
    const { key } = event;
    if (this.recipe.input) {
      if (key !== "escape") return; // the text has the keys
      this.closeRecipe(cx);
      return cx.stop_propagation();
    }
    const used = this.filter.key(event, this.handle.is_focused(), cx);
    if (used === "text") return;
    if (!used) {
      if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
      else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    }
    cx.stop_propagation();
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), editing = Boolean(this.recipe.input), target = checking() ? { tool: "claude", folder: "/", pid: 0, machine: "", name: "" } : this.target();
    this.opening.now(cx, (cx) => this.focus(cx));
    const { sources } = this.result, place = target.folder === home() ? "~" : tilde(target.folder, home());
    const which = sources ? [target.pid ? target.name : "New session", sources.account || "no account", place].filter(Boolean).join(" · ") : place;
    return v_flex().id("sources").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Rules & skills").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(v_flex().flex_none().px(14).pt(10).pb(9).line_height("19px")
        .child(h_flex().justify_between().child(div().font_medium().child("Rules & skills")).when(!editing, (el) => el.child(this.filter.button(t))))
        .child(div().id("sources-session").truncate().text_size(12).text_color(t.muted).tooltip(which).child(which)))
      .when(!editing, (el) => el.child(this.tools(target, t)))
      .when(this.filter.open && !editing, (el) => el.child(this.filter.field(t)))
      .child(editing ? this.recipeEditor(t) : this.lines.draw("sources-list", this.list(target, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx));
  }
}
