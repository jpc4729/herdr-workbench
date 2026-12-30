// The Connections panel: each MCP server once, with the accounts that have it, and the services that
// the repository of the shown terminal uses through a CLI. workbench-mcp.py reads the files and
// runs the tools. Only Check, which the user presses, connects to an MCP server.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, home, nextCommand, settings, theme, window } from "herdr";
import { tilde } from "../../shared/paths.js";
import { textButton } from "../../shared/ui/button.js";
import { Filter } from "../../shared/ui/filter.js";
import { Lines } from "../../shared/ui/lines.js";
import { PAD, TEXT } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/panel.js";
import { stateLine, tryAgain } from "../../shared/ui/state.js";
import { Opening, panelShown } from "../../shared/window/panels.js";
import { Changes } from "./changes.js";
import { Checks } from "./checks.js";
import { Form } from "./form.js";
import { checkAbout, who } from "./model.js";
import { service } from "./page.js";
import { openAccounts, picture } from "./parts.js";
import { Reads, TICK, shownFolder } from "./reads.js";
import { column, heads, legend, overview } from "./table.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Group } from "./model.js" */
/** @import { Arrived } from "./reads.js" */

const WIDTH = 368; // of the panel, until the first measure

export default class ConnectionsPanel extends View {
  /** Of the panel, in px. */
  width = WIDTH;
  /** The service whose page shows, or "". */
  page = "";
  /** The account of the page that shows its details. */
  open = "";
  /** The part of the list that shows more than its first items, or "". */
  expanded = "";

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "connections", lines: this.lines, back: (cx) => this.focus(cx) });
    this.opening = new Opening("connections");
    this.reads = new Reads((what, cx) => this.arrived(what, cx));
    this.checks = new Checks(this.reads);
    this.changes = new Changes(this);
    this.form = new Form(this);
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus(cx);
        else this.changes.answered(command, cx);
      }
    });
  }

  close() {
    this.reads.closed = true;
    for (const part of [this.handle, this.lines, this.filter, this.form]) part.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    if (this.form.open) this.form.focus();
    else this.handle.focus();
    cx.notify();
  }

  // ---- What it shows ---------------------------------------------------------------

  /** @param {Context} cx */
  follow(cx) {
    if (!this.changes.busy && window()?.visible !== false && panelShown("connections")) this.reads.follow(cx);
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.handle.focus(); // the button can go away, and GPUI would drop the keyboard
    this.reads.expire();
    this.follow(cx);
    cx.notify();
  }

  /** @param {Arrived} what @param {Context} cx */
  arrived({ moved, changed, began }, cx) {
    const { reads, checks, changes } = this;
    if (moved) {
      // Another folder shows, so nothing that was open stays open.
      this.open = this.page = this.expanded = "";
      this.form.close();
      changes.clear();
    }
    if (began) checks.keep(reads.found, began);
    if (!changed) return;
    if (!reads.groups().some(({ key }) => key === this.page)) this.page = "";
    changes.clearOld();
    cx.notify();
  }

  /** Show the page of a service. @param {string} key @param {Context} cx @param {string} [open] the account that shows its details */
  go(key, cx, open = "") {
    Object.assign(this, { page: key, open });
    this.changes.clear();
    this.lines.choose(open);
    this.focus(cx);
  }

  /** From the form to the page or the list, and from the page to its line in the list. @param {Context} cx */
  back(cx) {
    if (this.form.open) this.form.close();
    else {
      this.lines.choose(`row-${this.page}`);
      this.page = "";
    }
    this.focus(cx);
  }

  /** The server of the form is there, or why it is not. @param {{ title: string, text: string } | null} failed @param {Context} cx */
  added(failed, cx) {
    const { form, handle } = this, mine = handle.is_focused(); // the user can be in a terminal since
    if (!form.open) return;
    form.failed = failed;
    if (!failed) form.close(); // also if the panel is hidden, or a second Add would say that the server exists
    if (mine) this.focus(cx);
  }

  // ---- The keys --------------------------------------------------------------------

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (this.form.open || this.page && key === "escape") {
      if (key !== "escape") return; // the form has the keys
      this.back(cx);
    }
    else {
      const used = this.page ? "" : this.filter.key(event, this.handle.is_focused(), cx);
      if (used === "text" || !used && !this.listKey(key, cx)) return;
    }
    cx.stop_propagation();
  }

  /** @param {string} key @param {Context} cx */
  listKey(key, cx) {
    if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    // The tiles and the buttons are also beside each other.
    else return !(this.filter.typing && (key === "left" || key === "right")) && this.lines.key({ left: "up", right: "down" }[key] ?? key, this.handle.is_focused(), cx);
    return true;
  }

  // ---- The panel -------------------------------------------------------------------

  /** @param {boolean} here whether the list is of the shown folder @param {string} machine @param {Group | undefined} group @param {Theme} t @returns {Line[]} */
  list(here, machine, group, t) {
    const { found, error } = this.reads;
    if (machine) return [stateLine({ title: `This terminal runs on ${machine}`, text: "Connections reads only this computer." }, t)];
    if (!here) return [stateLine({ title: "Loading connections…", kind: "loading" }, t)];
    const action = error.includes("Open Accounts") ? openAccounts : tryAgain("Read the connections again", (cx) => this.readAgain(cx));
    const failed = error ? [stateLine({ title: "Cannot read the connections", text: error, kind: "failed", action }, t)] : [];
    return !found ? failed : [...failed, ...group ? service(this, group, found, t) : overview(this, found, t)];
  }

  /** The button that runs the check of all accounts, or of those on the page. @param {Group | undefined} group @param {boolean} here @param {Theme} t */
  checkButton(group, here, t) {
    const { checks, reads } = this, mine = group && new Set(group.places.map(({ account }) => account)), busy = checks.queue.size > 0;
    const able = here ? reads.accounts.filter((account) => (!mine || mine.has(account.id)) && checks.can(account)) : [];
    const runs = `Runs the check of ${group ? able.map(({ id }) => who(id)).join(", ") : "each tool"}, for all servers of the account.`;
    return textButton({
      id: "check", text: busy ? "Checking…" : group ? "Check" : "Check all", off: !able.length, busy, about: able.length ? [runs, ...new Set(able.map(({ tool }) => checkAbout(tool)))].join("\n") : "Nothing here has a check",
      press: (cx) => {
        if (!group) reads.askWho(cx, true); // the user can have signed in with another account
        checks.start(able, cx);
      },
    }, t);
  }

  /** @param {Group | undefined} group @param {boolean} here @param {Theme} t */
  header(group, here, t) {
    const press = (/** @type {Context} */ cx) => this.back(cx), check = this.checkButton(group, here, t);
    if (this.form.open && here) return panelHeader("Add a server", t, { back: { about: this.page ? "Back to the service" : "Back to all connections", press } });
    if (group) return panelHeader(group.name, t, { picture: picture(group, t), back: { about: "Back to all connections", press }, controls: [check] });
    const add = textButton({ id: "add", text: "Add…", about: "Add a server to an account", off: Boolean(this.changes.busy) || !here || !this.reads.accounts.length, press: (cx) => this.form.show("", null, cx) }, t);
    return panelHeader("Connections", t, { controls: [...here ? [this.filter.button(t)] : [], check, add] });
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { folder, machine } = checking() ? { folder: "/", machine: "" } : shownFolder(), { reads, form, filter, lines } = this;
    this.opening.now(cx, (cx) => this.focus(cx));
    const here = !machine && folder === reads.folder, known = here && Boolean(reads.found), all = known ? reads.groups() : [], group = form.open ? undefined : all.find(({ key }) => key === this.page);
    const whole = known && !form.open && !group, width = whole && all.length ? column(this.width, reads.accounts) : 0, place = group?.file?.file ?? tilde(folder, home());
    const root = v_flex().id("connections").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Connections").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        const now = Math.round(width / (Number(settings().zoom) || 1));
        if (now < 1 || now === this.width) return;
        this.width = now;
        cx.notify();
      })
      .child(this.header(group, known, t))
      .child(div().id("connections-place").flex_none().px(PAD).pb(8).truncate().line_height("18px").text_color(t.muted).tooltip(place).child(place));
    if (form.open && known) return root.child(form.draw(reads.accounts, t));
    return root.when(whole && filter.open, (el) => el.child(filter.field(t))).when(width > 0, (el) => el.child(heads(this, width, t)))
      .child(lines.draw("connections-list", this.list(here, machine, group, t), !checking() && (filter.typing || this.handle.is_focused()), cx))
      .when(width > 0, (el) => el.child(legend(this, all, t)));
  }
}
