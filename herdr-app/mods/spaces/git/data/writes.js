// The commands that write in a checkout. They run on when the sidebar closes, so its locks must outlast them.
import { exec } from "herdr";
import { GIT_TIMEOUT } from "./git.js";

export class Writes {
  /** The commands that run now. @type {Set<{ timeout: number }>} */
  running = new Set();
  closed = false;

  checkOpen() {
    if (this.closed) throw new Error("The sidebar closed.");
  }

  /** Starts no more, and gives the time in ms after which even the longest one must be done. */
  close() {
    this.closed = true;
    return Math.max(GIT_TIMEOUT, ...[...this.running].map((command) => command.timeout));
  }

  /** @type {typeof exec} */
  exec = async (command, args, options) => {
    this.checkOpen();
    const run = { timeout: options?.timeout ?? 30_000 };
    this.running.add(run);
    try {
      return await exec(command, args, options);
    } finally {
      this.running.delete(run);
    }
  };
}
