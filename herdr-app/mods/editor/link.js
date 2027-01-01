// Opens a file that a terminal names, such as src/main.ts:12:5, in its own tab.
// Files that the editor cannot show go to the next handler.
import { run } from "herdr";
import { isText } from "./data/disk.js";

/** @import { LinkClick } from "herdr" */

// An SVG is text, but a click on an image is there to see it.
const IMAGE = /\.(avif|bmp|gif|heic|icns|ico|jpe?g|png|svg|tiff?|webp)$/i;

/** @param {LinkClick} click @returns {Promise<"handled" | "pass">} */
export async function handleLink({ link, source }) {
  // Herdr gives no path for a file on another machine.
  if (link.kind !== "file" || !link.path || IMAGE.test(link.path) || !await isText(link.path)) return "pass";
  // The tab bar opens it, because a handler has no context that can wait.
  run(`workbench-tabs.open:${JSON.stringify({ path: link.path, space: source.space, line: link.line, column: link.column })}`);
  return "handled";
}
