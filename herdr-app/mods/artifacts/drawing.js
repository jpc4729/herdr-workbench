// The pictures of an artifact. Herdr cannot show HTML, so artifact.py lets WebKit of macOS draw the page
// for the width of the pane and the look of the terminal. It also makes a clip of a video, which Herdr can play.
import { appHome, exec, settings } from "herdr";
import { picturePath } from "../../shared/storage/previews.js";
import { dataHome, workbenchRoot } from "../../shared/paths.js";

/** @import { Color } from "gpui-kit" */
/** A place in the page that a click can open: a link, or the name of a file of the set. @typedef {{ kind: "link" | "image" | "video", x: number, y: number, width: number, height: number, to: string, label: string }} Spot */
/** In px for a pane of `width`. The tiles go from the top to the bottom. @typedef {{ width: number, height: number, tiles: { image: string, height: number }[], spots: Spot[] }} Drawing */

const DRAW = 120_000, CLIP = 240_000; // ms, more than artifact.py takes at most

/** @param {number} timeout @param {string[]} args */
async function artifact(timeout, ...args) {
  const { code, stdout, stderr } = await exec("python3", ["-I", `${workbenchRoot(appHome())}/skills/artifact/scripts/artifact.py`, ...args], { timeout });
  if (code !== 0) throw Error(stderr.trim().split("\n").at(-1) || "The drawing took too long.");
  return JSON.parse(stdout);
}

/** The font, the size and the colors of the terminal, as artifact.py wants them. @param {Record<string, Color>} t */
export function lookOf(t) {
  const { font_family: font, font_size: size, terminal_line_height: line, zoom } = settings();
  // Two pixels for each point of a Retina display, and more if the window is enlarged.
  return JSON.stringify({ font, size, line, scale: Math.min(6, 2 * (Number(zoom) || 1)), colors: {
    background: t.background, foreground: t.terminal_foreground ?? t.foreground, muted: t.muted, border: t.border, raised: t.raised, accent: t.accent, green: t.ansi2, red: t.ansi9, yellow: t.ansi3,
  } });
}

/** @param {string} id @param {number} width @param {string} look @returns {Promise<Drawing>} */
export const draw = (id, width, look) => artifact(DRAW, "draw", id, String(width), look);

/** The name of an animated picture of a video, or null if the video is too long for one. @param {string} id @param {string} video @returns {Promise<string | null>} */
export const clipOf = async (id, video) => (await artifact(CLIP, "clip", id, video)).clip;

/** @param {string} id @param {string} file */
export const fileOf = (id, file) => picturePath("artifacts", id, file);

/** @param {string[]} args of `open` */
async function open(...args) {
  const { code, stderr } = await exec("/usr/bin/open", args);
  if (code !== 0) throw Error(stderr.trim() || "macOS did not open it.");
}

/** Open a link in the browser, or a file of the set in its app. @param {string} id @param {Spot} spot */
export async function openSpot(id, { kind, to }) {
  if (kind === "link" ? !to.startsWith("https://") : !/^\d+\.(png|jpg|webp|gif|mp4|mov)$/.test(to)) throw Error("This link is not valid.");
  await open(kind === "link" ? to : `${dataHome(appHome())}/data/artifacts/${id}/${to}`);
}

// The default browser. `open` alone starts what macOS chooses for a file, and each program of this user can write in the folder of a set.
const BROWSER = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js';

/** The page itself, to search in it or to print it. @param {string} id */
export async function openInBrowser(id) {
  const { stdout } = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", BROWSER]);
  await open("-a", stdout.trim() || "Safari", `${dataHome(appHome())}/data/artifacts/${id}/index.html`);
}
