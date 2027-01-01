// Goes to the session of a hit: to its terminal, or in a new space that resumes it.
import { panes, run } from "herdr";
import { managedId } from "../../tools.js";
import { needAccounts, sessionCommand } from "../command.js";
import { request } from "../request.js";
import { liveByMachine } from "./known.js";
import { UUID, processKey, sameSession } from "./model.js";

/** @import { Hit, Live } from "../request.js" */

export const changed = () => new Error("The session changed. Search again.");
// Another terminal of the tool started, ended or changed during the checks. They can pass now.
class LiveChanged extends Error {}

// The program of another computer is in the home of its own user.
const THERE = /^(?:\/(?!\.\.?\/)[^/\x00-\x1f]+)+\/\.config\/herdr-app\/mods\/workbench-accounts\/scripts\/session\.py$/;

/** Whether this is the one command that resumes the session. @param {Hit} hit @param {unknown} argv */
function validResume({ machine, tool, profile, id }, argv) {
  if (!Array.isArray(argv) || !UUID.test(id) || !managedId(tool, profile)) return false;
  const expected = sessionCommand("resume", profile, id), [, , program] = argv;
  if (machine) {
    if (typeof program !== "string" || !THERE.test(program)) return false;
    expected[2] = program;
  }
  return argv.length === expected.length && expected.every((part, i) => argv[i] === part);
}

// Never turn a focus into a resume, or resume in a different folder or
// account. The helper validates the source and checks the tool's busy lock.
/** The last step, for a caller that still wants it after the checks. @param {Hit} hit */
export async function goTo(hit) {
  const { machine, terminal, tool } = hit;
  const candidates = () => (liveByMachine().get(machine) ?? []).filter((s) => s.tool === tool);
  const live = candidates();
  if (terminal) {
    const current = () => candidates().find((s) => s.terminal === terminal);
    const active = live.find((s) => s.terminal === terminal);
    if (!active || !hit.process || processKey(active) !== hit.process) throw changed();
    if (hit.id) {
      const data = await request(machine, { op: "identify", live: [active] });
      const now = data.live?.[0];
      // A row with no profile stands for its terminal, whose session may be unknown.
      const same = sameSession(hit, now) || (!hit.profile && now && !now.id);
      if (!same || processKey(current()) !== hit.process) throw changed();
    }
    return () => run(panes().some((p) => p.terminal === terminal) ? "pane.focus" : "terminal.peek", { terminal });
  }
  if (!hit.id || !hit.profile || !hit.cwd?.startsWith("/")) throw changed();
  if (live.length) {
    const data = await request(machine, { op: "identify", live });
    if (!Array.isArray(data.live)) throw changed();
    if (data.live.some(/** @param {Live} s */ (s) => sameSession(hit, s))) throw new Error("This session is already open.");
  }
  const { row, argv } = await request(machine, { op: "validate", key: hit.sourceKey });
  if (!sameSession(hit, row) || row.key !== hit.sourceKey || row.cwd !== hit.cwd || row.terminal
    || !validResume(hit, argv)) throw changed();
  if (!machine) await needAccounts();
  if (candidates().map(processKey).join() !== live.map(processKey).join()) throw new LiveChanged(changed().message);
  return () => run("space.new", { machine, folder: hit.cwd, argv });
}

/** The same for a session that no search just read, which the index can miss. Two that start together change what the other checked, so it tries again. @param {Hit} hit */
export async function goToSaved(hit) {
  await request(hit.machine, { op: "refresh", stage: "main" });
  for (let left = 4; ; left--) {
    try { return await goTo(hit); } catch (e) { if (!left || !(e instanceof LiveChanged)) throw e; }
  }
}
