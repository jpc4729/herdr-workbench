// What becomes a toast of Spaces.

/** @typedef {Parameters<typeof import("herdr").notify>[0]} Toast */

/** Why a request runs nothing. `reason` ends the title of the warning, `body` is its text and `action` what a click on it runs. */
export class Refusal extends Error {
  /** @param {string} reason @param {string} [body] @param {Toast["action"]} [action] */
  constructor(reason, body, action) {
    super(reason);
    this.body = body;
    this.action = action;
  }
}
