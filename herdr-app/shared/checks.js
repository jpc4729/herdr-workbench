// The rules that say which checks of a session are done, old, missing or
// unknown. They use only the reader's reply and the Git changes of one checkout.
// A check is done only if nothing can have changed after it started. What the
// record cannot tell is unknown, and never missing.

/** @typedef {{ id: string, start: number, end: number | null, state: "done" | "running" | "stopped", report?: string }} Run */
/** `recorded`: its own steps are in the record. @typedef {{ id: string, type: string, name: string, model: string, recorded: boolean, runs: Run[] }} Agent */
/** `agent` is "" for the main session. @typedef {{ id: string, agent: string, at: number, end: number | null, state: Run["state"] }} Recorded */
/** `cut`: `text` is only its start. @typedef {Recorded & { kind: "prompt", text: string, cut?: boolean, images: number }} Prompt */
/** `more` counts the files that the reply left out. @typedef {Recorded & { kind: "edit", files: { path: string, added: number, removed: number }[], more?: number }} FileEdit */
/** `masked`: the shell hid the exit code. `folder` is the real path where the command ran, or null if the reader cannot tell. @typedef {Recorded & { kind: "command", text: string, cut?: boolean, cwd: string, folder: string | null, exit: number | null, test: boolean, masked: boolean }} Command */
/** @typedef {Recorded & { kind: "image", path: string }} ImageView */
/** @typedef {Recorded & { kind: "tool", name: string, text: string, cut?: boolean, images: number }} ToolCall */
/** @typedef {Prompt | FileEdit | Command | ImageView | ToolCall} Step */
/** `last`: when the last edit ended. @typedef {{ path: string, checkout: string | null, added: number, removed: number, edits: number, last: number }} Edited */
/** All edits in one checkout, or outside of all of them. @typedef {{ path: string | null, files: number, added: number, removed: number, last: number }} Checkout */
/** The reply of `work` in workbench-search. @typedef {{ status: "ok", session: { id: string, tool: string, profile: string, start: number | null, end: number | null }, steps: Step[], files: Edited[], checkouts: Checkout[], agents: Agent[], tests: Command[], cut: { steps: number, files: number, agents: number, tests: number } }} Work */
/** Why there is no reply. @typedef {{ status: "unknown", reason: string }} Unknown */
/** `path` is in the checkout. Git counts no lines of a new or binary file. @typedef {{ path: string, added: number | null, removed: number | null, changed: number }} Changed */
/** The changes of a checkout since the session started. `repo` is its common Git folder. `head` is null with no commit, and `ref` also for a detached HEAD. `nested` are the checkouts inside it where a test ran. @typedef {{ root: string, repo: string | null, head: string | null, ref: string | null, files: Changed[], nested: string[] }} Tree */

/** @typedef {"failed" | "old" | "missing" | "hidden" | "unknown" | "none" | "done"} State */
/** `text` says the state in words, and `ran` if an agent has finished. @typedef {{ id: string, name: string, state: State, text: string, details: string[], ran?: boolean }} Row */
/** @typedef {"session" | "unknown" | "outside" | "absent"} Source */
/** @typedef {{ path: string, added: number | null, removed: number | null, source: Source }} File */
/** `elsewhere` are the edits outside of the compared checkout, and all of them if there is none. @typedef {{ rows: Row[], files: File[], count: number, added: number, removed: number, elsewhere: Edited[] }} Checks */

/** The gaps first. @type {State[]} */
const ORDER = ["failed", "old", "missing", "hidden", "unknown", "none", "done"];
/** @param {State} state */
export const isGap = (state) => ORDER.indexOf(state) < ORDER.indexOf("none");

const REASONS = new Map([
  ["tool", "The panel can read only Claude Code and Codex sessions."],
  ["session", "The panel cannot tell which session this terminal shows."],
  ["unreadable", "The panel cannot read the record of this session."],
]);

/** Why the reader could not read the session. @param {Unknown} unknown */
export const reasonOf = ({ reason }) => REASONS.get(reason) ?? reason;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]; // Herdr has no names of months

/** @param {number} at @param {number} now */
export function clock(at, now) {
  const date = new Date(at), time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  return date.toDateString() === new Date(now).toDateString() ? time : `${time} on ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** @param {{ added: number | null, removed: number | null }} counts */
export const lines = ({ added, removed }) => `+${(added ?? 0).toLocaleString("en")} −${(removed ?? 0).toLocaleString("en")}`;

/** @param {string} path @param {string} folder */
export const inside = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** The checkout to compare: the terminal's, unless the session edited only others. @param {Work} work @param {string | null} top the checkout of the terminal's folder */
export function checkoutOf({ checkouts }, top) {
  const edited = checkouts.flatMap(({ path }) => path === null ? [] : [path]);
  return top !== null && edited.includes(top) ? top : edited[0] ?? top;
}

/** Where a test ran: in this checkout, or not. "" if the reader cannot tell. A checkout inside this one has its own checks. @param {string | null} folder @param {Tree} tree @returns {"here" | "elsewhere" | ""} */
function placeOfTest(folder, { root, nested }) {
  if (!folder) return "";
  return inside(folder, root) && !nested.some((path) => inside(folder, path)) ? "here" : "elsewhere";
}

/** @typedef {{ id: string, from: number, to: number }} Span */
/** When the session could change files with no record of the edit. @param {Work} work @returns {Span[]} */
function spans({ session, steps, agents, cut }) {
  const start = session.start ?? 0;
  return [
    ...steps.filter(({ kind }) => kind === "command" || kind === "tool").map(({ id, at, end }) => ({ id, from: at, to: end ?? Infinity })),
    ...agents.filter((agent) => !agent.recorded).flatMap(({ runs }) => runs.map(({ id, start, end }) => ({ id, from: start, to: end ?? Infinity }))),
    // The reply left out the oldest steps, or some files.
    ...cut.steps ? [{ id: "", from: start, to: steps[0]?.at ?? Infinity }] : [],
    ...cut.files ? [{ id: "", from: start, to: Infinity }] : [],
  ];
}

/** A change that no edit in the record explains. @typedef {{ path: string, at: number, spans: Span[] }} Trace */

/** Compare the session's edits with the checkout. `edits` is undefined if it has none, and `known` is false if the reply had no space for them. @param {Work} work @param {Tree} tree */
export function compare(work, tree) {
  const { checkouts, cut } = work, edits = checkouts.find(({ path }) => path === tree.root);
  const own = new Map(work.files.filter(({ checkout }) => checkout === tree.root).map((file) => [file.path.slice(tree.root.length + 1), file]));
  const all = spans(work);
  /** @type {Trace[]} */
  const traces = [];
  /** @type {File[]} */
  const files = tree.files.map(({ path, added, removed, changed }) => {
    const edit = own.get(path);
    own.delete(path);
    const during = edit && changed <= edit.last ? [] : all.filter(({ from, to }) => from <= changed && changed <= to);
    if (during.length) traces.push({ path, at: changed, spans: during });
    if (!edit) return { path, added, removed, source: during.length ? "unknown" : "outside" };
    return { path, added: added ?? edit.added, removed: removed ?? edit.removed, source: "session" };
  });
  // Undone, ignored by Git, or on another branch now.
  for (const [path, { added, removed }] of own) files.push({ path, added, removed, source: "absent" });
  return { files, traces, edits, known: Boolean(edits) || checkouts.reduce((sum, { files }) => sum + files, 0) >= work.files.length + cut.files };
}

/** The last change after a run. `path` is null for an edit, else a command may have changed that file. @typedef {{ at: number, path: string | null }} Change */
/** Whether only the run itself can have changed the file. A server that still runs does not count. @param {string | null} id of the run @param {Trace} trace */
const ownChange = (id, { spans }) => spans.some((span) => span.id === id) && spans.every((span) => span.id === id || span.to === Infinity);

/** What changed after a run or a picture, which has no `id`, or null. @param {{ id: string | null, start: number }} run @param {Checkout | undefined} edits @param {Trace[]} traces @returns {Change | null} */
export function changedAfter({ id, start }, edits, traces) {
  // A test can write files too. That does not make its own run old, unless another command ended after the change.
  const trace = traces.filter((trace) => trace.at >= start && !ownChange(id, trace)).sort((a, b) => b.at - a.at)[0];
  if (edits && edits.last >= start && !(trace && trace.at > edits.last)) return { at: edits.last, path: null };
  return trace ? { at: trace.at, path: trace.path } : null;
}

/** Whether a command can do more than one thing. Only a `cd` before it counts as part of it. Text in quotes can be a script, so a sign in it counts too. @param {{ text: string, cut?: boolean }} command */
function hasMore({ text, cut }) {
  const one = text.trim().replace(/^cd\s+(?:"[^"$`]+"|'[^']+'|[^\s;&|"'$`\\]+)\s*(?:&&|;|\n)/, "").replace(/\\\n/g, " ").replace(/[<>]&|&>/g, " ");
  return Boolean(cut) || /[;&|\n`]|[$<>]\(/.test(one);
}

/** A file that changed during a command that can do more than the check, or "". The record has one time for all of the command, so nobody can tell if the change was after the check. @param {{ id: string, text: string, cut?: boolean }} run @param {Trace[]} traces */
export const changedDuring = (run, traces) => hasMore(run) && traces.find((trace) => ownChange(run.id, trace))?.path || "";

/** @param {string} path that changed during the command @param {string} check */
export const duringText = (path, check) => `The command can do more than ${check}, so nobody can tell if ${path} changed before or after it.`;

/** @param {Change} change @param {number} now */
export const changeText = ({ at, path }, now) => path === null ? `The last edit was at ${clock(at, now)}.` : `A command may have changed ${path} at ${clock(at, now)}.`;

/** @typedef {{ edits: Checkout | undefined, traces: Trace[], changed: boolean, now: number }} Facts */

/** @param {Work} work @param {Facts} facts @returns {Row} */
function reviewRow(work, facts) {
  // Native reviewers and Workbench templates such as codex-reviewer.
  const runs = work.agents.filter(({ type }) => type.split("-").at(-1) === "reviewer").flatMap(({ runs }) => runs).sort((a, b) => b.start - a.start);
  const last = runs.find(({ state }) => state === "done");
  const review = { id: "review", name: "Review", ran: Boolean(last) };
  // A new review replaces earlier ones, but parallel reviews count together.
  const current = runs.filter((run) => run.state === "running" || run.state === "done" && (run.end ?? run.start) >= last.start);
  const results = current.map((run) => reviewResult(run, facts));
  if (work.cut.agents && !results.some(({ state }) => state === "failed")) {
    return { ...review, state: "unknown", text: "Some agents are left out", details: ["Read the review results in the session."] };
  }
  if (!current.length) return { ...review, state: facts.changed ? "missing" : "none", text: facts.changed ? "Not reviewed yet" : "No changes to be reviewed", details: [] };
  const [first, ...others] = results.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return { ...review, ...first, details: [...first.details, ...others.flatMap(({ text, details }) => [text, ...details])] };
}

/** @param {Run} run @param {Facts} facts @returns {Pick<Row, "state" | "text" | "details">} */
function reviewResult(run, { edits, traces, changed, now }) {
  /** @param {State} state @param {string} text @param {string[]} details */
  const row = (state, text, ...details) => ({ state, text, details });
  if (run.state === "running") return row("unknown", "Review in progress", `A reviewer started at ${clock(run.start, now)} and has not finished.`);

  // A completed turn alone says nothing about the outcome. Only the final line gives the verdict.
  const report = run.report?.trim() ?? "", verdict = /(?:^|\n)VERDICT: (ready|not ready) \| (.+)$/.exec(report);
  const findings = short(report.slice(0, verdict?.index));
  const change = changedAfter({ id: null, start: run.start }, edits, traces), at = clock(run.end ?? run.start, now);
  const reason = verdict && short(change ? `The reviewer said “${verdict[1]}” for the earlier work. ${verdict[2]}` : verdict[2]);
  const details = [reason, findings].filter(Boolean);
  if (change) return row("old", `Not reviewed since the last ${change.path === null ? "edit" : "change"}`, `This review started at ${clock(run.start, now)}. ${changeText(change, now)}`, ...details);
  if (!verdict) return row("unknown", `No verdict at ${at}`, ...details, "Read the review in the session.");
  if (verdict[1] === "not ready") return row("failed", `Not ready at ${at}`, ...details);
  return row("done", `Ready at ${at}${changed ? ", after the last edit" : ""}`, ...details);
}

/** On one line, and not too long. @param {string} text */
export function short(text) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

// The shell found no program, so no test ran.
/** @param {Command} test */
const ran = ({ exit }) => exit !== 126 && exit !== 127;
/** @param {Command} test */
const hidden = ({ exit, masked }) => masked || exit === null;

/** @param {Command} test */
const failed = (test) => !hidden(test) && test.exit !== 0;

/** @param {Command} test */
const resultOf = (test) => hidden(test) ? "had a hidden result" : test.exit === 0 ? "passed" : `failed with exit code ${test.exit}`;

/**
 * The test to show of those in an unknown folder, which can be of this checkout: a failure that counts, or one newer than `last`.
 * @param {Command[]} lost the newest first @param {Command | undefined} last @param {(test: Command) => unknown} changeAfter
 */
function strayOf(lost, last, changeAfter) {
  /** @param {Command} test */
  const passedLater = (test) => !test.cut && lost.some((later) => later.at > test.at && later.text === test.text && later.cwd === test.cwd && later.exit === 0 && !hidden(later));
  const failure = lost.find((test) => failed(test) && !changeAfter(test) && !passedLater(test));
  return { failure, stray: failure ?? lost.find((test) => !last || test.at > last.at) };
}

/** @param {Work} work @param {Facts} facts @param {Tree} tree @returns {Row} */
function testRow(work, { edits, traces, changed, now }, tree) {
  const { root } = tree;
  /** @param {ReturnType<typeof placeOfTest>} place */
  const testsOf = (place) => work.tests.filter((test) => placeOfTest(test.folder, tree) === place).sort((a, b) => b.at - a.at);
  /** @param {Command} test */
  const ended = (test) => test.state === "done" && ran(test);
  const tests = testsOf("here"), finished = tests.filter(ended);
  const last = finished[0], open = tests.find(({ state }) => state === "running");
  /** @param {Command} test */
  const changeAfter = (test) => changedAfter({ id: test.id, start: test.at }, edits, traces);
  const running = open && (!last || open.at > last.at) ? [`A test started at ${clock(open.at, now)} and has not finished.`] : [];
  const { failure: lostFailure, stray } = strayOf(testsOf("").filter(ended), last, changeAfter);
  const strays = stray ? [`Nobody can tell which folder the test at ${clock(stray.at, now)} ran in, so it does not count. It ${resultOf(stray)}.`, short(stray.text)] : [];
  /** @param {State} state @param {string} text @param {string[]} details @returns {Row} */
  const row = (state, text, ...details) => ({ id: "tests", name: "Tests", state, text, details: [...details, ...strays, ...running] });
  const { cut } = work, left = `The session has too many tests to show here. ${cut.tests.toLocaleString("en")} are left out, and one of them can have failed.`;
  if (!last) {
    if (!changed) return row("none", "No changes to test");
    if (stray) return row("unknown", "Run, but in an unknown folder");
    return cut.tests ? row("unknown", "Some tests are left out", left) : row("missing", "Not run yet");
  }

  const change = changeAfter(last), at = clock(last.end ?? last.at, now);
  if (change) {
    return row("old", `Not run since the last ${change.path === null ? "edit" : "change"}`, `The last run started at ${clock(last.at, now)} and ${resultOf(last)}. ${changeText(change, now)}`, short(last.text));
  }
  // Only a pass of the same command in the same folder undoes a failure, not a hidden result. A cut text can be of another one.
  const newest = new Map(finished.filter((test) => !hidden(test)).reverse().map((test) => [JSON.stringify([test.folder, test.text, test.cut ? test.id : ""]), test]));
  const commands = [...newest.values()].reverse();
  const failure = commands.find((test) => failed(test) && !changeAfter(test));
  if (failure) {
    const again = finished.some((test) => test.at > failure.at && test.folder === failure.folder && test.text === failure.text);
    const why = again && failure.cut ? "nobody can tell if it was the same one, because the record shows only the start of this long command" : again ? "the later result of this command is hidden" : `this command did not run again in ${failure.folder === root ? "the top folder" : failure.folder.slice(root.length + 1)}`;
    const later = last.exit === 0 && !last.masked ? [`A later test passed, but ${why}.`] : [];
    return row("failed", `Failed with exit code ${failure.exit} at ${clock(failure.end ?? failure.at, now)}`, ...later, short(failure.text));
  }
  if (hidden(last)) return row("hidden", `Result hidden at ${at}`, last.masked ? "The command hides if the test failed. Run it with no pipe and nothing after it." : "The record has no exit code for it.", short(last.text));
  if (cut.tests) return row("unknown", `Passed at ${at}, but some tests are left out`, left, short(last.text));
  if (lostFailure) return row("unknown", `Passed at ${at}, but a test failed in an unknown folder`, short(last.text));
  const during = changedDuring(last, traces);
  if (during) return row("unknown", `Passed at ${at}, but a file changed during the command`, duringText(during, "the test"), short(last.text));
  const old = commands.find(changeAfter);
  if (old) return row("old", `Passed at ${at}, but another test is old`, short(last.text), `This test last ran in ${old.folder} at ${clock(old.at, now)} and ${resultOf(old)}.`, short(old.text));
  return row("done", `Passed at ${at}${changed ? ", after the last edit" : ""}`, short(last.text));
}

/**
 * The rows, the gaps first, and the files behind them. `tree` is null if Git cannot give the changes.
 * @param {Work | Unknown} work @param {Tree | null} tree @param {number} now @returns {Checks}
 */
export function checks(work, tree, now) {
  /** @param {string} reason @returns {Checks} */
  const unknown = (reason) => ({
    rows: [{ id: "review", name: "Review" }, { id: "tests", name: "Tests" }].map(({ id, name }, i) => ({ id, name, state: "unknown", text: "Unknown", details: i ? [] : [reason] })),
    files: [], count: 0, added: 0, removed: 0, elsewhere: work.status === "ok" ? work.files.filter(({ checkout }) => checkout !== tree?.root) : [],
  });
  if (work.status !== "ok") return unknown(reasonOf(work));
  if (!tree) return unknown("Checks needs a Git checkout that it can read.");
  const { cut } = work, { files, traces, edits, known } = compare(work, tree);
  // The reply has no space for the edits of very many checkouts.
  if (!known) return unknown("This session edited too many checkouts to compare.");

  const own = files.filter(({ source }) => source === "session" || source === "absent");
  // Edits that the reply cut have only a sum.
  const total = cut.files && edits ? { count: edits.files, added: edits.added, removed: edits.removed }
    : { count: own.length, added: own.reduce((sum, { added }) => sum + (added ?? 0), 0), removed: own.reduce((sum, { removed }) => sum + (removed ?? 0), 0) };
  const facts = { edits, traces, now, changed: Boolean(edits || traces.length) };
  const rows = [reviewRow(work, facts), testRow(work, facts, tree)];
  return {
    rows: rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)), files, ...total,
    elsewhere: work.files.filter(({ checkout }) => checkout !== tree.root),
  };
}
