// The pictures of an artifact. Herdr cannot show HTML, so artifact.py lets WebKit of macOS draw the page
// for the width of the pane and the look of the terminal. It also makes a clip of a video, which Herdr can play.
import { appHome, exec } from "herdr";
import { skillPath } from "../../../shared/paths.js";
import { runPython } from "../../../shared/scripts.js";
import { dataFolder } from "../../../shared/storage/folder.js";
import { copyPictures } from "../../../shared/storage/pictures.js";
import { openOutside } from "../../../shared/window/files/outside.js";

/** A place in the page that a click can open: a link, or the name of a file of the set. @typedef {{ kind: "link" | "image" | "video", x: number, y: number, width: number, height: number, to: string, label: string }} Spot */
/** In px for a pane of `width`. The tiles go from the top to the bottom. @typedef {{ width: number, height: number, tiles: { image: string, height: number }[], spots: Spot[] }} Drawing */

const DRAW = 120_000, CLIP = 240_000; // ms, more than artifact.py takes at most

/** @param {number} timeout @param {string[]} args */
const artifact = async (timeout, ...args) => JSON.parse(await runPython(skillPath(appHome(), "artifact/scripts/artifact.py"), args, timeout));

/** @param {string} id @param {number} width @param {string} look @param {() => boolean} wanted whether somebody still waits */
export async function draw(id, width, look, wanted) {
  const drawing = /** @type {Drawing} */ (await artifact(DRAW, "draw", id, String(width), look));
  if (wanted()) await copyPictures("artifacts", id, drawing.tiles.map((tile) => tile.image));
  return drawing;
}

/** The name of an animated picture of a video, or null if the video is too long for one. @param {string} id @param {string} video @param {() => boolean} wanted whether somebody still waits @returns {Promise<string | null>} */
export async function clipOf(id, video, wanted) {
  const { clip } = await artifact(CLIP, "clip", id, video);
  if (clip && wanted()) await copyPictures("artifacts", id, [clip]);
  return clip;
}

/** Open a link in the browser, or a file of the set in its app. @param {string} id @param {Spot} spot */
export async function openSpot(id, { kind, to }) {
  if (kind === "link" ? !to.startsWith("https://") : !/^\d+\.(png|jpg|webp|gif|mp4|mov)$/.test(to)) throw Error("This link is not valid.");
  await openOutside(kind === "link" ? to : `${dataFolder("artifacts")}/${id}/${to}`);
}

// The default browser. `open` alone starts what macOS chooses for a file, and each program of this user can write in the folder of a set.
const BROWSER = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js';

/** The page itself, to search in it or to print it. @param {string} id */
export async function openInBrowser(id) {
  const { stdout } = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", BROWSER]);
  await openOutside("-a", stdout.trim() || "Safari", `${dataFolder("artifacts")}/${id}/index.html`);
}
