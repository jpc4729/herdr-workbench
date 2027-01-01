// The header of each pane: what it is, where it runs and how it does. The buttons come over its right end while the
// pointer is on it, so that nothing moves. From Herdr 0.1.21's sheet-pane mod, under the Apache License 2.0 in LICENSE.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { home, panes, props, run, spaces, theme } from "herdr";
import { shortFolder } from "../../shared/window/layout/tab-names.js";
import { ARTIFACTS } from "../../shared/window/last-terminal.js";
import { NO_ARTIFACT } from "../../shared/window/layout/artifact-pane.js";
import { EDITOR, isKey, keyPath, keyPlace } from "../../shared/window/files/key.js";
import { baseName } from "../../shared/paths.js";
import { hasAgent, sessionName } from "../../shared/sessions/live/place.js";
import { withKey } from "../../shared/ui/shortcut.js";
import { iconButton } from "../../shared/ui/controls/button.js";
import { fileGlyph } from "../../shared/ui/icons/file-icons.js";
import { ICON, icon } from "../../shared/ui/icon.js";
import { GAP, MARK, PAD, SMALL, TEXT, inkOn, mix } from "../../shared/ui/look.js";
import { logo, stateMark } from "../../shared/ui/icons/status.js";

/** @import { Color, Element } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** What the header says. `path` has the folders of a file, and `place` is where a program runs. @typedef {{ name: string, about: string, mark: Element | null, path?: string, place?: string }} Subject */

const INSIGHTS = "workbench-prompt-insights";
/** The mods that give their pane no name. @type {Record<string, string>} */
const VIEWS = { [INSIGHTS]: "Insights" };
// These start with a title of their own, as their tab does. So the header has a name only to tell panes apart.
const TITLED = new Set([INSIGHTS, "workbench-changes"]);
/** px of the four buttons */
const BUTTONS = 108;

/** The colors on a background that the program paints. @param {Theme} t @param {Color} background @returns {Theme} */
function programInk(t, background) {
  const ink = inkOn(background), quiet = mix(background, ink, 0.78);
  return { ...t, background, foreground: ink, muted: quiet, dim: quiet, hover: mix(background, ink, 0.12), accent: ink };
}

/** As in VS Code, a file shows its folders. @param {string} key @returns {Subject} */
function fileOf(key) {
  const place = keyPlace(key, home()), folders = place.split("/").slice(0, -1).filter(Boolean), name = baseName(keyPath(key));
  return { name, about: place, mark: fileGlyph(name), path: [...(folders.length ? folders : ["/"]), ""].join(" › ").trimEnd() };
}

/** @param {PaneInfo} p @param {PaneInfo[]} all @param {Theme} t @returns {Subject} */
function subjectOf(p, all, t) {
  if (p.mod === EDITOR && isKey(p.name)) return fileOf(p.name);
  // A program that sets no title leaves the ID of its terminal ("t16"), which is not a name.
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : "", program = p.program?.name;
  const name = p.terminal && hasAgent(p) ? sessionName(p, spaces(), all).title : p.name || VIEWS[p.mod] || (p.program?.shell && program) || title || program || "Terminal";
  const place = p.cwd ? [shortFolder(p.cwd), p.branch].filter(Boolean).join(" · ") : "";
  return { name, about: [name, program !== name && program, place].filter(Boolean).join("\n"), mark: p.program?.icon ? logo(p.program, p.focused ? t.foreground : t.muted, MARK) : null, place };
}

export default class Pane extends View {
  init() {
    this.hovered = false;
  }

  /** @param {PaneInfo} p @param {number} count the panes in its tab @param {Theme} t */
  zoomed({ pane }, count, t) {
    return h_flex().id(`ph-zoomed-${pane}`).role("button").accessibility_label(`Show all ${count} panes`).tooltip(withKey("Show all panes", "pane.zoom"))
      .flex_none().h(20).px(7).gap(5).items_center().rounded(4).cursor_pointer().bg(`${t.accent}24`).hover((s) => s.bg(`${t.accent}38`)).text_size(SMALL).text_color(t.accent)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run("pane.zoom", { pane });
      })
      .child(icon(ICON.unzoom)).child(`Zoomed · ${count} panes`);
  }

  /** The buttons, over the end of the text. @param {PaneInfo} p @param {Theme} t */
  buttons({ pane, zoomed }, t) {
    /** @param {string} id @param {string} glyph @param {string} about @param {string} command @param {Record<string, string>} [args] */
    const button = (id, glyph, about, command, args) => iconButton({ id: `ph-${id}-${pane}`, icon: glyph, about, glyph: MARK, inRow: true, press: () => { run(command, args); } }, t);
    return h_flex().absolute().top(0).right(0).h_full().w(BUTTONS).pr(PAD - 4).justify_end().gap(2).items_center().bg(t.background)
      .child(button("r", ICON.splitRight, withKey("Split right", "pane.split:right"), "pane.split", { direction: "right", pane }))
      .child(button("d", ICON.splitDown, withKey("Split down", "pane.split:down"), "pane.split", { direction: "down", pane }))
      .child(button("z", zoomed ? ICON.unzoom : ICON.zoom, withKey(zoomed ? "Show all panes" : "Zoom", "pane.zoom"), "pane.zoom", { pane }))
      // It asks before it stops work, and leaves a pinned tab open.
      .child(button("x", ICON.close, withKey("Close pane", "workbench-tabs.close-pane"), `workbench-tabs.close-pane:${pane}`));
  }

  render() {
    const all = panes(), pane = props()?.pane, p = all.find((one) => one.pane === pane);
    if (!p) return div();
    const { program_background: painted } = p, base = /** @type {Theme} */ (theme()), t = painted ? programInk(base, /** @type {Color} */ (painted)) : base;
    const { name, about, mark, path, place } = subjectOf(p, all, t), state = stateMark(`ph-state-${pane}`, p.status, { words: true, ink: painted ? t.foreground : undefined });
    const count = all.filter((other) => other.tab === p.tab).length, named = count > 1 || !TITLED.has(p.mod), document = p.mod === ARTIFACTS;
    return h_flex().id(`pane-head-${pane}`).relative().size_full().px(PAD).gap(GAP).items_center().text_size(TEXT).when(!painted, (el) => el.bg(t.background))
      .on_hover((over, cx) => { this.hovered = over; cx.notify(); })
      .on_click(() => { run("pane.focus", { pane }); })
      // The folders give way long before the name does.
      .when(Boolean(path), (el) => el.child(div().id(`ph-path-${pane}`).flex_initial().flex_shrink(20).min_w(0).truncate().text_ellipsis_middle().text_color(t.muted).tooltip(about).child(path)))
      .when(Boolean(mark), (el) => el.child(div().flex_none().opacity(p.focused || painted ? 1 : 0.6).child(mark)))
      .when(named, (el) => el.child(div().id(`ph-name-${pane}`).flex_initial().min_w(0).when(Boolean(place), (name) => name.max_w("65%")).truncate()
        // The title of a document stands above its headings.
        .when(document, (name) => name.font_semibold()).text_color(document || p.focused && !path ? t.foreground : t.muted).tooltip(about).child(name)))
      // The buttons never cover the menu of a document.
      .when(document && Boolean(p.name) && p.name !== NO_ARTIFACT, (el) => el.pr(BUTTONS).child(iconButton({ id: `ph-more-${pane}`, icon: ICON.more, about: "More actions", glyph: MARK, inRow: true, press: () => { run(`${ARTIFACTS}.menu`); } }, t)))
      .when(Boolean(state), (el) => el.child(state))
      .when(p.zoomed, (el) => el.child(this.zoomed(p, count, t)))
      .when(Boolean(place), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(place)))
      .when(this.hovered, (el) => el.child(this.buttons(p, t)));
  }
}
