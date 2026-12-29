// The Visuals panel: what a session or a PR looks like, how it went and the
// evidence for its claims. A second copy of this mod is the large view, a
// dialog, and a third one the pane of a page, beside the terminal. sets.js has
// the rules, store.js the saved sets and session.js the session. Each tab is a
// class with `panel`, and with `large` if it has a large view.
import { View, div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, nextCommand, props, run, theme } from "herdr";
import { Opening, panelShown } from "../../shared/panels.js";
import { doWork, shareJobs } from "./jobs.js";
import { SessionMap } from "./map.js";
import { PageSession, keepPage, namePane, pageShown, restorePage, takePage, takesKeyboard } from "./page.js";
import { Pictures } from "./pictures.js";
import { Proof } from "./proof.js";
import { recordOf, recordVersion } from "./record.js";
import { SessionData } from "../../shared/session.js";
import { look } from "./sets.js";
import { SavedSets } from "./store.js";
import { segments } from "./ui.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Model, Scope } from "./sets.js" */
/** @import { Choice } from "./ui.js" */
/** @typedef {"pictures" | "map" | "proof"} Tab */
/** Show a tab with one of its visuals or steps. @typedef {(tab: "pictures" | "map", at: string, cx: Context) => void} Go */
/**
 * What a tab does. A key function says whether it took the key. `focused`: the panel itself has the
 * keyboard, and not a button in it. `show` gets the key of a visual or the ID of a step. `leave` runs before the large view closes, and `back` after it in the panel.
 * @typedef {{
 *   panel(model: Model, t: Record<string, Color>, focused: boolean, cx: Context): Element, panelKey(event: KeyEvent, focused: boolean, cx: Context): boolean,
 *   large?(model: Model, t: Record<string, Color>, cx: Context): Element, largeKey?(key: string, cx: Context): boolean,
 *   show?(at: string, cx: Context): void, leave?(): void, back?(cx: Context): void, release(): void,
 * }} TabView
 */

/** @type {{ id: Tab, name: string }[]} */
const TABS = [{ id: "pictures", name: "Pictures" }, { id: "map", name: "Map" }, { id: "proof", name: "Proof" }];

const NAMING = 200; // ms between two looks for the new pane

export default class VisualsPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** What the large view or the pane shows. @type {{ tab?: Tab, part?: "page", scope?: Scope, at?: string } | null} */
    const opened = props();
    this.large = Boolean(opened?.tab);
    /** Whether this is the pane of a page. */
    this.isPane = opened?.part === "page";
    /** @type {Tab} */
    this.tab = opened?.tab ?? "pictures";
    /** Whether the user chose the tab. Else `defaultTab` does, once for each session. */
    this.chosen = this.large || this.isPane;
    /** The key of that session. @type {string} */
    this.settled = "";
    /** @type {Scope} */
    this.scope = opened?.scope ?? "session";
    /** @type {Go} */
    const go = (tab, at, cx) => {
      if (this.large) this.tabs[this.tab].leave?.();
      this.tabs[tab].show(at, cx);
      this.choose(tab, cx);
    };
    this.pictures = new Pictures(go, this.large, (cx) => this.focus(cx), this.isPane);
    /** @type {Record<Tab, TabView>} */
    this.tabs = { pictures: this.pictures, map: new SessionMap(go, this.large, (cx) => this.focus(cx)), proof: new Proof(go) };
    this.session = this.isPane ? new PageSession("visuals") : new SessionData("visuals");
    this.session.follow(cx);
    this.saved = new SavedSets(this.isPane ? pageShown : () => panelShown("visuals"));
    this.handle = cx.focus_handle();
    /** @type {{ key: string, model: Model | null }} */
    this.last = { key: "", model: null };
    this.opening = new Opening("visuals");
    if (checking()) return;
    shareJobs(cx);
    if (this.large) {
      if (opened.at) this.tabs[this.tab].show(opened.at, cx);
      return this.handle.focus();
    }
    if (this.isPane) {
      this.showPage(takePage() ?? restorePage());
      if (takesKeyboard()) this.handle.focus();
      cx.spawn(async (cx) => { while (!namePane()) await cx.sleep(NAMING); }); // Herdr shows a new pane a moment after its mod starts
    }
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "work") doWork(cx);
        if (command === "page") cx.notify();
        if (command === "back" && this.isPane) continue; // it is for the panel, which opened the large view
        if (command === "back") this.tabs[this.tab].back?.(cx);
        if (command === "back" || command === "focus") this.focus(cx);
      }
    });
  }

  close() {
    if (this.large) {
      this.tabs[this.tab].leave?.();
      run("workbench-visuals.back"); // the panel gets the keyboard back, also after Esc
    }
    for (const tab of Object.values(this.tabs)) tab.release();
    this.handle.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify(); // draw what the keys chose
  }

  /** @param {Tab} tab @param {Context} cx */
  choose(tab, cx) {
    this.tab = tab;
    this.chosen = true;
    this.focus(cx);
  }

  /** Pictures if there are any, else Map. It stays when pictures come later, so that nothing moves under the user. @param {Model} model */
  defaultTab({ shown: { target }, look, record }) {
    if (this.chosen || !record || record.key === this.settled || !target.machine && !this.saved.ready()) return;
    this.settled = record.key;
    this.tab = look.visuals.length ? "pictures" : "map";
  }

  /** The rules run once for each change of the data. @param {Context} cx @returns {Model} */
  model(cx) {
    const shown = this.session.now(cx), saved = this.saved.now(cx), { scope } = this;
    const key = `${shown.version}/${Boolean(shown.target)}/${saved.version}/${recordVersion()}/${scope}`;
    if (this.last.key !== key) this.last = { key, model: { shown, scope, look: look(saved, shown, scope), record: recordOf(shown.work, shown.target?.machine) } };
    return this.last.model;
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event, tab = this.tabs[this.tab];
    const asked = this.pictures.ask.key(key, cx);
    if (asked === "text") return;
    if (asked) return cx.stop_propagation();
    if (this.large && key === "escape") closeOverlay(props().overlay);
    else if (!(this.isPane ? this.pictures.paneKey(key, cx) : this.large ? tab.largeKey(key, cx) : tab.panelKey(event, this.handle.is_focused(), cx))) return;
    cx.stop_propagation();
  }

  /** @param {Model} model @param {Record<string, Color>} t */
  header({ shown: { pull } }, t) {
    const pr = pull?.state === "open" ? `PR #${pull.number}` : "PR";
    /** @type {Choice<Scope>[]} */
    const scopes = [{ id: "session", name: "Session", tip: "The last save of this session" }, { id: "pr", name: pr, tip: "All sessions of this branch" }];
    return h_flex().flex_none().h(38).px(14).pt(10).items_center()
      .child(div().flex_1().font_medium().child("Visuals"))
      .child(segments("visuals-scope", scopes, this.scope, (scope, cx) => { this.scope = scope; cx.notify(); }, t));
  }

  /** @param {Record<string, Color>} t */
  tabRow(t) {
    return h_flex().id("visuals-tabs").role("tab_list").flex_none().h(30).mx(14).gap(20).border_b_1().border_color(t.border)
      .children(TABS.map(({ id, name }, i) => {
        const on = id === this.tab;
        return Button.new(`visuals-tab-${id}`).role("tab").selected(on).set_position(i + 1, TABS.length).flex().h(30).items_center().cursor_pointer().border_b_2().accessibility_label(name)
          .border_color(on ? t.accent : "#00000000").text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_medium())
          .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.hover)).on_click((_e, cx) => this.choose(id, cx)).child(name);
      }));
  }

  /** In the pane of a page. @param {{ at: string, scope: Scope } | null} page */
  showPage(page) {
    if (!page) return;
    this.scope = page.scope;
    if (page.at) this.pictures.at = page.at;
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.isPane && !checking()) {
      this.showPage(takePage());
      keepPage(this.pictures.at, this.scope);
    }
    const t = /** @type {Record<string, Color>} */ (theme()), model = this.model(cx);
    if (!this.large && !this.isPane && this.opening.now(cx, (cx) => this.focus(cx))) this.settled = "";
    this.defaultTab(model);
    if (!this.large) doWork(cx); // the command does not reach a panel that is hidden
    const tab = this.tabs[this.tab];
    const root = v_flex().id("visuals").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Visuals").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx));
    if (this.isPane) return root.bg(t.background).child(this.pictures.pane(model, t, cx));
    if (this.large) return root.child(tab.large(model, t, cx));
    return root.child(this.header(model, t)).child(this.tabRow(t)).child(tab.panel(model, t, !checking() && this.handle.is_focused(), cx));
  }
}
