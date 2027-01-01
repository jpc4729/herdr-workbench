// The accounts as the scripts of the Accounts mod give them, for the tests of the mods that ask for them.

/** An account that a session can start in. */
export const startable = (id, fiveHour = null, week = null, resets = null, more = {}) =>
  ({ id, tool: id.split("-")[0], state: "ok", label: "", fiveHour, week, resets, pools: [], ...more });

/** The accounts of a project, all ready. */
export const ready = (...ids) => ids.map((id) => ({ tool: id.split("-")[0], id, problem: null }));

const used = ({ fiveHour, week }) => fiveHour == null && week == null ? Infinity : Math.max(fiveHour ?? 0, week ?? 0);

/** `accounts.py profiles`. */
export function choicesOf(accounts, project = [], problem = null) {
  const rows = accounts.map((row) => ({ ...row, project: project.some((own) => own.id === row.id && !own.problem) })), own = rows.filter((row) => row.project);
  const [first] = [...own.length ? own : rows].sort((a, b) => (used(a) < used(b) ? -1 : Number(used(a) > used(b))));
  return { rows, picked: first?.id ?? null, project, problem };
}

const answer = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });

/** Answers `args` as accounts.py does. Each of the others can be a promise, or a result with a code for a failure. */
export async function accountsScript([action, , change], { accounts = [], project = [], write = null }) {
  const written = change ? await write : null, list = action === "project" ? [] : await accounts;
  for (const failed of [written, list]) if (failed?.code) return failed;
  if (action === "list") return answer(list);
  const own = await project;
  if (action === "project") return own.code ? own : answer(own);
  return answer(own.code ? choicesOf(list, [], own.stderr.trim().replace(/^workbench: /, "")) : choicesOf(list, own));
}
