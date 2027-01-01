// The report of the shown session: the saved file, the checks that are open, and what their proofs need.
import { home, notify } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { tilde } from "../../../shared/paths.js";
import { belongsTo } from "../../../shared/sessions/record.js";
import { remember, savedSets } from "../../../shared/storage/saved-sets.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { openPicture } from "../data/proof.js";
import { nothing, readReport } from "../model/report.js";
import { Proofs } from "./proof.js";

/** @import { Context } from "gpui-kit" */
/** @import { Shown } from "../../../shared/sessions/session.js" */
/** @import { Check, Current } from "../model/report.js" */

const SavedReports = savedSets("checks", readReport);

export class ShownReport {
  /** @type {Current | null} */
  current = null;
  /** The session of `current`. @type {Shown | null} */
  shown = null;
  /** The checks that the user opened or closed, by the session and their key, so that a newer report keeps them. @type {Map<string, boolean>} */
  folds = new Map();
  saved = new SavedReports(() => panelShown("checks"));
  proofs = new Proofs(() => this.saved.shown());

  /** Call in `render`. It gives the reason if there is no report. @param {Shown} shown @param {Context} cx */
  now(shown, cx) {
    const { sets, failed, incomplete } = this.saved.now(cx), { work } = shown, session = work?.status === "ok" ? work.session : null;
    const own = session && sets?.find(({ owner }) => belongsTo(owner, session));
    const why = nothing({ own, failed, incomplete, loading: !sets }, shown, tilde(this.saved.folder, home()));
    Object.assign(this, { current: why ? null : own, shown });
    if (why) this.proofs.clear();
    else this.load(cx);
    return why;
  }

  /** @param {Context} cx */
  load(cx) {
    this.proofs.update(this.current, this.shown, (check) => this.isOpen(check), cx);
  }

  /** @param {Check} check */
  keyOf({ key }) {
    const { tool, profile, id } = this.current.owner;
    return `${tool} ${profile} ${id} ${key}`;
  }

  /** @param {Check} check */
  isOpen(check) {
    return this.folds.get(this.keyOf(check)) ?? check.failed;
  }

  /** @param {Check} check @param {Context} cx */
  fold(check, cx) {
    if (!this.current) return; // it went away since the last draw
    const open = !this.isOpen(check);
    remember(this.folds, this.keyOf(check), open);
    if (open && check.command) this.proofs.retry(check.command);
    this.load(cx);
    cx.notify();
  }

  /** @param {string} report its ID @param {string} image */
  openPicture(report, image) {
    openPicture(report, image).catch((e) => notify({ title: "Cannot open the picture", body: errorMessage(e), level: "error" }));
  }
}
