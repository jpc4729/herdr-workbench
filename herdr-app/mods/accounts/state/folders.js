// The step for a folder that the user already has. “Use” makes an account of it here, and “Import” does it in a terminal,
// which can ask for the settings of the new account.
import { home, notify } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { outlive } from "../../../shared/window/outlive.js";
import { sentence } from "../../../shared/words.js";
import { readFolders, useFolder } from "../data/accounts.js";
import { nameOf } from "../../../shared/tools.js";
import { offers } from "../model/folders.js";
import { Answers } from "./answers.js";
import { inTerminal } from "./logins.js";

/** @import { Context } from "gpui-kit" */
/** @import { Offer, Source, Way } from "../model/folders.js" */
/** @import { Accounts } from "./accounts.js" */
/** `added`: the account is in the list. @typedef {{ focus: () => void, close: () => void, added: (id: string, cx: Context) => void }} Dialog */

/** @extends {Answers<Offer>} */
export class Folders extends Answers {
  /** While the step shows. @type {Way | null} */
  way = null;
  /** The folders, once Workbench gives them. @type {Source[] | null} */
  sources = null;
  /** The last read, whose answer counts. @type {symbol | null} */
  reading = null;
  /** Why the last read or use failed. */
  error = "";
  /** The folder that becomes an account now. @type {Source | null} */
  using = null;

  /** @param {Accounts} accounts @param {Dialog} dialog */
  constructor(accounts, dialog) {
    super(dialog.focus);
    this.accounts = accounts;
    this.dialog = dialog;
  }

  leave() {
    this.way = null;
  }

  /** @param {Way} way @param {Context} cx */
  open(way, cx) {
    Object.assign(this, { way, at: 0 });
    this.read(cx);
  }

  /** @param {Context} cx */
  read(cx) {
    const reading = this.reading = Symbol();
    Object.assign(this, { sources: null, error: "" });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const sources = await readFolders();
        if (this.reading === reading) this.sources = sources;
      } catch (e) {
        if (this.reading === reading) this.error = errorText(e);
      }
      cx.notify();
    });
  }

  /** None while a folder becomes an account. @returns {Offer[]} */
  choices() {
    if (this.using) return [];
    if (this.error && !this.sources) return [{ act: "again", label: "Try again" }];
    return offers(this.way, this.sources, home());
  }

  /** @param {Offer} offer @param {Context} cx */
  answer({ act, source }, cx) {
    if (this.using) return;
    if (act === "again") this.read(cx);
    else if (this.way === "use") cx.spawn((cx) => this.use(source, cx));
    else {
      this.dialog.close();
      inTerminal(`Import ${nameOf(source.id)}`, "import", source.source);
    }
  }

  /** @param {Source} source @param {Context} cx */
  async use(source, cx) {
    const { way } = this, name = nameOf(source.id), shows = () => this.way === way && this.using === source;
    Object.assign(this, { using: source, error: "" });
    cx.notify();
    let error = "";
    try {
      await outlive(cx, () => useFolder(source.source));
      notify({ level: "success", title: `${name} is added`, body: "Workbench uses your folder where it is." });
    } catch (e) {
      error = errorText(e);
      if (!shows()) notify({ level: "error", title: `Cannot use the folder of ${name}`, body: sentence(error) });
    }
    if (!error) await this.accounts.load(cx);
    const shown = shows();
    this.using = null;
    if (error && shown) this.error = error;
    else if (shown) this.dialog.added(source.id, cx);
    cx.notify();
  }
}
