// Opens a file that a terminal names, such as src/main.ts:12:5, in its own tab.
// Files that the editor cannot show go to the next handler.
import { exec, readTextFile } from "herdr";
import { openFile } from "../../shared/window/files/open.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { LinkClick } from "herdr" */

// An SVG is text, but a click on an image is there to see it.
const IMAGE = /\.(avif|bmp|gif|heic|icns|ico|jpe?g|png|svg|tiff?|webp)$/i;

// A handler has no view, so nothing gives it a context that can wait.
const cx = /** @type {AsyncContext} */ ({ sleep: async (ms = 0) => { await exec("sleep", [String(ms / 1000)]); } });

/** @param {string} path */
async function isText(path) {
  if (IMAGE.test(path) || (await exec("test", ["-f", path])).code !== 0) return false;
  try {
    const text = await readTextFile(path);
    return text !== null && !text.includes("\0");
  } catch {
    return false; // not UTF-8, over 1 MiB, or not readable
  }
}

/** @param {LinkClick} click @returns {Promise<"handled" | "pass">} */
export async function handleLink({ link, source }) {
  // Herdr gives no path for a file on another machine.
  if (link.kind !== "file" || !link.path || !await isText(link.path)) return "pass";
  await openFile({ path: link.path, space: source.space, line: link.line, column: link.column }, cx);
  return "handled";
}
