// The repositories below a folder that is not one itself, such as the parent folder of a task in several repos.
// The panel lists them with their number of changed files, and works in the one that the user opens.
import { div } from "gpui-kit";
import { Button, Scrollbar, h_flex, v_virtual_list } from "gpui-base";
import { exec } from "herdr";
import { baseName } from "../../../shared/window/files/open.js";
import { chromeIcon, icon } from "../../../shared/ui/icon.js";
import { CLEAR, GAP, PAD, PANEL_ROW, SMALL, TEXT, focusRing } from "../../../shared/ui/look.js";
import { repoStatus } from "../../../shared/git/checkout/refresh.js";
import { total } from "../../../shared/words.js";
import { flat } from "../ask.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** `name` is the path below the folder. `files` is null if Git cannot tell. @typedef {{ path: string, name: string, files: number | null }} Repo */
/** @typedef {Parameters<typeof repoStatus>[2]} Request */

const DEPTH = 4; // with .git itself, so <owner>/<repo>/<checkout> is in reach
const MAX = 100;
const AT_ONCE = 8;
const TIMEOUT = 10_000;

// A home folder and what is above it are too large to search, and macOS would ask for access to its private folders.
// Hidden folders and other disks are left out.
const LOOK = `cd -- "$1" && here=$(pwd -P) && home=$(cd -- "$HOME" && pwd -P) || exit 1
case "$home/" in "\${here%/}"/*) exit 1;; esac
find . -xdev -maxdepth ${DEPTH} \\( -name node_modules -o -name '.?*' ! -name .git \\) -prune -o -name .git -prune -print0 2>/dev/null; :`;

/** The paths of the repositories below `folder`, without those inside another one. @param {string} folder @param {string | null} on */
async function look(folder, on) {
  const { code, stdout } = await exec("sh", ["-c", LOOK, "changes", folder], { cwd: folder, on, timeout: TIMEOUT });
  if (code !== 0) return [];
  const found = stdout.split("\0").filter(Boolean).map((path) => path.slice(2, -"/.git".length));
  if (stdout.split("\0").includes("./.git")) return []; // a repository that Git cannot open, and not a parent folder
  const all = new Set(found);
  return found.filter((name) => {
    for (let at = name.lastIndexOf("/"); at > 0; at = name.lastIndexOf("/", at - 1)) if (all.has(name.slice(0, at))) return false;
    return true;
  }).sort();
}

/**
 * The repositories below `folder`, or null if there are none. The Explorer and Git share each scan of Git.
 * @param {string} folder @param {string | null} on @param {Request} request @param {Context} cx @param {() => boolean} current
 * @returns {Promise<{ repos: Repo[], more: number } | null>}
 */
export async function reposBelow(folder, on, request, cx, current) {
  const names = await look(folder, on), top = folder.endsWith("/") ? folder : `${folder}/`;
  const repos = names.slice(0, MAX).map((name) => /** @type {Repo} */ ({ path: top + name, name, files: null }));
  const waiting = [...repos];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let repo = waiting.shift(); repo && current(); repo = waiting.shift()) {
      const scan = await repoStatus(repo.path, on, request, cx, current);
      if (scan?.status?.code === 0) repo.files = scan.status.stdout.split("\0").filter(Boolean).length;
    }
  }));
  return repos.length ? { repos, more: names.length - repos.length } : null;
}

/** @param {number | null} n */
const changed = (n) => n === null ? "Cannot read the changes" : n === 0 ? "No changes" : total(n, "changed file");

/** @param {Repo} repo @param {Theme} t @param {boolean} ring */
function repoRow({ path, name, files }, t, ring) {
  const about = `${flat(name)}, ${changed(files)}`, at = name.lastIndexOf("/") + 1;
  return h_flex().id(`repo-${path}`).role("list_item").accessibility_label(about).tooltip(`${flat(path)}\n${changed(files)}`)
    .w_full().h(PANEL_ROW).flex_none().px(7).gap(GAP).items_center().rounded(4).border_1().border_color(ring ? t.accent : CLEAR).cursor_pointer().hover((s) => s.bg(t.hover))
    .when(ring, (el) => el.aria_active_descendant())
    .child(icon(chromeIcon("folder"), 13).text_color(t.muted))
    .child(h_flex().flex_1().min_w(0).child(div().min_w(0).text_color(t.muted).truncate().child(flat(name.slice(0, at)))).child(div().flex_none().min_w(0).max_w(at ? "75%" : "100%").truncate().child(flat(name.slice(at)))))
    .child(div().flex_none().text_size(SMALL).text_color(files ? t.foreground : t.muted).child(files === null ? "Unknown" : files ? total(files, "file") : "No changes"));
}

/**
 * @param {{ repos: Repo[], more: number }} list @param {Theme} t
 * @param {{ ring: string, scroll: any, open: (path: string, cx: Context) => void }} state `ring`: the path of the row with the keyboard, or ""
 * @returns {Element[]}
 */
export function repoList({ repos, more }, t, { ring, scroll, open }) {
  return [
    div().id("changes-repos").flex_1().min_h(0).relative().overflow_hidden()
      .child(div().absolute().inset_0().child(v_virtual_list("changes-repos-list", repos.length, PANEL_ROW, (i) => repos[i].path,
        ({ start, end }) => repos.slice(start, end).map((repo) => repoRow(repo, t, ring === repo.path)))
        .size_full().p(6).track_scroll(scroll).on_item_click((path, cx) => open(path, cx))))
      .child(Scrollbar.vertical("changes-repos-list").viewport_from_layout().absolute().inset_0()),
    ...more > 0 ? [div().px(PAD).py(4).text_size(SMALL).text_color(t.muted).child(`Showing the first ${MAX} repositories. ${more} more`)] : [],
  ];
}

/** The row above an open repository, which goes back to the list. @param {string} name @param {string} folder @param {Theme} t @param {(button: Element) => Element} own prepares the button for the panel @param {(cx: Context) => void} back @returns {Element} */
export function backRow(name, folder, t, own, back) {
  const tip = `Back to the repositories in ${flat(baseName(folder) || folder)}`;
  return h_flex().flex_none().border_b(1).border_color(t.border).child(own(focusRing(Button.new("changes-back"), t).accessibility_label(`${flat(name)}. ${tip}`).tooltip(`${tip} (Esc)`)
    .flex().flex_1().min_w(0).items_center().h(32).px(PAD - 1).gap(GAP).text_size(TEXT).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => back(cx))
    .child(icon(chromeIcon("chevron-left")).text_color(t.muted))
    .child(div().flex_1().min_w(0).truncate().font_semibold().child(flat(name)))));
}
