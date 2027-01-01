// What the views of the Connections panel draw with: the marks, and the lines of text and of buttons.
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { run } from "herdr";
import { copyText } from "../../../shared/window/copy.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { chromeIcon, icon } from "../../../shared/ui/icon.js";
import { CLEAR, PAD, SMALL, TEXT, faint, focusRing, font, inkOn, spoken } from "../../../shared/ui/look.js";
import { sectionTitle } from "../../../shared/ui/layout/panel.js";
import { logo } from "./logo.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { Line } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Failure, Group, Mark } from "../model/server.js" */
/** @import { Filter } from "../../../shared/ui/lists/filter.js" */
/** @import { Changes } from "../state/changes.js" */
/** @import { Checks } from "../state/checks.js" */
/** @import { Form } from "../state/form.js" */
/** @import { Reads } from "../state/reads.js" */
/**
 * What the views read of the panel, and what they ask of it. `open` is the account that shows its details, and `expanded` the part of the list that shows more.
 * @typedef {{
 *   width: number, open: string, expanded: string, reads: Reads, checks: Checks, changes: Changes, form: Form, filter: Filter,
 *   go: (key: string, cx: Context, open?: string) => void, fold: (id: string, cx: Context) => void, expand: (part: string, cx: Context) => void,
 *   readAgain: (cx: Context) => void, back: (cx: Context) => void,
 * }} Panel
 */
/** What opens something: a row, a tile. `about` has its facts, and `tip` other ones for the tooltip. @typedef {{ id: string, about: string[], tip?: string[], press: (cx: Context) => void }} Opener */

/** In px: from the edge of the panel to a button or a switch, as in the header. */
export const SIDE = 10;

/** The border of the line that the keys chose. Its background alone is hard to see. @param {boolean} chosen @param {Theme} t */
const edge = (chosen, t) => chosen ? t.accent : CLEAR;

/** A line that the keys can choose and that opens nothing. @template {Element} E @param {E} el @param {boolean} chosen @param {Theme} t */
export const reached = (el, chosen, t) => el.border_1().border_color(edge(chosen, t)).when(chosen, (one) => one.bg(t.selected));

/** @param {Opener} opener @param {string} chosen the stop of the keys @param {Theme} t */
export const opener = ({ id, about, tip = about, press }, chosen, t) => focusRing(Button.new(id), t, edge(chosen === id, t)).flex().items_center().cursor_pointer().text_size(TEXT)
  .tooltip(tip.join("\n")).accessibility_label(spoken(...about)).when(chosen === id, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx));

/** A mark of the table. Each has its own form, because color alone says nothing to some users. @param {Mark | "unread"} mark @param {Theme} t @param {number} [many] servers of one account */
export function sign(mark, t, many = 1) {
  if (mark === "wants") {
    return h_flex().size(14).flex_none().rounded(7).items_center().justify_center().bg(t.blocked)
      .text_size(11).line_height("14px").font_semibold().text_color(inkOn(t.blocked)).child("!");
  }
  if (mark === "unread") return div().flex_none().text_size(SMALL).text_color(t.muted).child("?");
  if (mark === "none") return div().w(6).h(1).flex_none().bg(t.muted);
  if (many > 1) return div().flex_none().text_size(SMALL).text_color(mark === "off" ? t.muted : t.foreground).child(`${many}`);
  if (mark === "ok") return icon(chromeIcon("check")).text_color(t.done);
  const dot = div().size(8).flex_none().rounded(4);
  return mark === "on" ? dot.bg(t.muted) : dot.border_1().border_color(t.muted);
}

/** The state of a service that needs the user. Red text would be hard to read on a dark panel. @param {string} state @param {Theme} t */
export const warned = (state, t) => h_flex().min_w(0).gap(5).items_center().line_height("18px").text_color(t.foreground).child(sign("wants", t)).child(div().min_w(0).child(state));

/** The logo of a service, or the saved icon of its website. @param {Group} group @param {Theme} t */
export const picture = ({ brand, places, server }, t) => logo(brand, t, server?.icon || places.find((place) => place.server.icon)?.server.icon);

/** A text that wraps. `code` is a command before it. @param {string} id @param {string} text @param {Theme} t @param {{ code?: string, inset?: number }} [more] @returns {Line} */
export const note = (id, text, t, { code = "", inset = PAD } = {}) => ({
  stops: [{ id }],
  draw: (chosen) => reached(h_flex().id(id), chosen === id, t).flex_none().flex_wrap().ml(inset - 6).mr(PAD - 6).px(5).py(3).gap_x(8).rounded(4)
    .line_height("18px").text_color(faint(chosen === id, t)).role("status").accessibility_label(code ? spoken(code, text) : text)
    .when(Boolean(code), (el) => el.child(div().max_w("100%").font_family(font()).text_size(SMALL).child(code))).child(div().min_w(0).max_w("100%").child(text)),
});

/** The heading of a part of the list. @param {string} text @param {Theme} t @param {{ brand?: string, count?: number | string }} [more] @returns {Line} */
export const heading = (text, t, { brand = "", count = "" } = {}) => ({
  draw: () => h_flex().role("heading").accessibility_label(spoken(text, `${count}`)).flex_none().px(PAD).pt(14).pb(4).gap(6).items_center().line_height("18px")
    .when(Boolean(brand), (el) => el.child(logo(brand, t))).child(sectionTitle(text, t, { count }).flex_1().min_w(0)),
});

/** Buttons in one line, which wraps in a narrow panel. @param {TextButton[]} list @param {Theme} t @param {{ before?: string, inset?: number }} [more] @returns {Line} */
export const buttons = (list, t, { before = "", inset = PAD } = {}) => ({
  stops: list.map(({ id, off, press }) => ({ id, press: off ? undefined : press })),
  draw: (chosen) => h_flex().flex_none().flex_wrap().pl(inset).pr(PAD).py(4).gap(6).items_center().line_height("18px")
    .when(Boolean(before), (el) => el.child(div().min_w(0).text_color(t.muted).child(before))).children(list.map((item) => textButton({ ...item, ring: chosen === item.id }, t))),
});

/** A line of the shared kit, with its text below the name of an account. @param {Line} line @param {number} inset @returns {Line} */
export const indented = ({ draw, ...line }, inset) => ({ ...line, draw: (chosen) => div().flex_none().pl(inset - PAD).child(draw(chosen)) });

/** Copies the command that shows why a tool failed, if there is one. @param {string} id @param {Failure} error @returns {TextButton | undefined} */
export const copyCommand = (id, { command }) => command ? {
  id: `copy-${id}`, text: "Copy command", about: "Paste it in a terminal to read why the tool failed", press: (cx) => copyText(cx, "command", command),
} : undefined;

/** @type {TextButton} */
export const accountsButton = { id: "open-accounts", text: "Open Accounts", about: "Connect an account of a tool", kind: "primary", press: () => { run("workbench-spaces.accounts"); } };

/** @type {State} */
export const noAccounts = { title: "No connected accounts", text: "Connect an account of a tool to see its servers.", action: accountsButton };
