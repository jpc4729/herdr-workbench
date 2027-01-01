// The data the sidebar reads ahead for its rows and the workbench-start popup:
// the pinned repos and the accounts that can start a session.
import { appHome, checking, notify } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { pinsChanged, pinsStamp } from "../../../shared/projects/pins.js";
import { readRepos, setPin } from "../../../shared/projects/repos.js";
import { listChoices } from "../../../shared/sessions/profiles.js";

/** @import { Context } from "gpui-kit" */
/** @import { Repo } from "../../../shared/projects/model.js" */
/** @import { Choices } from "../../../shared/sessions/accounts.js" */

export class StartData {
  /** The pinned repos, unset until the first good read. @type {Repo[]} */
  pins = undefined;
  /** The stamp of the pins at the last read. @type {unknown} */
  pinStamp = undefined;
  pinsAt = 0; // when the last read ended, 0 for never
  loadingPins = false;
  /** The last list of accounts, of any age. @type {Choices | null} */
  profiles = null;
  profilesAt = 0;
  loadingProfiles = false;

  /** Herdr cancels the reads of a part that closes, so the next one starts them again. */
  renew() {
    this.loadingPins = this.loadingProfiles = false;
  }

  // Check on first render and after a popup write. A hover also picks up
  // shell changes, at most once per 30 seconds, even after a failed scan.
  /** @param {Context} cx @param {boolean} hover @returns {void} */
  refreshPins(cx, hover = false) {
    if (checking() || this.loadingPins) return;
    const stamp = pinsStamp();
    if (this.pinsAt && this.pinStamp === stamp && (!hover || Date.now() - this.pinsAt < 30_000)) return;
    this.loadingPins = true;
    cx.spawn(async (cx) => {
      const repos = await readRepos().catch(/** @returns {null} */ () => null);
      this.loadingPins = false;
      // A write during discovery invalidates the result. Read again once.
      if (stamp !== pinsStamp()) return this.refreshPins(cx);
      this.pinStamp = stamp;
      this.pinsAt = Date.now();
      if (!repos) return;
      this.pins = repos.filter(({ pinned }) => pinned);
      cx.notify();
    });
  }

  /** Keeps a repo in the list as the workbench-start popup does. The sidebar reads the pins again once the write lands. @param {string} key @param {boolean} kept as it is now @param {Context} cx */
  toggleKept(key, kept, cx) {
    cx.spawn(async (cx) => {
      try {
        await setPin(key, !kept);
        pinsChanged();
        this.refreshPins(cx);
      } catch (e) {
        notify({ title: `Cannot ${kept ? "take" : "keep"} ${key} ${kept ? "out of" : "in"} the list`, body: errorText(e), level: "error" });
      }
    });
  }

  /** The usage and the suggested profile can change while the sidebar stays open, so a list counts only for a while. */
  get freshProfiles() {
    const age = Date.now() - this.profilesAt;
    return age >= 0 && age < 30_000 ? this.profiles : null;
  }

  get accountIds() {
    return this.profiles?.rows.map(({ id }) => id) ?? [];
  }

  // The usage of the profiles is the same in every local folder, and the popup reads the account
  // of the project itself. This runs in a folder that is no project. The rows count the accounts of a tool in it.
  // On a failed preload the popup retries and shows any error there.
  /** @param {Context} cx */
  preloadProfiles(cx) {
    if (this.loadingProfiles || this.freshProfiles) return;
    this.loadingProfiles = true;
    cx.spawn(async (cx) => {
      try {
        const list = await listChoices(appHome()), last = this.accountIds;
        if (list.rows.length) Object.assign(this, { profiles: list, profilesAt: Date.now() });
        if (this.accountIds.join() !== last.join()) cx.notify(); // the rows show the account of a tool that has several
      } catch {
        this.profiles = null;
      } finally {
        this.loadingProfiles = false;
      }
    });
  }
}
