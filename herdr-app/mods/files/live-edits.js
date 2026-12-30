// "Changing now" at the top of the Explorer: the files that the working agents on this computer edited in the last
// minutes, and which ones two sessions edit at the same time. Git says that a file changed, but only the record of a
// session says who changed it.
import { div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { agents, home, panes, spaces, terminals, window } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { ago } from "../../shared/git-state.js";
import { fileIcon } from "../../shared/icons.js";
import { rowName } from "../../shared/live.js";
import { amber } from "../../shared/look.js";
import { baseName, openFile } from "../../shared/open.js";
import { panelShown } from "../../shared/panels.js";
import { tilde } from "../../shared/paths.js";
import { childTitle, clean } from "../../shared/place.js";
import { request } from "../../shared/search.js";
import { logo, total } from "../../shared/status.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Program } from "herdr" */
/** @import { Terminal } from "../../shared/live.js" */
/** @import { Edited, Unknown, Work } from "../../shared/record.js" */
/** A session at work. `since`: when its terminal started. @typedef {{ address: string, name: string, program: Program, since: number, live: { tool: string, pid: number, cwd: string } }} Session */
/** `by`: the sessions that edited it, the last one first. @typedef {{ path: string, checkout: string | null, last: number, by: { session: Session, id: string, last: number }[] }} LiveFile */
/** What this needs of the Explorer. `projectAt`: the name of the project with a file on this computer, or "". `byKeyboard`: whether a click comes from the keyboard. @typedef {{ pointer: boolean, byKeyboard(): boolean, projectAt(path: string): string }} Host */

const TOOLS = ["claude", "codex"]; // the reader knows the records of these
const RECENT = 5 * 60_000; // how long after an edit a file counts as changing
const LOOK = 2000, EVERY = 10_000; // between two looks at the sessions, and between two reads of their records
const SHOWN = 3;
const ROW = 22;

/** @returns {Session[]} */
function working() {
  const all = panes(), known = agents(), running = /** @type {Terminal[]} */ (terminals()), places = spaces();
  return running.flatMap((t) => {
    const { address, foreground } = t, pane = all.find((p) => p.terminal === address), agent = known.find((a) => a.address === address);
    const program = pane?.program ?? agent?.program ?? t.program, status = pane ? pane.status : agent?.status ?? t.status;
    if (t.state !== "live" || t.machine || address.includes("/") || status !== "working" || !TOOLS.includes(program?.key) || !foreground?.pid) return [];
    return [{
      address, program, since: t.created_ms ?? 0, name: clean(pane ? rowName(pane, places, all, running) : childTitle(t)) || program.name,
      live: { tool: program.key, pid: foreground.pid, cwd: pane?.cwd || t.cwd || "" },
    }];
  });
}

export class LiveEdits {
  /** @param {Host} host */
  constructor(host) {
    this.host = host;
    /** @type {Session[]} */
    this.sessions = [];
    /** The last answer for each terminal. @type {Map<string, { id: string, files: Edited[] }>} */
    this.answers = new Map();
    /** The files of the last render, for the rows of the tree. @type {Map<string, LiveFile>} */
    this.byPath = new Map();
    this.drawn = "[]";
    this.reading = false;
    this.lookAt = 0;
    this.readAt = 0;
  }

  /** The files that change now: the ones with several sessions first, then the newest. @param {number} now @returns {LiveFile[]} */
  files(now) {
    /** @type {Map<string, LiveFile>} */
    const found = new Map();
    for (const session of this.sessions) {
      const { id, files } = this.answers.get(session.address) ?? { id: "", files: [] };
      for (const { path, checkout, last } of files) {
        // The record of a fork starts with the edits of its original, from before its own terminal.
        if (last <= now - RECENT || last < session.since) continue;
        const file = found.get(path) ?? { path, checkout, last, by: [] };
        // Two terminals can show one session.
        if (!file.by.some((one) => one.id === id)) file.by.push({ session, id, last });
        file.last = Math.max(file.last, last);
        found.set(path, file);
      }
    }
    for (const { by } of found.values()) by.sort((a, b) => b.last - a.last);
    return [...found.values()].sort((a, b) => Number(b.by.length > 1) - Number(a.by.length > 1) || b.last - a.last);
  }

  /** Reads what is due. The Explorer calls this on a timer, also while it is hidden. @param {Context} cx */
  refresh(cx) {
    const now = Date.now();
    if (now < this.lookAt || window()?.visible === false) return;
    this.lookAt = now + LOOK;
    this.sessions = working();
    for (const address of this.answers.keys()) if (!this.sessions.some((session) => session.address === address)) this.answers.delete(address);
    this.redraw(cx);
    // panelShown() reads the whole layout, so call it last and seldom.
    if (this.reading || now < this.readAt || !this.sessions.length || !panelShown("files")) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try { for (const session of this.sessions) await this.read(session); }
      finally {
        const end = Date.now();
        this.readAt = end + Math.max(EVERY, 5 * (end - now)); // rest after a slow read
        this.reading = false;
      }
      this.redraw(cx);
    });
  }

  /** @param {Session} session */
  async read({ address, live }) {
    /** @type {Work | Unknown} */
    let work;
    try { work = await request("", { op: "work", live }); }
    catch { return; } // the last answer stays until the next read
    if (work.status === "ok") this.answers.set(address, { id: work.session.id, files: work.files });
    else this.answers.delete(address);
  }

  /** Each redraw draws the whole window, and most reads find nothing new. @param {Pick<Context, "notify">} cx */
  redraw(cx) {
    const now = Date.now();
    if (this.look(this.files(now), now) !== this.drawn) cx.notify();
  }

  /** All that a render shows of the files. @param {LiveFile[]} files @param {number} now */
  look(files, now) {
    return JSON.stringify(files.map(({ path, by }) => [path, ...by.map(({ session, last }) => [session.name, session.program.key, ago(last, now)])]));
  }

  /** The part above the tree, or nothing. @param {Record<string, Color>} t @param {boolean} dark @returns {Element | null} */
  draw(t, dark) {
    const now = Date.now(), files = this.files(now), more = files.length - SHOWN;
    this.byPath = new Map(files.map((file) => [file.path, file]));
    this.drawn = this.look(files, now);
    if (!files.length) return null;
    return v_flex().id("files-live").role("group").accessibility_label(`Changing now: ${total(files.length, "file")}`).flex_none().px(4).pb(6).mb(4).border_b(1).border_color(t.border)
      .child(h_flex().role("heading").h(ROW).px(8).items_center().text_size(11).text_color(t.muted).child("Changing now"))
      .children(files.slice(0, SHOWN).map((file) => this.row(file, t, dark, now)))
      .when(more > 0, (el) => el.child(h_flex().h(ROW).px(8).items_center().text_size(11).text_color(t.muted).child(`and ${total(more, "more file")}`)));
  }

  /** @param {LiveFile} file @param {Record<string, Color>} t @param {boolean} dark @param {number} now */
  row({ path, checkout, last, by }, t, dark, now) {
    const name = baseName(path), icon = fileIcon(name, dark), several = by.length > 1;
    const project = this.host.projectAt(path) || baseName(checkout ?? path.slice(0, path.lastIndexOf("/"))), age = ago(last, now);
    const who = by.map(({ session, last }) => `${session.name} (${session.program.name}), ${ago(last, now)}`);
    const shown = tilde(path, home()).replace(/[\r\n\t]/g, " "), warning = several ? `${by.length} sessions edit this file` : "";
    return Button.new(`live-${path}`).flex().items_center().w_full().h(ROW).px(8).gap(6).rounded(4).cursor_pointer()
      .tooltip([shown, warning, ...who].filter(Boolean).join("\n")).accessibility_label([`${name} in ${project}`, warning, ...who].filter(Boolean).join(". "))
      .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
      .on_mouse_down("left", () => { this.host.pointer = true; })
      .on_click((_e, cx) => {
        if (!this.host.byKeyboard()) giveKeyboardBack(); // at the press, that could cancel the click
        cx.spawn((cx) => openFile({ path, preview: true }, cx));
      })
      .child(logos(by, t))
      .child(svg(icon.path).size(18).mx(-1).flex_none().text_color(icon.color))
      .child(div().min_w(0).truncate().child(name.replace(/[\r\n\t]/g, " ")))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(project))
      .child(div().flex_none().text_size(11).text_color(several ? amber(t) : t.muted).child(several ? `${by.length} sessions` : age));
  }

  /** What the row of a file in the tree shows of its sessions, or null. @param {string} path its real path @param {Record<string, Color>} t */
  mark(path, t) {
    const file = this.byPath.get(path);
    return file ? { said: `Changing now: ${file.by.map(({ session }) => session.name).join(" and ")}`, logos: () => logos(file.by, t) } : null;
  }
}

/** One logo for each tool. @param {LiveFile["by"]} by @param {Record<string, Color>} t */
function logos(by, t) {
  const programs = new Map(by.map(({ session: { program } }) => [program.key, program]));
  return h_flex().flex_none().gap(2).children([...programs.values()].map((program) => logo(program, t.muted, 12)));
}
