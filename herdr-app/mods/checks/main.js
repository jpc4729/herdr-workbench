// The Checks panel: what was reviewed and tested in the shown session,
// what is old because of later edits, and the changed files behind it. checks.js
// has the rules, session.js the data and send.js what a click sends.
import { View, div } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, theme } from "herdr";
import { checks, isGap, lines } from "../../shared/checks.js";
import { Filter } from "../../shared/filter.js";
import { location } from "../../shared/last-terminal.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening } from "../../shared/panels.js";
import { actionButton, alarm, fileRow, files } from "../../shared/parts.js";
import { pullRow, pullUrl } from "../../shared/pr.js";
import { DRAFT, everythingPrompt, recipePrompt, retestPrompt, reviewPrompt } from "../../shared/prompts.js";
import { Recipe } from "./recipe.js";
import { sendBlock, sendPrompt } from "../../shared/send.js";
import { SessionData } from "../../shared/session.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Checks, Row, Source } from "../../shared/checks.js" */
/** `words` are what the filter looks at. A line without them shows only with no filter. @typedef {import("../../shared/lines.js").Line & { words?: string[] }} Line */
/** @import { Action } from "../../shared/parts.js" */
/** @import { Shown } from "../../shared/session.js" */

const FILES = 100; // the most of one group

/** @type {{ source: Source, name: string, folded: boolean }[]} */
const GROUPS = [
  { source: "session", name: "Changed by this session", folded: false },
  { source: "absent", name: "Edited, but no change in Git now", folded: false },
  { source: "unknown", name: "Source unknown", folded: false },
  { source: "outside", name: "Changed outside this session", folded: true },
];

/** One line with one stop. `press` is what Enter does. @param {string} id @param {() => Element} draw @param {Record<string, Color>} t @param {(cx: Context) => void} [press] @returns {Line} */
const line = (id, draw, t, press) => ({ stops: [{ id, press }], draw: (chosen) => draw().when(chosen === id, (el) => el.bg(t.selected)) });

/** @param {Row} row */
const wordsOf = ({ name, text, details }) => [name, text, ...details];

/** @param {string} id @param {string} text @param {Record<string, Color>} t */
const button = (id, text, t) => Button.new(id).flex().flex_none().items_center().h(28).px(11).rounded(7).cursor_pointer()
  .bg(t.raised).text_size(13).font_medium().accessibility_label(text).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(text);

export default class ChecksPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.session = new SessionData("checks");
    this.session.follow(cx);
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "checks", lines: this.lines, back: (cx) => this.focus(cx) });
    /** The groups that the user folded or opened. @type {Map<Source, boolean>} */
    this.folds = new Map();
    /** @type {{ version: number, checks: Checks | null }} */
    this.result = { version: -1, checks: null };
    this.opening = new Opening("checks");
    this.recipe = new Recipe();
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  async close() {
    this.handle.release();
    this.lines.release();
    this.filter.release();
    if (!this.recipe.input) return;
    this.recipe.shut();
    await localStorage.flush(); // the app can end right after this
  }

  /** @param {Context} cx */
  focus(cx) {
    if (this.recipe.input) this.recipe.input.focus();
    else this.handle.focus();
    cx.notify(); // draw the chosen row
  }

  /** The rules run once for each result. @param {Shown} shown */
  checksOf({ version, work, tree }) {
    if (this.result.version !== version) this.result = { version, checks: work && checks(work, tree, Date.now()) };
    return this.result.checks;
  }

  /** @param {Source} source @param {boolean} folded @param {Context} cx */
  fold(source, folded, cx) {
    this.folds.set(source, folded);
    cx.notify();
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (this.recipe.input) {
      if (key !== "escape") return; // the text has the keys
      this.closeRecipe(cx);
    } else {
      const used = this.filter.key(event, this.handle.is_focused(), cx);
      if (used === "text") return;
      if (!used) {
        if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
        // A button that has the keyboard itself, as after a click, presses itself.
        else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
      }
    }
    cx.stop_propagation();
  }

  // The state is in the words, and the color only repeats it.
  /** @param {Row} row @param {Record<string, Color>} t @param {Element[]} [actions] */
  row({ id, name, state, text, details }, t, actions = []) {
    return h_flex().id(`check-${id}`).role("list_item").accessibility_label([`${name}: ${text}`, ...details].join(". "))
      .flex_none().gap(12).px(14).py(9).items_center().border_t_1().border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(1).line_height("19px")
        .child(div().font_medium().child(name))
        .child(div().text_color(state === "failed" ? t.ansi1 : isGap(state) ? alarm(t) : t.muted).child(text))
        .children(details.map((detail) => div().text_size(12).line_height("17px").text_color(t.muted).child(detail))))
      .children(actions);
  }

  /** A row with buttons. Each button is its own stop, so Enter on the row starts nothing. @param {Row} row @param {(Action & { press: (cx: Context) => void })[]} actions @param {Record<string, Color>} t @returns {Line} */
  actionRow(row, actions, t) {
    const id = `check-${row.id}`, buttons = actions.map((action) => ({ ...action, id: `${row.id}-${action.id ?? "action"}` }));
    return {
      words: wordsOf(row),
      stops: [{ id }, ...buttons.map(({ id, press }) => ({ id, press }))],
      draw: (chosen) => this.row(row, t, buttons.map((action) => actionButton(action.id, action, chosen === action.id, t).on_click((_e, cx) => action.press(cx)))).when(chosen === id, (el) => el.bg(t.selected)),
    };
  }

  /** @param {Context} cx @param {boolean} [discard] */
  closeRecipe(cx, discard) {
    this.recipe.shut(discard);
    this.focus(cx);
  }

  /** The verify recipe of the repository. @param {Shown} shown @param {string} block @param {(row: Row) => Line} plain @param {Record<string, Color>} t @returns {Line} */
  recipeRow(shown, block, plain, t) {
    const { recipe } = this;
    /** @param {string} text @param {string[]} details @returns {Row} */
    const row = (text, ...details) => ({ id: "recipe", name: "Verify recipe", state: "none", text, details });
    if (!recipe.path) return plain(row("Only for sessions on this Mac"));
    if (recipe.error) return plain(row("Cannot be read", recipe.error));
    if (recipe.text === undefined) return plain(row("Reading…"));
    const exists = recipe.exists(), draft = recipe.draft() ? ["Your last edits are not saved."] : [];
    const edit = { id: "edit", button: "Edit", about: "Opens the recipe in this panel.", press: (/** @type {Context} */ cx) => { recipe.edit(); cx.notify(); } };
    if (exists) return this.actionRow(row("Saved for this repository", "Agents follow it when they try a change.", ...draft), [edit], t);
    const about = "Asks the session to write how to try a change in this repository.";
    return this.actionRow(row("None for this repository", block || about, ...draft), [edit, { button: "Write recipe", about: `${about} ${DRAFT}`, block, press: (cx) => sendPrompt(shown, recipePrompt(shown.tree.root), cx) }], t);
  }

  /** @param {Record<string, Color>} t */
  recipeEditor(t) {
    const { recipe } = this, dirty = recipe.dirty(), busy = recipe.busy ? "Saving…" : "";
    return v_flex().id("recipe-editor").flex_1().min_h(0).px(14).pb(12).gap(10)
      .child(v_flex().flex_none().gap(1).line_height("19px")
        .child(div().font_medium().child(`Verify recipe for ${recipe.name}`))
        .child(div().text_size(12).line_height("17px").text_color(t.muted).child("Agents follow it when they try a change. It stays on this Mac, outside the repository.")))
      .child(div().flex_1().min_h(0).p(10).rounded(10).bg(t.canvas).border_1().border_color(t.border)
        .child(Textarea.new(recipe.input).accessibility_label(`Verify recipe for ${recipe.name}`).size_full().text_size(13).line_height("19px").text_color(t.foreground)))
      .when(Boolean(recipe.error), (el) => el.child(div().id("recipe-error").role("status").flex_none().text_size(12).line_height("17px").text_color(alarm(t)).child(recipe.error)))
      .child(h_flex().flex_none().gap(8)
        .child(actionButton("recipe-save", { button: "Save", about: "Saves the recipe for all agents.", block: busy || (dirty ? "" : "Nothing changed."), primary: true }, false, t).on_click((_e, cx) => recipe.save(cx, (cx) => this.focus(cx))))
        .child(actionButton("recipe-close", { ...dirty ? { button: "Discard edits", about: "Closes the editor and drops your edits." } : { button: "Close", about: "Closes the editor." }, block: busy }, false, t).on_click((_e, cx) => this.closeRecipe(cx, true))));
  }

  /** The rows, with a button for what a click can start or open. @param {Shown} shown @param {Checks} result @param {Record<string, Color>} t @returns {Line[]} */
  rows(shown, result, t) {
    const { target, tree, pull } = shown;
    /** @param {Row} row */
    const plain = (row) => ({ ...line(`check-${row.id}`, () => this.row(row, t), t), words: wordsOf(row) });
    if (!tree) return result.rows.map(plain);
    const block = sendBlock(target.terminal);
    /** @param {Row} row @param {Action} action @param {string} prompt */
    const send = (row, action, prompt) => this.actionRow(row, [{ ...action, about: `${action.about} ${DRAFT}`, block, press: (cx) => sendPrompt(shown, prompt, cx) }], t);
    const open = pull.state === "open" ? pull : null, pr = pullRow(pull, tree.head);
    const one = "Starts one fresh reviewer.", test = "Runs only the test that failed.", all = "Runs only the missing or stale checks that the risks require.";
    return [
      ...result.rows.map((row) => row.id === "tests" && row.state === "failed" ? send({ ...row, details: [...row.details, block || test] }, { button: "Run again", about: test, primary: true }, retestPrompt(row.text))
        : row.id !== "review" ? plain(row) : send({ ...row, details: [...row.details, block || one] }, { button: row.ran ? "Review again" : "Review", about: one, primary: isGap(row.state) }, reviewPrompt(row.ran))),
      send({ id: "everything", name: "All checks", state: "none", text: block || all, details: block ? [] : [DRAFT] }, { button: "Check everything", about: all }, everythingPrompt(open)),
      open ? this.actionRow(pr, [{ button: "Open PR", about: "Opens the page on GitHub.", press: (cx) => cx.open_url(pullUrl(open)) }], t) : plain(pr),
      this.recipeRow(shown, block, plain, t),
    ];
  }

  /** A file of the checkout. A press opens it. @param {Shown} shown @param {Checks["files"][number]} file @param {Record<string, Color>} t @returns {Line} */
  file({ target, tree }, file, t) {
    const id = `file-${file.path}`;
    /** @param {Context} cx */
    const press = (cx) => { cx.spawn((cx) => openFile({ path: `${tree.root}/${file.path}`, on: target.machine || null, space: location().space, preview: true }, cx)); };
    return line(id, () => fileRow(id, file, t).role("button").cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx)), t, press);
  }

  /** @param {typeof GROUPS[number]} group @param {number} count @param {boolean} folded @param {Record<string, Color>} t */
  group({ source, name }, count, folded, t) {
    /** @param {Context} cx */
    const press = (cx) => this.fold(source, !folded, cx), id = `files-${source}`;
    return line(id, () => Button.new(id).flex().flex_none().w_full().px(14).pt(10).pb(3).gap(8).items_center().cursor_pointer()
      .text_size(12).text_color(t.muted).accessibility_label(`${name}, ${files(count)}, ${folded ? "folded" : "open"}`)
      .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => press(cx))
      .child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().child(`${count.toLocaleString("en")} · ${folded ? "Show" : "Hide"}`)), t, press);
  }

  /** @param {string} id @param {string} text @param {Record<string, Color>} t */
  note(id, text, t) {
    return line(id, () => div().flex_none().px(14).py(9).text_size(12).line_height("17px").text_color(t.muted).child(text), t);
  }

  /** @param {Shown} shown @param {Checks | null} result @param {Record<string, Color>} t @returns {Line[]} */
  list(shown, result, t) {
    const { target, work } = shown;
    if (!target) return [this.note("no-agent", "The terminal of this space has no agent. Checks shows a Claude Code or Codex session.", t)];
    if (!result) return [this.note("reading", "Reading the session…", t)];
    if (this.filter.query()) return this.found(shown, result, t);
    const items = this.rows(shown, result, t);
    if (work.status !== "ok") {
      /** @param {Context} cx */
      const press = (cx) => this.session.retry(cx);
      items.push(line("retry", () => h_flex().flex_none().px(14).py(9).child(button("checks-retry", "Try again", t).on_click((_e, cx) => press(cx))), t, press));
    }
    for (const { path, files: count } of result.elsewhere) items.push(this.note(`elsewhere-${path}`, `This session also edited ${files(count)} in ${path.split("/").pop()}. Checks does not compare them.`, t));
    for (const group of GROUPS) {
      const found = result.files.filter(({ source }) => source === group.source);
      if (!found.length) continue;
      const folded = this.folds.get(group.source) ?? group.folded;
      items.push(this.group(group, found.length, folded, t));
      if (folded) continue;
      items.push(...this.files(shown, group, found, t));
    }
    return items;
  }

  /** @param {Shown} shown @param {typeof GROUPS[number]} group @param {Checks["files"]} found @param {Record<string, Color>} t @returns {Line[]} */
  files(shown, group, found, t) {
    return [...found.slice(0, FILES).map((file) => this.file(shown, file, t)), ...found.length > FILES ? [this.note(`more-${group.source}`, `And ${files(found.length - FILES)} more.`, t)] : []];
  }

  /** What the filter leaves, also in the groups that are folded. @param {Shown} shown @param {Checks} result @param {Record<string, Color>} t @returns {Line[]} */
  found(shown, result, t) {
    const rows = this.rows(shown, result, t).filter(({ words }) => words && this.filter.matches(...words));
    const groups = GROUPS.flatMap((group) => {
      const found = result.files.filter(({ source, path }) => source === group.source && this.filter.matches(path));
      return found.length ? [{ ...this.note(`files-${group.source}`, `${group.name} · ${files(found.length)}`, t), stops: [] }, ...this.files(shown, group, found, t)] : [];
    });
    const all = [...rows, ...groups];
    return all.length ? all : [this.note("nothing", this.filter.nothing(), t)];
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), shown = this.session.now(cx), result = this.checksOf(shown);
    this.opening.now(cx, (cx) => this.focus(cx));
    this.recipe.follow(shown, cx);
    const about = shown.work?.status !== "ok" || !shown.tree ? "" : result.count ? `${files(result.count)}, ${lines(result)}` : "No changed files";
    return v_flex().id("checks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Checks").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(v_flex().flex_none().px(14).pt(10).pb(9).line_height("19px")
        .child(h_flex().gap(8)
          .child(div().flex_none().font_medium().child("Checks"))
          .child(div().id("checks-about").flex_1().min_w(0).truncate().text_color(t.muted).child(about))
          .when(!this.recipe.input, (el) => el.child(this.filter.button(t))))
        .when(Boolean(shown.target), (el) => el.child(div().id("checks-session").truncate().text_size(12).text_color(t.muted).tooltip(shown.target.name).child(shown.target.name))))
      .when(this.filter.open && !this.recipe.input, (el) => el.child(this.filter.field(t)))
      .child(this.recipe.input ? this.recipeEditor(t) : this.lines.draw("checks-list", this.list(shown, result, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx));
  }
}
