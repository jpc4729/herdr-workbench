// The filter of the Explorer: the rows that it leaves, and what shows without rows.
import { run } from "herdr";
import { Filter } from "../../shared/ui/filter.js";
import { shareFilesFilter } from "../../shared/window/views.js";

/** @import { Context } from "gpui-kit" */
/** @import { State } from "../../shared/ui/state.js" */
/** @import { Projects } from "./projects.js" */
/** @import { Row } from "./project.js" */

export class FileFilter extends Filter {
  /** `found` goes to the first row that has the words, and `press` opens the chosen one. @param {{ back: () => void, found: () => void, press: (cx: Context) => void }} panel */
  constructor({ back, found, press }) {
    super({ name: "files", back, lines: { choose: found, key: (_key, _focused, cx) => { press(cx); return true; } } });
  }

  /** The filter calls it each time it opens or closes too, and the title row of the sidebar shows that. @param {Context} cx */
  changed(cx) {
    shareFilesFilter(this.open);
    super.changed(cx);
  }

  /** Closes it because it could hide a row that must show. Only a field with the keyboard gives that to the panel. @param {Context} cx */
  makeWay(cx) {
    if (this.typing) return this.hide(cx);
    if (!this.open) return;
    this.open = false;
    this.input.set_value("");
    shareFilesFilter(false);
  }

  /** Each match and the folders above it, or all rows and messages. @param {Projects} projects */
  rows(projects) {
    const query = this.query(), rows = projects.rows(!query);
    if (!query) return rows;
    let above = 0;
    return rows.reverse().filter((row) => {
      const keep = row.depth < above || this.matches(row.label);
      if (keep) above = row.depth;
      return keep;
    }).reverse();
  }

  /** What the view says without rows. @returns {State} */
  empty() {
    const query = this.query();
    return query ? {
      title: this.nothing(), text: "The filter looks only in open projects and folders.",
      action: { id: "files-find", text: "Go to file…", about: `Look for “${query}” in all files of the project`, press: () => { run(`workbench-tabs.find:${query}`); } },
    } : {
      title: "No projects yet", text: "The files of your projects show here.",
      action: { id: "files-start", text: "New session", kind: "primary", about: "Start one in a repo, or open an empty space", press: () => { run("workbench-spaces.new"); } },
    };
  }
}
