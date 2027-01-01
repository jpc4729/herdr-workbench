// Reads which repos are in the projects folder, and keeps the pins of the user.
import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { failureOf } from "../errors.js";
import { projects, workbenchRoot } from "../paths.js";
import { CHECKOUTS, pinsOf, reposOf, withPin } from "./model.js";

const pinFile = () => `${workbenchRoot(appHome())}/pins`;

/** All repos, the pinned ones first. None without a projects folder. */
export async function readRepos() {
  const folder = projects(appHome());
  const [found, pins] = await Promise.all([exec("/bin/sh", ["-c", CHECKOUTS, "sh", folder]), readTextFile(pinFile())]);
  // `find` also fails for one closed folder, and lists the others.
  if (found.code !== 0 && !found.stdout) throw Error(failureOf(found, "Cannot read the projects folder"));
  return reposOf(found.stdout, pinsOf(pins), folder);
}

/** Pins or unpins a repo, and gives all pins in their order. The caller tells the others, see pins.js. @param {string} key @param {boolean} pinned */
export async function setPin(key, pinned) {
  const file = pinFile();
  for (let tries = 1; ; tries++) {
    const text = await readTextFile(file), pins = pinsOf(text), next = withPin(pins, key, pinned);
    if (next === pins) return pins;
    try {
      // This fails if another window changed the pins since the read.
      await writeTextFile(file, next.map((pin) => `${pin}\n`).join(""), text);
      return next;
    } catch (e) {
      if (tries === 3) throw e;
    }
  }
}
