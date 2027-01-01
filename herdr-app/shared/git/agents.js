// Which agents can change the files of a checkout.
import { within } from "../paths.js";

/**
 * Whether an agent in `dir` is above a checkout and can edit it. `above` is the folder of the terminal, if the checkout is only below it, and `paths` are the ways to the checkout:
 * one can go through a link.
 * @param {string | null | undefined} dir @param {string | undefined} above @param {(string | undefined)[]} paths
 */
export const holds = (dir, above, paths) => within(dir, above) && paths.some((path) => within(path, dir));

/** Whether an agent works or waits, so that it can go on to edit. @param {string | null | undefined} status */
export const isBusy = (status) => status === "working" || status === "blocked";
