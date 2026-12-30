// The Rules & skills panel: which rules, skills, roles and plugins the shown session loads,
// and from which folder each one comes. workbench-sources.py reads the folders, and
// the switches change only what Workbench adds. recipe.js has the verify recipe of the repository.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, terminals, theme, window } from "herdr";
import { helperPath, tilde, workbenchPath } from "../../shared/paths.js";
import { shownTerminal } from "../../shared/sessions/last-terminal.js";
import { Filter } from "../../shared/ui/filter.js";
import { Lines } from "../../shared/ui/lines.js";
import { PAD, TEXT } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/panel.js";
import { stateLine, tryAgain } from "../../shared/ui/state.js";
import { viewTabs } from "../../shared/ui/tabs.js";
import { openFile } from "../../shared/window/open.js";
import { Opening, panelShown } from "../../shared/window/panels.js";
import { POLL, TOOLS, isLoaded, isTool, kindOf, message, ordered, switchArgs } from "./model.js";
import { discardCommand, recipePage } from "./recipe-page.js";
import { Recipe } from "./recipe.js";
import { INSET, bannerLines, groupLine, itemLine, recipeLine } from "./rows.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Sources } from "./model.js" */
/** @import { View as Rows } from "./rows.js" */
/** What the list is for. `tool` is "" with no agent in the terminal, and `pid` 0 for a new session. @typedef {{ tool: string, folder: string, pid: number, machine: string, name: string }} Target */
/** The last answer for `key`. `failed` says what did not work, and `why` the reason. @typedef {{ key: string, at: number, sources: Sources | null, failed: string, why: string }} Result */

const TICK = 500;
const CANNOT_READ = "Cannot read the rules and skills";

/** @param {string} command @param {string[]} args */
async function output(command, args) {
  const r = await exec(command, args, { timeout: 30_000 });
  if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "The program ended with an error and gave no reason.");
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

export default class SourcesPanel extends View {
  /** The tool that the user chose, until another session shows. */
  chosen = "";
  /** The session of that choice. */
  session = "";
  /** The groups that the user opened or closed. @type {Map<string, boolean>} */
  folds = new Map();
  /** @type {Result} */
  result = { key: "", at: 0, sources: null, failed: "", why: "" };
  recipe = new Recipe();
  reading = false;
  busy = false;
  closed = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.toolsHandle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "rules and skills", lines: this.lines, back: (cx) => this.focus(cx) });
    this.opening = new Opening("sources");
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus(cx);
        else if (this.recipe.input && command === discardCommand(this.recipe)) this.closeRecipe(cx, true);
      }
    });
  }

  async close() {
    this.closed = true;
    this.handle.release();
    this.toolsHandle.release();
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

  // ---- What the list is for ----------------------------------------------------

  /** The shown session, or a new session of the tool that the user chose. @returns {Target} */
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
  read({ tool, folder, pid }, key, cx) {
    this.reading = true;
    cx.spawn(async (cx) => {
      /** @type {Sources | null} */
      let sources = null, why = "";
      try { sources = JSON.parse(await output("python3", ["-I", helperPath(appHome(), "sources"), tool, folder, ...pid ? [`${pid}`] : []])); }
      catch (e) { why = message(e); }
      this.reading = false;
      if (this.closed) return;
      const { at: _, ...old } = this.result, found = { key, sources, failed: why && CANNOT_READ, why };
      this.result = { ...found, at: Date.now() };
      if (JSON.stringify(old) !== JSON.stringify(found)) cx.notify();
    });
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.handle.focus(); // the button can go away, and GPUI would drop the keyboard
    this.result = { ...this.result, key: "", at: 0 };
    this.recipe.readAt = 0;
    this.follow(cx);
    cx.notify();
  }

  /** Change or build the setup, then read it again. @param {string[]} args @param {string} failed @param {Context} cx */
  setup(args, failed, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let why = "";
      try { await output(workbenchPath(appHome()), args); }
      catch (e) { why = message(e); }
      this.busy = false;
      if (this.closed) return;
      if (why) this.result = { ...this.result, at: Date.now(), failed, why };
      else this.result.at = 0;
      this.follow(cx);
      cx.notify();
    });
  }

  // ---- The verify recipe -------------------------------------------------------

  /** The edits stay for the next time, unless `discard`. @param {Context} cx @param {boolean} [discard] */
  closeRecipe(cx, discard) {
    this.recipe.shut(discard);
    this.recipeClosed(cx);
  }

  /** The shown folder can be another one since the edit started. @param {Context} cx */
  recipeClosed(cx) {
    this.follow(cx);
    this.focus(cx);
  }

  /** @param {Context} cx */
  editRecipe(cx) {
    this.recipe.edit();
    cx.notify();
  }

  // ---- The panel ---------------------------------------------------------------

  /** What the lines need of the panel. @returns {Rows} */
  rows() {
    return {
      busy: this.busy, build: (cx) => this.setup(["--setup"], "Cannot build the setup", cx),
      fold: ({ id }, folded, cx) => { this.folds.set(id, folded); cx.notify(); },
      open: ({ source }, cx) => cx.spawn((cx) => openFile({ path: source }, cx)),
      turn: (item, cx) => this.setup(switchArgs(item), `Cannot turn ${item.name} ${item.on ? "off" : "on"}`, cx),
    };
  }

  /** @param {Rows} rows @param {Sources} sources @param {Theme} t @returns {Line[]} */
  groups(rows, sources, t) {
    const { filter } = this, filtered = Boolean(filter.query());
    return sources.groups.flatMap((group) => {
      const loaded = isLoaded(sources, group), folded = !filtered && (this.folds.get(group.id) ?? !loaded);
      const items = folded ? [] : ordered(group).flatMap((item, i) =>
        filter.matches(item.name, kindOf(item), item.note, item.about, item.source, group.name) ? [itemLine(rows, `${group.id}-${i}-${item.name}`, item, loaded, t)] : []);
      if (filtered) return items.length ? [groupLine(rows, sources, group, false, t, items.length), ...items] : [];
      return [groupLine(rows, sources, group, folded, t), ...items, ...folded || items.length ? [] : [stateLine({ title: "Nothing here" }, t, INSET)]];
    });
  }

  /** @param {Target} target @param {Theme} t @returns {Line[]} */
  list(target, t) {
    const { key, sources, failed, why } = this.result, { filter, recipe } = this, known = key === JSON.stringify(target);
    if (target.machine) return [stateLine({ title: `This session runs on ${target.machine}`, text: "Rules & skills reads only the folders of this computer." }, t)];
    const state = recipe.state(target.folder, known ? why : ""), recipeLines = filter.matches("Verify recipe", state.title, ...state.details) ? [recipeLine(state, (cx) => this.editRecipe(cx), t)] : [];
    if (!known) return [stateLine({ title: "Loading rules and skills…", kind: "loading" }, t), ...recipeLines];
    const action = failed === CANNOT_READ ? tryAgain("Read the rules and skills again", (cx) => this.readAgain(cx)) : undefined;
    const error = failed ? [stateLine({ title: failed, text: why, kind: "failed", action }, t)] : [];
    if (!sources) return [...error, ...recipeLines];
    const rows = this.rows(), groups = this.groups(rows, sources, t);
    if (!filter.query()) return [...error, ...bannerLines(rows, sources, t), ...recipeLines, ...groups];
    return [...error, ...recipeLines, ...recipeLines.length || groups.length ? groups : [stateLine({ title: filter.nothing() }, t)]];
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

  /** The list, with the tools above it. @param {Target} target @param {Theme} t @param {Context} cx @returns {Element[]} */
  loaded(target, t, cx) {
    const { sources } = this.result, place = target.folder === home() ? "~" : tilde(target.folder, home());
    const which = sources ? [target.pid ? target.name : "New session", sources.account || "no account", place].filter(Boolean).join(" · ") : place;
    /** @type {[string, string][]} */
    const options = TOOLS.map(({ id, name }) => [id, name]);
    return [
      div().id("sources-session").flex_none().px(PAD).pb(8).truncate().line_height("18px").text_color(t.muted).tooltip(which).child(which),
      div().flex_none().px(PAD - 3).pb(4).child(viewTabs({
        id: "sources-tools", label: "What each tool loads here", options, current: target.tool, handle: this.toolsHandle,
        choose: (tool, cx) => {
          this.chosen = tool;
          this.follow(cx);
          cx.notify();
        },
      }, t)),
      ...this.filter.open ? [this.filter.field(t)] : [],
      this.lines.draw("sources-list", this.list(target, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx),
    ];
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { recipe } = this;
    this.opening.now(cx, (cx) => this.focus(cx));
    const target = checking() ? { tool: "claude", folder: "/", pid: 0, machine: "", name: "" } : this.target();
    const root = v_flex().id("sources").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Rules & skills").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx));
    if (!recipe.input) return root.child(panelHeader("Rules & skills", t, { controls: [this.filter.button(t)] })).children(this.loaded(target, t, cx));
    return root.child(panelHeader("Verify recipe", t, { back: { about: "Back to Rules & skills. Your edits stay", press: (cx) => this.closeRecipe(cx) } })).child(recipePage(recipe, (cx) => this.recipeClosed(cx), t));
  }
}
