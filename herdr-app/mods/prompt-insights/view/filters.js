// The buttons of the filters, and what the menu of each one offers.
import { h_flex } from "gpui-base";
import { machines, spaces } from "herdr";
import { baseName } from "../../../shared/paths.js";
import { TOOLS, toolName } from "../../../shared/tools.js";
import { ALL, hostName } from "../model.js";

/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @import { Row } from "../history/model/pages.js" */
/** @import { Folder } from "../reports/model/numbers.js" */
/** @import { Filters } from "../state/filters.js" */
/** @import { Picker } from "./picker.js" */
/** @typedef {"days" | "project" | "tool" | "machine"} Name */

const NAMES = { days: "Period", project: "Project", tool: "Tool", machine: "Machine" };
const PERIODS = [7, 30, 90, 0];
const SEARCH = "Project name, or the full path of a folder";

/** @param {number} days */
const period = (days) => days ? `Last ${days} days` : "All dates";

/** The text of a button, and in the tooltip all of it. @param {Filters} filters @param {Name} name @returns {[string, string]} */
function valueOf({ days, tool, project, folder, scope: { machine } }, name) {
  if (name === "days") return [period(days), period(days)];
  if (name === "tool") return tool ? [toolName(tool), toolName(tool)] : ["All tools", "All tools"];
  if (name === "machine") return [hostName(machine), hostName(machine)];
  return folder ? [baseName(folder.path), folder.path] : project ? [project, project] : ["All projects", "All projects"];
}

/** @param {Filters} filters @param {Name} name @param {string} query @param {Row[] | null} rows @returns {Item[]} */
function itemsOf(filters, name, query, rows) {
  const { scope } = filters;
  if (name === "days") return PERIODS.map((days) => ({ label: period(days), chosen: days === scope.days, run: (cx) => filters.set(cx, { days }) }));
  if (name === "tool") return ["", ...TOOLS.map(({ tool }) => tool)].map((tool) => ({ label: tool ? toolName(tool) : "All tools", chosen: tool === scope.tool, run: (cx) => filters.set(cx, { tool }) }));
  if (name === "machine") return [ALL, ...machines().map((one) => one.name ?? "")].map((machine) =>
    ({ label: hostName(machine), chosen: machine === scope.machine, run: (cx) => { if (machine !== scope.machine) filters.setMachine(cx, machine); } }));
  return projectsOf(filters, query, rows);
}

/** The projects of the totals and, for the prompts, folders. A path goes to a machine only after the user chose it. @param {Filters} filters @param {string} query @param {Row[] | null} rows @returns {Item[]} */
function projectsOf(filters, query, rows) {
  const { project, folder, scope: { machine }, usage: { known } } = filters, words = query.toLowerCase(), hosts = machines().map((one) => one.name ?? "");
  /** @type {Item[]} */
  const items = query ? [] : [{ label: "All projects", id: "all", chosen: !project && !folder, run: (cx) => filters.setProject(cx, "") }];
  // The totals are those of this Mac.
  if (!rows || !machine || machine === ALL) for (const name of new Set([...(project ? [project] : []), ...known.projects])) {
    if (name.toLowerCase().includes(words)) items.push({ label: name, id: `project ${name}`, chosen: name === project, run: (cx) => filters.setProject(cx, name) });
  }
  if (!rows) return items;
  const folders = foldersOf(filters, rows).filter(({ path }) => path.toLowerCase().includes(words));
  if (query.startsWith("/")) folders.unshift(...hosts.map((name) => ({ machine: name, path: query })));
  const seen = new Set();
  for (const one of folders) {
    const { machine: host, path } = one, id = `${host} ${path}`;
    if (!path || seen.has(id) || machine !== ALL && machine !== host) continue;
    seen.add(id);
    items.push({
      label: (baseName(path) || path) + (hosts.length > 1 ? ` · ${hostName(host)}` : ""), id, hint: path, about: `${hostName(host)}\n${path}`,
      chosen: folder?.path === path && folder.machine === host, run: (cx) => filters.setFolder(cx, one),
    });
  }
  return items;
}

/** The chosen folder, and those of the prompts and the spaces. A project of the totals stands for its own ones. @param {Filters} filters @param {Row[]} rows @returns {Folder[]} */
function foldersOf({ folder, usage: { known } }, rows) {
  const own = new Set(Object.values(known.folders).flat());
  const here = [...rows.map((row) => ({ machine: row.machine, path: row.cwd })), ...spaces().map((space) => ({ machine: space.machine ?? "", path: space.folder }))];
  return [...(folder ? [folder] : []), ...here.filter(({ machine, path }) => machine || !own.has(path))];
}

/** One button for each filter, or one for all of them in a narrow tab. `rows` are the prompts that show, or null for a section of the totals, which have no folders or machines.
 * @param {Picker} picker @param {Filters} filters @param {{ narrow: boolean, rows: Row[] | null }} tab */
export function filterButtons(picker, filters, { narrow, rows }) {
  const { days, tool, project, folder, scope: { machine } } = filters;
  // With this Mac alone there is no choice, but a chosen machine can be gone.
  const byMachine = rows && (machines().length > 1 || Boolean(machine) && machine !== ALL);
  const names = /** @type {Name[]} */ (["days", "project", "tool", ...byMachine ? ["machine"] : []]);
  if (!narrow) return h_flex().min_w(0).gap(8).children(names.map((name) => {
    const [text, all] = valueOf(filters, name);
    return picker.button({ id: name, text, about: `${NAMES[name]}\n${all}`, groups: (query) => [itemsOf(filters, name, query, rows)], search: name === "project" ? SEARCH : "", right: true }).max_w(180);
  }));
  // The projects are last, because there can be many.
  const order = [...names.filter((name) => name !== "project"), /** @type {Name} */ ("project")];
  const others = [tool, project || folder, !project && !folder && byMachine && machine !== ALL].filter(Boolean).length;
  return picker.button({
    id: "filters", text: (days ? `${days} days` : "All dates") + (others ? `, ${others} more` : ""), search: SEARCH, right: true,
    about: ["Filters", ...names.map((name) => `${NAMES[name]}: ${valueOf(filters, name)[1]}`)].join("\n"),
    // Words are for a project, so they leave the other filters out.
    groups: (query) => (query ? /** @type {Name[]} */ (["project"]) : order).map((name) => /** @type {Group} */ ([{ heading: NAMES[name] }, ...itemsOf(filters, name, query, rows)])).filter((group) => group.length > 1),
  });
}
