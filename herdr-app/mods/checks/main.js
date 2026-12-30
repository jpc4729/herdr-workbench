// The Checks panel, the summary of the shown session in one list: what was reviewed
// and tested and is old because of later edits, what the agent claims, the changed
// files and the steps. checks.js has the rules, session.js the data and send.js what
// a click sends. A second copy of this mod is the dialog in viewer.js.
import { View, div } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import { checking, home, nextCommand, props, run, theme } from "herdr";
import { Activity } from "./activity.js";
import { checks, isGap, lines } from "../../shared/checks.js";
import { ClaimRows, claimsOf } from "./claims.js";
import { Filter } from "../../shared/filter.js";
import { location } from "../../shared/last-terminal.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { actionButton, alarm, fileRow, files } from "./parts.js";
import { pullRow, pullUrl } from "../../shared/pr.js";
import { DRAFT, PROOF_PROMPT, everythingPrompt, recipePrompt, retestPrompt, reviewPrompt } from "./prompts.js";
import { Recipe } from "./recipe.js";
import { recordOf, recordVersion } from "./record.js";
import { sendBlock, sendPrompt } from "./send.js";
import { SessionData } from "../../shared/session.js";
import { SavedSets, saidOf } from "./sets.js";
import { visible } from "./steps.js";
import { Frames, counted, folder, heading, line, noteLine } from "./ui.js";
import { Viewer } from "./viewer.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Checks, Edited, Row, Source } from "../../shared/checks.js" */
/** @import { Claims } from "./claims.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Large, Line } from "./ui.js" */
/** @import { Action } from "./parts.js" */
/** @import { Shown } from "../../shared/session.js" */

const FILES = 100; // the most of one group
const LONG = 20; // more files of an unknown source than this start folded, so that the activity is not far below

/** `path` is absolute, and `name` what the row says. @typedef {{ id: string, path: string, name: string, added: number | null, removed: number | null }} ShownFile */
/** @typedef {{ id: Source | "elsewhere", name: string, folded: boolean }} Group */

/** @type {Group[]} */
const GROUPS = [
  { id: "session", name: "By this session", folded: false },
  { id: "absent", name: "Edited, but no change in Git now", folded: false },
  { id: "unknown", name: "Source unknown", folded: false },
  { id: "outside", name: "Outside this session", folded: true },
];
/** Of the edits that the results leave out, because they are in another checkout. @type {Group} */
const ELSEWHERE = { id: "elsewhere", name: "In other folders, not part of the results", folded: false };

/** @param {Row} row */
const wordsOf = ({ name, text, details }) => [name, text, ...details];

/** @param {Edited} file */
function nameOf({ path, checkout }) {
  if (checkout) return `${checkout.slice(checkout.lastIndexOf("/") + 1)}${path.slice(checkout.length)}`;
  return path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path;
}

/** @param {string} id @param {string} text @param {Record<string, Color>} t */
const button = (id, text, t) => Button.new(id).flex().flex_none().items_center().h(28).px(11).rounded(7).cursor_pointer()
  .bg(t.raised).text_size(13).font_medium().accessibility_label(text).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(text);

export default class ChecksPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.session = new SessionData("checks");
    this.session.follow(cx);
    this.handle = cx.focus_handle();
    this.frames = new Frames();
    /** What the dialog shows, or null in the panel. @type {Large | null} */
    const large = props()?.show ? props() : null;
    this.viewer = large && new Viewer(large);
    this.saved = new SavedSets(large ? () => true : () => panelShown("checks"));
    this.lines = new Lines();
    this.filter = new Filter({ name: "claims, files and steps", lines: this.lines, back: (cx) => this.focus(cx) });
    /** The groups that the user folded or opened. @type {Map<Group["id"], boolean>} */
    this.folds = new Map();
    /** @type {{ version: number, checks: Checks | null }} */
    this.result = { version: -1, checks: null };
    /** The claims in words, once for each change of the data. @type {{ key: string, claims: Claims | null }} */
    this.said = { key: "", claims: null };
    this.claims = new ClaimRows((step, cx) => {
      this.activity.show(step, cx);
      this.focus(cx);
    });
    this.activity = new Activity(this.lines, this.filter);
    this.opening = new Opening("checks");
    this.recipe = new Recipe();
    if (checking()) return;
    if (large) return this.handle.focus();
    cx.spawn(async (cx) => {
      for (;;) if (["focus", "back"].includes(await nextCommand())) this.focus(cx);
    });
  }

  async close() {
    if (this.viewer) run("workbench-checks.back"); // the panel gets the keyboard back, also after Esc
    this.viewer?.release();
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

  /** @param {Shown} shown @param {StepRecord | null} record @param {Context} cx */
  claimsOf(shown, record, cx) {
    const saved = this.saved.now(cx), key = `${shown.version}/${saved.version}/${recordVersion()}`;
    if (this.said.key !== key) this.said = { key, claims: claimsOf(saidOf(saved, shown), Date.now(), record) };
    return this.said.claims;
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (this.viewer) {
      if (!this.viewer.key(key, cx)) return;
    } else if (this.recipe.input) {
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
  /** @param {Row} row @param {Record<string, Color>} t @param {Element[]} [actions] @param {boolean} [chosen] its background is too bright for red text */
  row({ id, name, state, text, details }, t, actions = [], chosen = false) {
    return h_flex().id(`check-${id}`).role("list_item").accessibility_label([`${name}: ${text}`, ...details].join(". "))
      .flex_none().gap(12).px(14).py(9).items_center().border_t_1().border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(1).line_height("19px")
        .child(div().font_medium().child(name))
        .child(div().text_color(state === "failed" ? chosen ? t.foreground : t.ansi9 : isGap(state) ? alarm(t) : t.muted).child(text))
        .children(details.map((detail) => div().text_size(12).line_height("17px").text_color(t.muted).child(detail))))
      .children(actions).when(chosen, (el) => el.bg(t.selected));
  }

  /** A row with buttons. Each button is its own stop, so Enter on the row starts nothing. @param {Row} row @param {(Action & { press: (cx: Context) => void })[]} actions @param {Record<string, Color>} t @returns {Line} */
  actionRow(row, actions, t) {
    const id = `check-${row.id}`, buttons = actions.map((action) => ({ ...action, id: `${row.id}-${action.id ?? "action"}` }));
    return {
      words: wordsOf(row),
      stops: [{ id }, ...buttons.map(({ id, press }) => ({ id, press }))],
      draw: (chosen) => this.row(row, t, buttons.map((action) => actionButton(action.id, action, chosen === action.id, t).on_click((_e, cx) => action.press(cx))), chosen === id),
    };
  }

  /** @param {Context} cx @param {boolean} [discard] */
  closeRecipe(cx, discard) {
    this.recipe.shut(discard);
    this.focus(cx);
  }

  /** The verify recipe of the repository. @param {Shown} shown @param {string} block @param {Record<string, Color>} t @returns {Line} */
  recipeRow(shown, block, t) {
    const { recipe } = this;
    /** @param {Row} row */
    const plain = (row) => this.plainRow(row, t);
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

  /** @param {Row} row @param {Record<string, Color>} t @returns {Line} */
  plainRow(row, t) {
    return { ...line(`check-${row.id}`, () => this.row(row, t), t), words: wordsOf(row) };
  }

  /** What stands in place of the claims. @param {Shown} shown @param {string} why @param {string} block @param {Record<string, Color>} t @returns {Line} */
  noClaims(shown, why, block, t) {
    const about = "Asks the session to save what it claims, each with its evidence.";
    /** @type {Row} */
    const row = { id: "claims", name: "Claims", state: "none", text: why || "None yet", details: why ? [] : [block || about] };
    return why ? this.plainRow(row, t) : this.actionRow(row, [{ button: "Save proof", about: `${about} ${DRAFT}`, block, press: (cx) => sendPrompt(shown, PROOF_PROMPT, cx) }], t);
  }

  /** The results, with a button for what a click can start or open. @param {Shown} shown @param {Checks} result @param {string} block @param {Record<string, Color>} t @returns {Line[]} */
  rows(shown, result, block, t) {
    const { tree, pull } = shown;
    /** @param {Row} row */
    const plain = (row) => this.plainRow(row, t);
    if (!tree) return result.rows.map(plain);
    /** @param {Row} row @param {Action} action @param {string} prompt */
    const send = (row, action, prompt) => this.sendRow(shown, row, action, prompt, block, t);
    const open = pull.state === "open" ? pull : null, pr = pullRow(pull, tree.head);
    const one = "Starts one fresh reviewer.", test = "Runs only the test that failed.";
    return [
      ...result.rows.map((row) => row.id === "tests" && row.state === "failed" ? send({ ...row, details: [...row.details, block || test] }, { button: "Run again", about: test, primary: true }, retestPrompt(row.text))
        : row.id !== "review" ? plain(row) : send({ ...row, details: [...row.details, block || one] }, { button: row.ran ? "Review again" : "Review", about: one, primary: isGap(row.state) }, reviewPrompt(row.ran))),
      open ? this.actionRow(pr, [{ button: "Open PR", about: "Opens the page on GitHub.", press: (cx) => cx.open_url(pullUrl(open)) }], t) : plain(pr),
    ];
  }

  /** @param {Shown} shown @param {string} block @param {Record<string, Color>} t */
  everythingRow(shown, block, t) {
    const all = "Runs only the missing or stale checks that the risks require.", { pull } = shown;
    return this.sendRow(shown, { id: "everything", name: "All checks", state: "none", text: block || all, details: block ? [] : [DRAFT] }, { button: "Check everything", about: all }, everythingPrompt(pull?.state === "open" ? pull : null), block, t);
  }

  /** A row whose button sends a prompt. @param {Shown} shown @param {Row} row @param {Action} action @param {string} prompt @param {string} block @param {Record<string, Color>} t */
  sendRow(shown, row, action, prompt, block, t) {
    return this.actionRow(row, [{ ...action, about: `${action.about} ${DRAFT}`, block, press: (cx) => sendPrompt(shown, prompt, cx) }], t);
  }

  /** A changed file. A press opens it. @param {Shown} shown @param {ShownFile} file @param {Record<string, Color>} t @returns {Line} */
  file({ target }, { id, path, name, added, removed }, t) {
    /** @param {Context} cx */
    const press = (cx) => { cx.spawn((cx) => openFile({ path, on: target.machine || null, space: location().space, preview: true }, cx)); };
    return { height: 24, ...line(id, () => fileRow(id, { path: visible(name), added, removed }, t).role("button").cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx)), t, press) };
  }

  /** The changed files in their groups. While the filter has words, it decides what shows. @param {Shown} shown @param {Checks} result @param {boolean} filtered @param {Record<string, Color>} t @returns {Line[]} */
  files(shown, { files: changed, elsewhere }, filtered, t) {
    const { tree, work } = shown, cut = work?.status === "ok" ? work.cut.files : 0;
    /** @type {(Group & { files: ShownFile[] })[]} */
    const all = [
      ...GROUPS.map((group) => ({ ...group, files: changed.filter(({ source }) => source === group.id).map(({ path, added, removed }) => ({ id: `file-${path}`, path: `${tree.root}/${path}`, name: path, added, removed })) })),
      { ...tree ? ELSEWHERE : { ...ELSEWHERE, name: "By this session" }, files: elsewhere.map((file) => ({ id: `file-${file.path}`, path: file.path, name: nameOf(file), added: file.added, removed: file.removed })) },
    ];
    const lines = all.flatMap(({ id, name, folded: first, files: every }) => {
      const found = filtered ? every.filter(({ name }) => this.filter.matches(name)) : every, folded = !filtered && (this.folds.get(id) ?? (first || id === "unknown" && every.length > LONG));
      if (!found.length) return [];
      return [
        filtered ? { height: 26, draw: () => div().id(`files-${id}`).h(26).px(14).pt(5).text_size(12).text_color(t.muted).truncate().child(`${name} · ${files(found.length)}`) }
          : folder(`files-${id}`, name, found.length, files(found.length), folded, (cx) => { this.folds.set(id, !folded); cx.notify(); }, t),
        ...folded ? [] : found.slice(0, FILES).map((file) => this.file(shown, file, t)),
        ...!folded && found.length > FILES ? [noteLine(`more-${id}`, `And ${files(found.length - FILES)} more.`, t)] : [],
      ];
    });
    const left = cut && !filtered ? [noteLine("files-cut", `${counted(cut, "edited file")} more, with no space in the reply.`, t)] : [];
    return lines.length || left.length ? [heading("files", "Changed files", "", t), ...lines, ...left] : [];
  }

  /** All that the panel shows of the session. @param {Shown} shown @param {Checks | null} result @param {Record<string, Color>} t @param {Context} cx @returns {Line[]} */
  list(shown, result, t, cx) {
    const { target, tree, work } = shown;
    if (!target) return [noteLine("no-agent", "The terminal of this space has no agent. Checks shows a Claude Code or Codex session.", t)];
    if (!result) return [noteLine("reading", "Reading the session…", t)];
    const block = sendBlock(target.terminal), filtered = Boolean(this.filter.query()), rows = this.rows(shown, result, block, t);
    /** @param {Line[]} lines */
    const fitting = (lines) => filtered ? lines.filter(({ words }) => words && this.filter.matches(...words)) : lines;
    if (work.status !== "ok") {
      /** @param {Context} cx */
      const press = (cx) => this.session.retry(cx);
      rows.push(line("retry", () => h_flex().flex_none().px(14).py(9).child(button("checks-retry", "Try again", t).on_click((_e, cx) => press(cx))), t, press));
      return this.orNothing(fitting(rows), t);
    }
    const record = recordOf(work, target.machine), map = this.activity.read(shown, record, this.frames.time, cx), claims = this.claimsOf(shown, record, cx);
    const found = [
      ...fitting(rows),
      ...this.claims.lines(claims, shown, block, filtered ? (words) => this.filter.matches(...words) : null, t),
      ...this.files(shown, result, filtered, t),
      ...map ? this.activity.list(map, t) : filtered ? [] : [heading("activity", "Activity", "Reading the session…", t)],
      // What the panel offers is below what the session did.
      ...fitting([...claims.claims.length ? [] : [this.noClaims(shown, claims.why, block, t)], ...tree ? [this.everythingRow(shown, block, t), this.recipeRow(shown, block, t)] : []]),
    ];
    return [...this.orNothing(found, t), ...filtered && map ? this.activity.unsearched(map) : []];
  }

  /** @param {Line[]} lines @param {Record<string, Color>} t */
  orNothing(lines, t) {
    return lines.length ? lines : [noteLine("nothing", this.filter.nothing(), t)];
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), shown = this.session.now(cx);
    this.frames.start();
    const root = v_flex().id("checks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Checks").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx));
    if (this.viewer) {
      const data = { shown, saved: this.saved.now(cx), record: recordOf(shown.work, shown.target?.machine) };
      return this.frames.finish(root.child(this.viewer.draw(data, t, this.frames.time, cx)));
    }
    const result = this.checksOf(shown);
    this.opening.now(cx, (cx) => this.focus(cx));
    this.recipe.follow(shown, cx);
    const about = shown.work?.status !== "ok" || !shown.tree ? "" : result.count ? `${files(result.count)}, ${lines(result)}` : "No files changed by this session";
    return this.frames.finish(root
      .child(v_flex().flex_none().px(14).pt(10).pb(9).line_height("19px")
        .child(h_flex().gap(8)
          .child(div().flex_none().font_medium().child("Checks"))
          .child(div().id("checks-about").flex_1().min_w(0).truncate().text_color(t.muted).child(about))
          .when(!this.recipe.input, (el) => el.child(this.filter.button(t))))
        .when(Boolean(shown.target), (el) => el.child(div().id("checks-session").truncate().text_size(12).text_color(t.muted).tooltip(shown.target.name).child(shown.target.name))))
      .when(this.filter.open && !this.recipe.input, (el) => el.child(this.filter.field(t)))
      .child(this.recipe.input ? this.recipeEditor(t) : this.lines.draw("checks-list", this.list(shown, result, t, cx), !checking() && (this.filter.typing || this.handle.is_focused()), cx)));
  }
}
