// The limits of the accounts, from the last read.
import { errorMessage } from "../../../../shared/errors.js";
import { listAccounts } from "../../../../shared/sessions/profiles.js";
import { sentence } from "../../../../shared/words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../../shared/sessions/accounts.js" */

export class Limits {
  /** @type {Account[] | null} */
  accounts = null;
  /** Why the last read failed. */
  error = "";
  loading = false;

  /** @param {Context} cx */
  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        this.accounts = await listAccounts();
        this.error = "";
      } catch (error) {
        this.error = sentence(errorMessage(error));
      }
      this.loading = false;
      cx.notify();
    });
  }
}
