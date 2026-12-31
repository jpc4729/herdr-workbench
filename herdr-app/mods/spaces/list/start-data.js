// The data the sidebar reads ahead for its rows and the workbench-start popup:
// workbench's pinned repos and the profiles that can start a session.
import { appHome, checking, exec, shared } from "herdr";
import { workbenchPath } from "../../../shared/paths.js";
import { profileList } from "../../../shared/sessions/profiles.js";
import { freshProfiles, pinnedRepos } from "./model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Pin } from "./model.js" */

/** @param {string} action @param {string} key */
export const pinData = (action, key) => exec(workbenchPath(appHome()), [`--${action}`, key]);

export class StartData {
  constructor() {
    /** @type {Pin[]} */
    this.pins = undefined; // the pinned repos, unset until the first good read
    /** @type {unknown} */
    this.pinStamp = undefined; // the pinsChanged stamp of the last read
    this.pinsAt = 0; // when the last read ended, 0 for never
    this.loadingPins = false;
    /** @type {{tsv: string, at: number}} */
    this.profileCache = null; // workbench's last list of profiles
    this.loadingProfiles = false;
  }

  // Check on first render and after a popup write. A hover also picks up
  // shell changes, at most once per 30 seconds, even after a failed scan.
  /** @param {Context} cx @param {boolean} hover @returns {void} */
  refreshPins(cx, hover = false) {
    if (checking() || this.loadingPins) return;
    const stamp = shared("workbench-start.pinsChanged");
    if (this.pinsAt && this.pinStamp === stamp && (!hover || Date.now() - this.pinsAt < 30_000)) return;
    this.loadingPins = true;
    cx.spawn(async (cx) => {
      const read = () => exec(workbenchPath(appHome()), ["--list", "pins"]).catch(/** @returns {null} */ () => null);
      let r = await read();
      // During apply the sidebar can reload before the new helper is installed.
      if (!this.pinsAt && r?.code !== 0) {
        await cx.sleep(2_000);
        r = await read();
      }
      this.loadingPins = false;
      // A write during discovery invalidates the result. Read again once.
      if (stamp !== shared("workbench-start.pinsChanged")) return this.refreshPins(cx);
      this.pinStamp = stamp;
      this.pinsAt = Date.now();
      if (r?.code !== 0) return;
      this.pins = pinnedRepos(r.stdout, appHome());
      cx.notify();
    });
  }

  // The usage of the profiles is the same in every local folder, and the popup reads the account
  // of the project itself. This runs in a folder that is no project. The popup parses it, and the rows count the accounts of a tool in it.
  // On a failed preload the popup retries and shows any error there.
  /** @param {Context} cx */
  preloadProfiles(cx) {
    if (this.loadingProfiles || freshProfiles(this.profileCache, Date.now())) return;
    this.loadingProfiles = true;
    cx.spawn(async (cx) => {
      try {
        const r = await profileList(appHome());
        if (r.code === 0 && r.stdout.trim()) this.profileCache = { tsv: r.stdout, at: Date.now() };
        cx.notify(); // the rows show the account of a tool that has several
      } catch {
        this.profileCache = null;
      } finally {
        this.loadingProfiles = false;
      }
    });
  }
}
