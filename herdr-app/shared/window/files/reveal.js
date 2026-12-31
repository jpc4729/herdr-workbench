// Shows a file in Finder, or on Linux its folder in the file manager.
import { exec, window } from "herdr";

export const onMac = () => window()?.platform === "macos";

/** What a menu calls it. */
export const revealLabel = () => onMac() ? "Reveal in Finder" : "Open the folder";

/** @param {string} path @param {string} folder the folder that Linux opens */
export async function reveal(path, folder) {
  const { code, stderr } = onMac() ? await exec("open", ["-R", path]) : await exec("xdg-open", [folder]);
  if (code !== 0) throw Error(stderr.trim() || "The file manager did not open.");
}
