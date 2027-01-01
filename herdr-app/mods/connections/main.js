// The Connections panel: each MCP server once, with the accounts that have it, and the services that
// the repository of the shown terminal uses through a CLI. connections.py reads the files and
// runs the tools. Only Check, which the user presses, connects to an MCP server.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, home, nextCommand, theme, window } from "herdr";
import { tilde } from "../../shared/paths.js";
import { textButton } from "../../shared/ui/controls/button.js";
import { Filter } from "../../shared/ui/lists/filter.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { PAD, TEXT, zoom } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/layout/panel.js";
import { stateLine } from "../../shared/ui/layout/state.js";
import { Opening, panelShown } from "../../shared/window/layout/panels.js";
import { nameOf } from "../../shared/tools.js";
import { checkAbout } from "./model/server.js";
import { Changes } from "./state/changes.js";
import { Checks } from "./state/checks.js";
import { Form } from "./state/form.js";
import { Reads, TICK, shownFolder } from "./state/reads.js";
import { drawForm } from "./view/form.js";
import { service } from "./view/page.js";
import { picture } from "./view/parts.js";
import { column, heads, legend, nothing, overview } from "./view/services.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Group } from "./model/server.js" */
/** @import { Arrived } from "./state/reads.js" */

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
    /** @type {Changes} */
    this.changes = new Changes(this.reads, this.checks, {
      shown: () => this.form.open ? "add" : this.page,
      stay: (id) => this.lines.choose(id === this.page ? `about-${id}` : id),
      added: (failed, cx) => this.added(failed, cx),
      after: (cx) => this.follow(cx),
    });
    /** @type {Form} */
    this.form = new Form(this.reads, this.changes, { sent: () => this.handle.focus(), left: (cx) => this.focus(cx) });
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
    this.reads.expire();
    this.follow(cx);
    this.focus(cx); // the button can go away, and GPUI would drop the keyboard
  }

  /** @param {Arrived} what @param {Context} cx */
  arrived({ moved, changed, began }, cx) {
    const { reads, checks, changes } = this;
    this.follow(cx); // what belongs to this answer
    if (moved) {
      // Another folder shows, so nothing that was open stays open.
      this.open = this.page = this.expanded = "";
      this.form.hide();
      changes.clear();
    }
    const gone = began > 0 && checks.keep(reads.found, began);
    if (!changed && !gone) return;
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

  /** Show the details of an account of the page, or hide them. @param {string} id @param {Context} cx */
  fold(id, cx) {
    this.open = this.open === id ? "" : id;
    this.lines.choose(id);
    cx.notify();
  }

  /** Show more of a part of the list, or its first items again. @param {string} part @param {Context} cx */
  expand(part, cx) {
    this.expanded = this.expanded === part ? "" : part;
    cx.notify();
  }

  /** From the form to the page or the list, and from the page to its line in the list. @param {Context} cx */
  back(cx) {
    if (this.form.open) this.form.hide();
    else {
      this.lines.choose(`row-${this.page}`);
      this.page = "";
    }
    this.focus(cx);
  }

  /** The server of the form is there, or why it is not. @param {Form["failed"]} failed @param {Context} cx */
  added(failed, cx) {
    const mine = this.handle.is_focused(); // the user can be in a terminal since
    this.form.added(failed);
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
      const focused = this.handle.is_focused(), used = this.page ? "" : this.filter.key(event, focused, cx);
      // The tiles and the buttons are also beside each other.
      if (used === "text" || !used && !this.lines.key({ left: "up", right: "down" }[key] ?? key, focused, cx)) return;
    }
    cx.stop_propagation();
  }

  // ---- The panel -------------------------------------------------------------------

  /** @param {boolean} here whether the list is of the shown folder @param {string} machine @param {Group | undefined} group @param {Theme} t @returns {Line[]} */
  list(here, machine, group, t) {
    const { found } = this.reads, state = nothing(this, here, machine), note = state ? [stateLine(state, t)] : [];
    return !here || !found ? note : [...note, ...group ? service(this, group, found, t) : overview(this, found, t)];
  }

  /** The button that runs the check of all accounts, or of those on the page. @param {Group | undefined} group @param {boolean} here @param {Theme} t */
  checkButton(group, here, t) {
    const { checks, reads } = this, mine = group && new Set(group.places.map(({ account }) => account)), busy = checks.queue.size > 0;
    const able = here ? reads.accounts.filter((account) => (!mine || mine.has(account.id)) && checks.can(account)) : [];
    const runs = `Runs the check of ${group ? able.map(({ id }) => nameOf(id)).join(", ") : "each tool"}, for all servers of the account.`;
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
    const whole = known && !group, width = whole && all.length ? column(this.width, reads.accounts) : 0, place = group?.file?.file ?? tilde(folder, home());
    const root = v_flex().id("connections").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Connections").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        const now = Math.round(width / zoom());
        if (now < 1 || now === this.width) return;
        this.width = now;
        cx.notify();
      })
      .child(this.header(group, known, t))
      .child(div().id("connections-place").flex_none().px(PAD).pb(8).truncate().line_height("18px").text_color(t.muted).tooltip(place).child(place));
    if (form.open && known) return root.child(drawForm(this, t));
    return root.when(whole && filter.open, (el) => el.child(filter.field(t))).when(width > 0, (el) => el.child(heads(this, width, t)))
      .child(lines.draw("connections-list", this.list(here, machine, group, t), !checking() && (filter.typing || this.handle.is_focused()), cx))
      .when(width > 0, (el) => el.child(legend(this, all, t)));
  }
}
