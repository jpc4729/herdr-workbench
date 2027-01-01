// What a click in the page opens: a link in the browser, a picture in its app, or a video, which plays in the pane.
import { notify } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { clipOf, openInBrowser, openSpot } from "../data/drawing.js";

/** @import { Context } from "gpui-kit" */
/** @import { Spot } from "../data/drawing.js" */
/** @import { Documents } from "./documents.js" */
/** @import { Page } from "./drawing.js" */

/** @param {string} what @param {Promise<void>} opening */
const open = (what, opening) => { opening.catch((e) => notify({ level: "error", title: `Cannot open the ${what}`, body: errorMessage(e) })); };

export class Opened {
  /** The video that plays, or that waits for its clip. @type {{ page: Page, video: string, clip: string } | null} */
  playing = null;
  /** The playing video under the pointer, which then shows how to stop it. */
  over = "";

  /** @param {Documents} documents */
  constructor(documents) {
    this.documents = documents;
  }

  /** The clip of this video, "" while it is made, or null if it does not play. @param {Page} page @param {Spot} spot */
  clip({ artifact: { id } }, { to }) {
    const { playing } = this;
    return playing?.page.artifact.id === id && playing.video === to ? playing.clip : null;
  }

  /** A video plays only while its document shows. */
  check() {
    if (this.playing && !this.shows(this.playing.page)) this.playing = null;
  }

  /** @param {Page} page */
  shows({ artifact: { id }, target }) {
    return this.documents.shows(id, target);
  }

  /** @param {Spot} spot @param {boolean} over @param {Context} cx */
  point({ to }, over, cx) {
    this.over = over ? to : "";
    cx.notify();
  }

  /** @param {Page} page @param {Spot} spot @param {Context} cx */
  press(page, spot, cx) {
    if (!this.shows(page)) return;
    const { id } = page.artifact;
    if (spot.kind !== "video") return open(spot.kind === "link" ? "link" : "picture", openSpot(id, spot));
    const playing = this.playing = this.clip(page, spot) === null ? { page, video: spot.to, clip: "" } : null;
    cx.notify();
    if (!playing) return;
    const current = () => {
      this.check();
      return this.playing === playing;
    };
    cx.spawn(async (cx) => {
      try {
        const clip = await clipOf(id, spot.to, current);
        if (!current()) return;
        if (clip) playing.clip = clip;
        else this.outside(page, spot, cx); // too long for the pane
      } catch (e) {
        if (!current()) return;
        this.playing = null;
        notify({ level: "error", title: "Cannot play the video", body: errorMessage(e) });
      }
      cx.notify();
    });
  }

  /** Leave the pane for the app of the video. @param {Page} page @param {Spot} spot @param {Context} cx */
  outside(page, spot, cx) {
    if (!this.shows(page)) return;
    this.playing = null;
    cx.notify();
    open("video", openSpot(page.artifact.id, spot));
  }

  /** The page itself, to search in it or to print it. @param {string} id */
  browser(id) {
    open("page", openInBrowser(id));
  }
}
