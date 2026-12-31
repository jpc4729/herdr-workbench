// The period, project, tool and machine that all sections of Insights share: what they are, their buttons and what a menu
// offers. The totals know a project by its name, and the prompts by its folders on one machine.
import { h_flex } from "gpui-base";
import { machines, spaces } from "herdr";
import { baseName } from "../../../shared/window/files/open.js";
import { TOOLS, toolName } from "../../../shared/tools.js";

/** @import { Context } from "gpui-kit" */
/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @import { Insights, Scope } from "../data/metrics.js" */
/** @import { Picker } from "../view/picker.js" */
/** @import { UI } from "../view/ui.js" */
/** @import { Usage } from "../data/usage.js" */
/** `inHistory`: the section shows prompts, so a folder or a machine can be chosen. `before` and `after` are around each change.
 * @typedef {{ model: Insights, usage: Usage, picker: Picker, inHistory: () => boolean, before: () => void, after: (cx: Context) => void }} Source */
/** @typedef {"days" | "project" | "tool" | "machine"} Name */

const NAMES = { days: "Period", project: "Project", tool: "Tool", machine: "Machine" };
const PERIODS = [7, 30, 90, 0];
const ALL = "*";
const SEARCH = "Project name, or the full path of a folder";

/** @param {string} name of a machine */
export const hostName = (name) => name === ALL ? "All machines" : name || "This Mac";
/** @param {number} days */
const period = (days) => days ? `Last ${days} days` : "All dates";

export class Filters {
  /** The chosen project, by its name in the totals. */
  project = "";
  /** The machine before a project was chosen, which has one of its own. @type {string | null} */
  priorMachine = null;

  /** @param {UI} ui @param {Source} source */
  constructor(ui, source) {
    this.ui = ui;
    this.source = source;
  }

  reset() {
    this.project = "";
    this.priorMachine = null;
  }

  /** For the totals. @returns {import("../data/usage.js").Filter} */
  get usage() {
    const { days, tool, project, machine } = this.source.model.scope;
    return { days, tool, project: this.project, folder: this.project ? "" : project, machine: !this.project && project ? machine : "" };
  }

  /** The project of the filter has no folder that is known here, so no prompt can match. */
  get unknownFolder() {
    return !!this.project && !this.source.model.folders.length;
  }

  /** The known folders of a project, first the one with the latest session. @param {string} name */
  foldersOf(name) {
    const { usage, model } = this.source, folders = usage.known.folders?.[name] ?? [];
    const latest = model.rows.find((row) => !row.machine && folders.includes(row.cwd))?.cwd;
    return latest ? [latest, ...folders.filter((path) => path !== latest)] : folders;
  }

  /** A refresh can find another folder of the project. @param {Context} cx */
  sync(cx) {
    const { model } = this.source;
    if (!this.project || model.selected || model.pattern) return;
    const folders = this.foldersOf(this.project), known = new Set(model.folders);
    if (folders.length && (folders.length !== known.size || folders.some((path) => !known.has(path)))) model.filter(cx, { machine: "", project: folders[0] }, folders);
  }

  /** @param {Context} cx @param {(cx: Context) => void} change */
  change(cx, change) {
    const { usage, before, after } = this.source;
    before();
    change(cx);
    usage.show(cx, this.usage);
    after(cx);
  }

  /** @param {Context} cx @param {Partial<Scope>} patch */
  set(cx, patch) {
    this.change(cx, (cx) => {
      if ("project" in patch || "machine" in patch) this.reset();
      this.source.model.filter(cx, patch);
    });
  }

  /** @param {Context} cx @param {string} name of the totals, or "" for all projects */
  setProject(cx, name) {
    this.change(cx, (cx) => {
      const { model } = this.source, { machine } = model.scope;
      if (!name) {
        const prior = this.priorMachine ?? machine;
        this.reset();
        return model.filter(cx, { machine: prior, project: "" });
      }
      this.priorMachine ??= machine;
      this.project = name;
      const folders = this.foldersOf(name);
      // With no known folder, the name matches no folder, so no other project's prompts show.
      model.filter(cx, { machine: "", project: folders[0] ?? name }, folders);
    });
  }

  /** @param {Context} cx @param {string} machine @param {string} project the path of a folder on it */
  setFolder(cx, machine, project) {
    this.change(cx, (cx) => {
      const { model } = this.source;
      this.priorMachine ??= model.scope.machine;
      this.project = "";
      model.filter(cx, { machine, project });
    });
  }

  /** All but the period. @param {Context} cx */
  clear(cx) {
    this.set(cx, { machine: ALL, project: "", tool: "" });
  }

  /** @returns {Name[]} */
  get names() {
    const { inHistory, model } = this.source, { machine } = model.scope;
    // With this Mac alone there is no choice, but a chosen machine can be gone.
    return ["days", "project", "tool", ...(/** @type {Name[]} */ (inHistory() && (machines().length > 1 || machine && machine !== ALL) ? ["machine"] : []))];
  }

  /** What a filter other than the period limits. */
  get others() {
    const { tool, project, machine } = this.source.model.scope;
    return [tool, this.project || project, !this.project && !project && this.names.includes("machine") && machine !== ALL].filter(Boolean).length;
  }

  /** The text of a button, and in the tooltip all of it. @param {Name} name @returns {[string, string]} */
  value(name) {
    const { days, tool, project, machine } = this.source.model.scope;
    if (name === "days") return [period(days), period(days)];
    if (name === "tool") return tool ? [toolName(tool), toolName(tool)] : ["All tools", "All tools"];
    if (name === "machine") return [hostName(machine), hostName(machine)];
    return this.project ? [this.project, this.project] : project ? [baseName(project), project] : ["All projects", "All projects"];
  }

  /** @param {Name} name @param {string} query @returns {Item[]} */
  items(name, query) {
    const { scope } = this.source.model;
    if (name === "days") return PERIODS.map((days) => ({ label: period(days), chosen: days === scope.days, run: (cx) => this.set(cx, { days }) }));
    if (name === "tool") return ["", ...TOOLS.map(({ tool }) => tool)].map((tool) => ({ label: tool ? toolName(tool) : "All tools", chosen: tool === scope.tool, run: (cx) => this.set(cx, { tool }) }));
    if (name === "machine") return [ALL, ...machines().map((one) => one.name ?? "")].map((machine) =>
      ({ label: hostName(machine), chosen: machine === scope.machine, run: (cx) => { if (machine !== scope.machine) this.set(cx, { machine, project: "" }); } }));
    return this.projects(query);
  }

  /** The projects of the totals and, for the prompts, folders. A path goes to a machine only after the user chose it. @param {string} query @returns {Item[]} */
  projects(query) {
    const { model, usage, inHistory } = this.source, { machine, project } = model.scope, { projects, folders = {} } = usage.known;
    const words = query.toLowerCase(), hosts = machines().map((one) => one.name ?? "");
    /** @type {Item[]} */
    const items = query ? [] : [{ label: "All projects", id: "all", chosen: !this.project && !project, run: (cx) => this.setProject(cx, "") }];
    // The totals are those of this Mac.
    if (!inHistory() || !machine || machine === ALL) for (const name of new Set([...(this.project ? [this.project] : []), ...projects])) {
      if (name.toLowerCase().includes(words)) items.push({ label: name, id: `project ${name}`, chosen: name === this.project, run: (cx) => this.setProject(cx, name) });
    }
    if (!inHistory()) return items;
    const paths = this.folders(new Set(Object.values(folders).flat())).filter(([, path]) => path.toLowerCase().includes(words));
    if (query.startsWith("/")) paths.unshift(...hosts.map((name) => /** @type {[string, string]} */ ([name, query])));
    const seen = new Set();
    for (const [name, path] of paths) {
      const id = `${name} ${path}`;
      if (!path || seen.has(id) || machine !== ALL && machine !== name) continue;
      seen.add(id);
      items.push({
        label: (baseName(path) || path) + (hosts.length > 1 ? ` · ${hostName(name)}` : ""), id, hint: path, about: `${hostName(name)}\n${path}`,
        chosen: !this.project && project === path && machine === name, run: (cx) => this.setFolder(cx, name, path),
      });
    }
    return items;
  }

  /** The machine and path of the folders here. A project of the totals stands for its own ones. @param {Set<string>} named @returns {[string, string][]} */
  folders(named) {
    const { machine, project } = this.source.model.scope, { rows } = this.source.model;
    /** @type {[string, string][]} */
    const known = [...rows.map((row) => /** @type {[string, string]} */ ([row.machine, row.cwd])), ...spaces().map((space) => /** @type {[string, string]} */ ([space.machine ?? "", space.folder]))];
    return [...(this.project || !project ? [] : [/** @type {[string, string]} */ ([machine, project])]), ...known.filter(([name, path]) => name || !named.has(path))];
  }

  /** @param {Name[]} names @returns {(query: string) => Group[]} */
  groups(names) {
    return (query) => names.length === 1 ? [this.items(names[0], query)]
      // Words are for a project, so they leave the other filters out.
      : (query ? /** @type {Name[]} */ (["project"]) : names).map((name) => [{ heading: NAMES[name] }, ...this.items(name, query)]).filter((group) => group.length > 1);
  }

  /** One button for each filter, or one for all of them in a narrow tab. @param {boolean} narrow */
  buttons(narrow) {
    const { picker } = this.source, { names } = this;
    if (!narrow) return h_flex().min_w(0).gap(8).children(names.map((name) => {
      const [text, all] = this.value(name);
      return picker.button({ id: name, text, about: `${NAMES[name]}\n${all}`, groups: this.groups([name]), search: name === "project" ? SEARCH : "", right: true }).max_w(180);
    }));
    const { days } = this.source.model.scope, { others } = this;
    // The projects are last, because there can be many.
    const order = /** @type {Name[]} */ (["days", "tool", "machine", "project"]).filter((name) => names.includes(name));
    return picker.button({ id: "filters", text: (days ? `${days} days` : "All dates") + (others ? `, ${others} more` : ""),
      about: ["Filters", ...names.map((name) => `${NAMES[name]}: ${this.value(name)[1]}`)].join("\n"), groups: this.groups(order), search: SEARCH, right: true });
  }
}
