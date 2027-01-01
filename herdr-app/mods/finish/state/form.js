// The answers in the Commit form, and the one request that its button sends.
import { InputState, ScrollHandle, VirtualListScrollHandle } from "gpui-base";
import { closeOverlay, run, setShared } from "herdr";
import { groupRows } from "../../../shared/git/checkout/groups.js";
import { MessageField } from "../../../shared/ui/controls/message.js";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { shortName } from "../../../shared/words.js";
import { replyTo } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Action, ReviewProps } from "../model.js" */

const CHOICES = 1, FIELDS = 3; // their places in the form: the checkout is before the choices, and the files are before the fields
const PAGE = 10; // files

export class Form {
  /** @type {Action | undefined} */
  action;
  /** The field with the keyboard. @type {"message" | "branch" | ""} */
  typing = "";
  closed = false;
  scroll = ScrollHandle.new();
  /** The list of files, which the keys scroll. */
  files = { scroll: VirtualListScrollHandle.new(), at: 0 };

  /** @param {ReviewProps | null} given without a branch, Herdr gives nothing */
  constructor(given) {
    /** @type {ReviewProps} */
    const review = this.review = { entries: [], files: 0, staged: 0, untracked: 0, into: shortName(given?.branch ?? ""), ...given }, { entries } = review;
    this.rows = groupRows({ staged: entries.filter((entry) => entry.staged), changes: entries.filter((entry) => entry.changes) });
    this.branch = InputState.new({ placeholder: review.rule?.help || "restore-filters" });
    this.branch.on("change", (_e, cx) => cx.notify());
    followTyping(this.branch, (on) => this.focused("branch", on));
    this.message = new MessageField({
      placeholder: "Describe the change", rows: [2, 8], changed: (cx) => cx.notify(), focus: (on) => this.focused("message", on),
      // Tab goes on to the next control, also from a field that grows. Cmd+Enter confirms from here.
      send: (text, cx) => {
        this.message.set(text);
        this.confirm();
        cx.notify();
      },
    });
    const { message, action, branch } = review.draft ?? {};
    this.action = action;
    if (message) this.message.set(message);
    if (branch) this.branch.set_value(branch);
  }

  /** @param {"message" | "branch"} field @param {boolean} on */
  focused(field, on) {
    this.typing = on ? field : "";
    // For a PR, the branch is before the message.
    if (on) this.scroll.scroll_to_item(field === "message" && this.action === "pr" ? FIELDS + 1 : FIELDS);
  }

  /** Whether the key scrolls the files. @param {string} key */
  scrollFiles(key) {
    const { files } = this, last = this.rows.length - 1, to = { up: files.at - 1, down: files.at + 1, pageup: files.at - PAGE, pagedown: files.at + PAGE, home: 0, end: last }[key];
    if (to === undefined) return false;
    files.at = Math.max(0, Math.min(last, to));
    files.scroll.scroll_to_item(files.at);
    return true;
  }

  /** @param {Action} action @param {Context} cx */
  choose(action, cx) {
    this.action = action;
    this.scroll.scroll_to_item(CHOICES);
    cx.notify();
  }

  answers() { return { message: this.message.input.value(), action: this.action, branch: this.branch.value().trim() }; }

  reply() { return replyTo(this.review, this.answers()); }

  cancel = () => {
    this.closed = true;
    closeOverlay(this.review.overlay);
  };

  confirm() {
    if (this.closed) return;
    const { request, expired } = this.reply(), { command: { name }, again } = this.review;
    if (expired) {
      // The sidebar reads the branch again and opens a new dialog with these answers. Nothing is confirmed by this.
      setShared("workbench-finish.again", { ...again, at: Date.now(), draft: this.answers() });
      run("workbench-spaces.finish");
    } else if (request) {
      setShared("workbench-spaces.finish", { command: name.slice("workbench-spaces.".length), ...request });
      run(name);
    } else return;
    this.cancel();
  }
}
