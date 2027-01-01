// What the actions, loss and cleanup steps run: a pull request in the browser, or a request to the Git engine of the
// sidebar, which checks each removal again and reports it.
import { run, setShared } from "herdr";
import { cleanupRequest, lossOf, lossText, runRow, worktreeRequest } from "../model/actions.js";
import { cleanupInput } from "../model/step-rows.js";

/** @import { Context } from "gpui-kit" */
/** @import { ActionRow, PendingLoss } from "../model/actions.js" */
/** @import { Steps } from "./steps.js" */

export class Actions {
  /** What the loss step asks about. @type {PendingLoss | null} */
  pending = null;
  /** The branches that the cleanup leaves alone. @type {Set<string>} */
  unchecked = new Set();
  unsent = false; // it found no engine to run it

  /** @param {Steps} steps */
  constructor(steps) {
    this.steps = steps;
  }

  /** The step is new. */
  arrive() {
    this.unsent = false;
    this.unchecked = new Set();
  }

  /** @param {string} branch */
  toggle(branch) {
    if (!this.unchecked.delete(branch)) this.unchecked.add(branch);
  }

  // Runs the actions row `row`: a PR in the browser, else a removal, which
  // first asks in the loss step when it would lose work. Each needs git's
  // read, as its row's `off` says.
  /** @param {ActionRow} row @param {Context} cx */
  run(row, cx) {
    const { launch, reads: { lists: { actions: facts } } } = this.steps;
    if (!facts) return;
    if (row.act === "pr" || row.act === "create-pr") {
      if (!facts.repo) return;
      if (row.act === "pr") return launch.browsePr(["view", String(row.pr.number)], `Cannot open PR #${row.pr.number}`, facts, cx);
      return launch.browsePr(["create", "--head", facts.branch], "Cannot create a PR", facts, cx);
    }
    const loss = lossOf(row, facts);
    if (!loss) return this.send(worktreeRequest(row, facts, null, Date.now()));
    this.pending = { row, loss, text: lossText(row, loss, facts) };
    this.steps.go("loss", cx);
  }

  /** Runs the removal that the loss step asked about. */
  confirm() {
    this.send(worktreeRequest(this.pending.row, this.steps.reads.lists.actions, this.pending.loss, Date.now()));
  }

  cleanUp() {
    const { rows } = this.steps;
    if (runRow(rows)) this.send(cleanupRequest(cleanupInput(this.steps).facts, rows, Date.now()));
  }

  // Hands `request` to the engine of the sidebar copy that opened the popup
  // and closes it; the engine's toast reports.
  /** @param {ReturnType<typeof worktreeRequest> | ReturnType<typeof cleanupRequest>} request */
  send(request) {
    const { asked: { engine }, launch } = this.steps;
    this.unsent = !engine;
    if (!engine) return;
    launch.leave(() => {
      const command = `workbench-spaces.worktree-${engine}`;
      setShared(command, request);
      run(command);
    });
  }
}
