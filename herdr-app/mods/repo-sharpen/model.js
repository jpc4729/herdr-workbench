// What the panel shows, without the native parts.

/** @typedef {{ id: string, name: string, efforts: string[] }} Model */
/** @typedef {{ tool: string, name: string, models: Model[] }} Group */
/** @typedef {{ tool: string, model: string, name: string, effort: string }} Choice */
/** A session by its account and ID. `name` is what its terminal showed. @typedef {{ profile: string, id: string, name: string }} Session */
/** `path` is the common Git folder, the same in each worktree. `root` is the checkout. @typedef {{ path: string, root: string, name: string }} Repo */
/** What the model gets and which prompts the list shows. @typedef {"session" | "repo" | "global"} Mode */
/** With a `session`, the model gets that, and `repo` only says where the prompt belongs. With neither, the run is Global. An entry from before the modes has none, and one from before the titles has no `title`. @typedef {Choice & { session?: Session | null, repo?: Repo | null, id: string, at: number, prompt: string, state: "queued" | "running" | "done" | "failed", result?: string, note?: string, title?: string, error?: string, unsaved?: boolean }} Entry */
/** @typedef {{ head: string } | { group: Group, open: boolean } | { model: Model, tool: string, detail: string }} Row */

export const RECENT = "workbench-sharpen.recent";
/** As in the helper, which refuses a longer one. */
export const PROMPT_CHARACTERS = 50_000;
/** Who gets the text of a run with this tool. @type {Record<string, string>} */
const PROVIDERS = { claude: "Anthropic", codex: "OpenAI", grok: "xAI", agy: "Google" };
/** @type {Choice} */
const FIRST = { tool: "claude", model: "opus", name: "Opus", effort: "low" };

/** The saved choices, newest first. The first one is the current choice. @param {unknown} saved @returns {Choice[]} */
export function choices(saved) {
  const valid = (Array.isArray(saved) ? saved : [])
    .filter((c) => c && ["tool", "model", "name", "effort"].every((key) => typeof c[key] === "string"));
  return valid.length ? valid : [FIRST];
}

/** @param {{ tool: string, model: string }} a @param {{ tool: string, model: string }} b */
const same = (a, b) => a.tool === b.tool && a.model === b.model;

/** @param {Choice} choice @param {Choice[]} recent */
export const withChoice = (choice, recent) => [choice, ...recent.filter((old) => !same(old, choice))].slice(0, 5);

/** @param {{ tool: string, model: string }} choice @param {Group[]} groups */
export const findModel = ({ tool, model }, groups) => groups.find((g) => g.tool === tool)?.models.find((m) => m.id === model);

/** A model with the old effort, else with low, else with the first that it takes. @param {string} tool @param {Model} model @param {string} effort @returns {Choice} */
export function choose(tool, { id, name, efforts }, effort) {
  const level = [effort, "low"].find((e) => efforts.includes(e)) ?? efforts[0] ?? "";
  return { tool, model: id, name, effort: level };
}

/** @param {Choice} choice @param {Group[]} [groups] */
export const modelName = (choice, groups = []) => findModel(choice, groups)?.name ?? choice.name;

/** @param {Choice} choice @param {Group[]} [groups] */
export const label = (choice, groups) => [modelName(choice, groups), choice.effort].filter(Boolean).join(" · ");

/** @param {{ tool: string }} choice */
export const provider = ({ tool }) => PROVIDERS[tool] ?? tool;

/** @param {Entry} entry */
export const modeName = ({ session, repo }) => session ? `Session: ${session.name}` : repo ? `Repo: ${repo.name}` : session === null ? "Global" : "";

/** Whether the list shows an entry: Session has the prompts for that session, Repo all from that repo, and Global all. @param {Entry} entry @param {Mode} mode @param {Session | null} session @param {Repo | null} repo */
export const inScope = (entry, mode, session, repo) => mode === "global"
  || (mode === "session" ? Boolean(session && entry.session?.id === session.id && entry.session.profile === session.profile) : Boolean(repo && entry.repo?.path === repo.path));

/** @param {string} effort */
export const effortName = (effort) => effort ? effort[0].toUpperCase() + effort.slice(1) : "Default";

/** What to offer when a run fails: a recent model of another tool, any model of another tool, or another recent model. @param {Choice} failed @param {Choice[]} recent @param {Group[]} groups @returns {Choice | undefined} */
export function otherChoice(failed, recent, groups) {
  const loaded = recent.filter((c) => findModel(c, groups)).map((c) => ({ ...c, name: modelName(c, groups) }));
  const group = groups.find((g) => g.tool !== failed.tool);
  return loaded.find((c) => c.tool !== failed.tool)
    ?? (group && choose(group.tool, group.models[0], failed.effort))
    ?? loaded.find((c) => !same(c, failed));
}

/** @param {Group[]} groups @param {Choice[]} recent @param {string} query @param {string | null} open @returns {Row[]} */
export function pickerRows(groups, recent, query, open) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    return groups.flatMap(({ tool, name, models }) => models
      .filter((m) => words.every((word) => `${m.name} ${m.id} ${name}`.toLowerCase().includes(word)))
      .map((model) => ({ model, tool, detail: name })));
  }
  /** @type {Row[]} */
  const rows = recent.flatMap((c) => {
    const model = findModel(c, groups);
    return model ? [{ model, tool: c.tool, detail: "" }] : [];
  });
  if (rows.length) rows.unshift({ head: "Recent" });
  if (groups.length) rows.push({ head: "All models" });
  for (const group of groups) {
    rows.push({ group, open: group.tool === open });
    if (group.tool === open) rows.push(...group.models.map((model) => ({ model, tool: group.tool, detail: "" })));
  }
  return rows;
}

/** @param {Entry} entry */
export const isLive = ({ state }) => state === "queued" || state === "running";

/** @param {number} at @param {number} now */
export function when(at, now) {
  if (now - at < 60_000) return "Now";
  const date = new Date(at), midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (at >= midnight.getTime()) return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  midnight.setDate(midnight.getDate() - 1);
  if (at >= midnight.getTime()) return "Yesterday";
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()];
  const year = date.getFullYear() === midnight.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${month}${year}`;
}

/** @param {string} text @param {number} most */
export function preview(text, most) {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > most ? `${line.slice(0, most).trimEnd()}…` : line;
}

/** An entry in a few words: the title that the model gave, else the first words of the result or of the rough prompt. @param {Entry} entry */
export function titleOf({ title, result, prompt }) {
  if (title) return title;
  const words = (result?.trim() || prompt).replace(/^[#>*\s-]+/, "").split(/\s+/), few = words.slice(0, 7).join(" ");
  return preview(words.length > 7 ? `${few}…` : few, 60);
}

/** The text without the line break that Enter itself puts at the cursor of a text area. @param {string} value @param {number} cursor @param {string} earlier the text before the last change */
export function beforeEnter(value, cursor, earlier) {
  const head = value.slice(0, cursor).replace(/\n[ \t]*$/, "");
  return head + value.slice(cursor) === earlier ? earlier : value;
}
