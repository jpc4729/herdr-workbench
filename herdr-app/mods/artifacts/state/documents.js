// The documents of the session beside the pane, and the one that the user chose.
import { run } from "herdr";
import { shownTarget, targetKey } from "../../../shared/sessions/live/target.js";
import { SessionData } from "../../../shared/sessions/session.js";
import { belongsTo } from "../../../shared/sessions/record.js";
import { remember, savedSets } from "../../../shared/storage/saved-sets.js";
import { NO_ARTIFACT, artifactPane } from "../../../shared/window/layout/artifact-pane.js";
import { onMac } from "../../../shared/window/platform.js";
import { NEEDS_MAC, nothing, readArtifact } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Owner } from "../../../shared/sessions/record.js" */
/** @import { Artifact } from "../model.js" */

const SavedArtifacts = savedSets("artifacts", readArtifact);

/** @param {Owner} owner */
const sessionKey = ({ tool, profile, id }) => JSON.stringify([tool, profile, id]);

export class Documents {
  /** Of the shown session, the newest first. @type {Artifact[]} */
  list = [];
  /** The terminal of that session. */
  target = "";
  /** For each session, the document that the user chose, or "" for the newest one. @type {Map<string, { newest: string, name: string }>} */
  choices = new Map();

  constructor() {
    const pane = artifactPane();
    this.saved = new SavedArtifacts(() => {
      const active = artifactPane();
      return Boolean(active && (!pane || pane.pane === active.pane));
    });
    // The pane is no panel of the layout, so it says itself if it shows.
    this.session = new SessionData("artifacts", { tree: false, visible: () => this.visible() });
  }

  visible() {
    return this.saved.shown();
  }

  /** Call in `render`. It gives the reason if there are none. @param {Context} cx */
  read(cx) {
    if (!onMac()) return NEEDS_MAC;
    const shown = this.session.now(cx), { sets, failed, incomplete } = this.saved.now(cx), { target, work } = shown;
    const own = work?.status === "ok" && sets ? sets.filter(({ owner }) => belongsTo(owner, work.session)) : [];
    const why = nothing({ own, failed, incomplete, loading: !sets }, shown);
    this.list = why ? [] : own.filter(({ title }) => title);
    this.target = target ? targetKey(target) : "";
    return why;
  }

  /** The document to show. A newer save shows at once. */
  chosen() {
    const [newest] = this.list;
    if (!newest) return null;
    const key = sessionKey(newest.owner);
    if (this.choices.get(key)?.newest !== newest.id) remember(this.choices, key, { newest: newest.id, name: "" });
    const chosen = this.choices.get(key).name;
    return this.list.find(({ name }) => name === chosen) ?? newest;
  }

  /** Whether the user still sees this document. The terminal can change before the next render. @param {string} id @param {string} target */
  shows(id, target) {
    if (!this.visible() || this.target !== target || this.chosen()?.id !== id) return false;
    const now = shownTarget();
    return Boolean(now) && targetKey(now) === target;
  }

  /** @param {Artifact} artifact @param {Context} cx */
  choose({ owner, name }, cx) {
    remember(this.choices, sessionKey(owner), { newest: this.list[0].id, name });
    cx.notify();
  }

  /** @param {number} by @param {Context} cx */
  step(by, cx) {
    const next = this.list[this.list.indexOf(this.chosen()) + by];
    if (next) this.choose(next, cx);
  }

  /** The header of the pane has the title of the document. @param {Context} cx */
  nameThePane(cx) {
    const titleNow = () => this.chosen()?.title ?? NO_ARTIFACT, title = titleNow();
    if (artifactPane()?.name === title) return;
    cx.timer.after(0, () => {
      const pane = artifactPane();
      if (pane && this.visible() && titleNow() === title && pane.name !== title) run("pane.rename", { pane: pane.pane, name: title });
    });
  }
}
