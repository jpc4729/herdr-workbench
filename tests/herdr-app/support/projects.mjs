// What the projects folder has, for a fake `exec`.
import { CHECKOUTS } from "../../../herdr-app/shared/projects/model.js";

/** Whether a command lists the checkouts. */
export const listsCheckouts = (command, args) => command === "/bin/sh" && args[1] === CHECKOUTS;

/** What it prints for checkouts such as "kit/aspen/main". */
export const checkouts = (...paths) => ({ code: 0, stdout: paths.map((path) => `./${path}\0`).join(""), stderr: "" });
