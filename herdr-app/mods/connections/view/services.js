// The list of the Connections panel: what needs the user, the table with a column for each account, the
// tiles, and the services that the repository uses through a CLI.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { BUTTON_ROW, GAP, PAD, SMALL, TWO_LINES, faint, focusRing } from "../../../shared/ui/look.js";
import { widthOf } from "../../../shared/ui/text-width.js";
import { stateLine, tryAgain } from "../../../shared/ui/layout/state.js";
import { toolBrand } from "../model/brands.js";
import { nameOf, toolOf } from "../../../shared/tools.js";
import { runs, sharers, short } from "../model/server.js";
import { labels, split } from "../model/services.js";
import { logo } from "./logo.js";
import { SIDE, accountsButton, buttons, copyCommand, heading, noAccounts, note, opener, picture, reached, sign, warned } from "./parts.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Line } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Account, Connections, Group, Service } from "../model/server.js" */
/** @import { Panel } from "./parts.js" */

const COLUMN = 29; // the px of an account in the table, for most names of 4 letters
const NARROW = 24; // of a column, if the panel has less room
const LONG = 68; // of a column with a longer name, if all accounts have room for it
const LABEL = 11; // px of the name of a column
const NAME = 120; // the least room for the name of a service
const MOST = 3; // of the services that need the user, before “more”
const BESIDE = 480; // from this width, the state is beside the name of what needs the user
const STEP = 72; // px of the button at the right of what needs the user, so that the texts before it line up
// Herdr stops a render after 50 ms, so a long list shows a part until the user asks for more. The numbers leave about half of that time.
const ROWS = 40, TILES = 72, MORE = 60, CELLS = 700;

/** The px of the column of each account, or 0 in a narrow panel, which has only the total. @param {number} width of the panel @param {Account[]} accounts */
export function column(width, accounts) {
  const room = width - PAD - SIDE, many = accounts.length, named = new Set(accounts.map(({ tool }) => tool)).size < many;
  return named && room - many * LONG >= 2 * NAME ? LONG : [COLUMN, NARROW].find((col) => room - many * col >= NAME) ?? 0;
}

/**
 * The first items of a part of the list, and the button that shows more of them.
 * @template T @param {Panel} panel @param {string} part @param {T[]} list @param {number} first @param {number} [most] @returns {{ shown: T[], more: TextButton[], hidden: number }}
 */
function some(panel, part, list, first, most = MORE) {
  if (list.length <= first + 1) return { shown: list, more: [], hidden: 0 };
  const open = panel.expanded === part, shown = list.slice(0, open ? Math.max(first, most) : first), rest = list.length - first;
  const more = { id: `more-${part}`, text: open ? "Show fewer" : `${rest} more`, about: open ? "Show only the first ones" : `Show more of the other ${rest}`, press: (/** @type {Context} */ cx) => panel.expand(part, cx) };
  return { shown, more: [more], hidden: open ? list.length - shown.length : 0 };
}

/** What the user can do if a part is still too long. @param {string} part @param {number} hidden @param {Theme} t */
const others = (part, hidden, t) => hidden ? [note(`hidden-${part}`, `${hidden} do not show. Type a name to find one.`, t)] : [];

// ---- What needs the user -----------------------------------------------------------

/** A service that needs the user, or null. @param {Panel} panel @param {Group} group */
function needOf(panel, group) {
  const { checks, changes, reads } = panel, places = group.places.filter((place) => checks.wants(place));
  if (!places.length) return null;
  const [first] = places, { id, account, server } = first, states = new Set(places.map((place) => checks.said(place)));
  // One sign-in counts for all accounts of Codex with this name and address. For other accounts, the page has a button for each.
  const one = places.every(({ server: other }, i) => !i || server.shared && other.shared && other.name === server.name && other.link === server.link);
  const many = new Set(places.map((place) => place.account)).size, login = one && changes.login(first);
  const owner = many > 1 && !one ? `${many} accounts` : server.shared ? sharers(first, reads.accounts) : short(account);
  /** @param {Context} cx */
  const press = (cx) => panel.go(group.key, cx, id);
  /** @type {TextButton} */
  const details = { id: `details-${id}`, text: "Details", about: `Show what ${group.name} needs`, press };
  return {
    id: `need-${group.key}`, group, press, last: !login, state: states.size > 1 ? "Needs you" : [...states][0], action: login || details,
    owner: [owner, one && first.own, group.under].filter(Boolean).join(" · "), brand: one || many === 1 ? toolBrand(toolOf(account)) : "", about: [group.name, ...places.map((place) => checks.line(place))],
  };
}

/** The services that need the user come first. @param {Panel} panel @param {Group[]} list @param {Theme} t @returns {Line[]} */
function needs(panel, list, t) {
  const all = list.map((group) => needOf(panel, group)).filter(Boolean).sort((a, b) => Number(a.last) - Number(b.last));
  if (!all.length) return [];
  const { shown, more, hidden } = some(panel, "needs", all, MOST, 20), beside = panel.width >= BESIDE;
  /** @param {typeof all[number]} item @param {string} chosen */
  const line = ({ id, group, state, owner, brand, press, about, action }, chosen) => {
    // The account wraps, because a sign-in for another account than the user thinks is wrong.
    const account = h_flex().min_w(0).max_w("100%").gap(5).items_center().when(Boolean(brand), (el) => el.child(logo(brand, t))).child(div().min_w(0).child(owner));
    const head = h_flex().min_w(0).flex_wrap().gap_x(10).items_center().child(div().min_w(0).max_w("100%").child(group.name)).child(account);
    return h_flex().gap(6).items_center()
      .child(opener({ id, about, press }, chosen, t).flex_1().min_w(0).min_h(beside ? BUTTON_ROW : TWO_LINES).px(5).py(2).gap(GAP).rounded(4).line_height("18px").child(picture(group, t))
        .child((beside ? h_flex().gap(12).items_center() : v_flex()).flex_1().min_w(0).child(head.when(beside, (el) => el.flex_1())).child(warned(state, t))))
      .child(textButton({ ...action, ring: chosen === action.id }, t).w(STEP));
  };
  return [{
    stops: [...shown.flatMap(({ id, press, action }) => [{ id, press }, { id: action.id, press: action.off ? undefined : action.press }]), ...more],
    draw: (chosen) => v_flex().id("needs").flex_none().mx(PAD - 6).mb(4).p(3).rounded(8).bg(t.raised).role("group").accessibility_label(`${all.length} need you`)
      .children(shown.map((item) => line(item, chosen)))
      .children(more.map((item) => h_flex().h(BUTTON_ROW).px(3).child(textButton({ ...item, ring: chosen === item.id }, t)))),
  }, ...others("needs", hidden, t)];
}

// ---- The table ---------------------------------------------------------------------

/** The names of the columns, which stay above the list. A click filters it by the account. @param {Panel} panel @param {number} width of a column @param {Theme} t */
export function heads({ reads: { accounts }, checks, filter }, width, t) {
  const said = labels(accounts, (text) => widthOf(text, LABEL) <= width), named = [...said.values()].some(Boolean), query = filter.query();
  return h_flex().id("heads").flex_none().pl(PAD).pr(SIDE).pb(2).items_end().text_color(t.muted)
    .child(div().flex_1().min_w(0).pb(2).truncate().text_size(SMALL).line_height("18px").font_semibold().child("Service"))
    .children(accounts.map(({ id, tool, shown }) => {
      const only = query === id, about = `${nameOf(id)}, ${shown}${checks.queue.has(id) ? ". Checking…" : ""}. ${only ? "Shows only its services. Click to show all" : "Click to show only its services"}.`;
      return focusRing(Button.new(`head-${id}`), t).selected(only).flex().flex_col().w(width).flex_none().items_center().gap(2).py(2).rounded(4).cursor_pointer()
        .tooltip(about).accessibility_label(about).when(only, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => only ? filter.hide(cx) : filter.show(cx, id))
        .child(logo(toolBrand(tool), t)).when(named, (el) => el.child(div().h(14).whitespace_nowrap().text_size(LABEL).line_height("14px").text_color(faint(only, t)).child(said.get(id))));
    }));
}

/** @param {Panel} panel @param {Group} group @param {Account[]} accounts @param {number} width of a column @param {Theme} t @returns {Line} */
function row(panel, group, accounts, width, t) {
  const { checks } = panel, { key, name, under, places } = group, id = `row-${key}`, about = checks.about(group);
  const on = new Set(places.filter((place) => runs(place.server, checks.state(place))).map(({ account }) => account)).size;
  /** @param {Context} cx */
  const press = (cx) => panel.go(key, cx);
  /** @param {Account} account */
  const cell = (account) => {
    const mine = places.filter((place) => place.account === account.id);
    return h_flex().w(width).flex_none().justify_center().child(sign(account.error ? "unread" : checks.mark(mine), t, mine.length));
  };
  /** @param {string} chosen */
  const total = (chosen) => h_flex().flex_none().gap(6).items_center().text_size(SMALL).text_color(faint(chosen === id, t))
    .when(checks.mark(places) === "wants", (el) => el.child(sign("wants", t))).child(`On in ${on} of ${accounts.length}`);
  return {
    stops: [{ id, press }],
    draw: (chosen) => opener({ id, about, press }, chosen, t).flex_none().w_full().h(BUTTON_ROW).pl(PAD - 1).pr(SIDE - 1).line_height("18px")
      .child(h_flex().flex_1().min_w(0).pr(6).gap(GAP).items_center().child(picture(group, t))
        .child(div().min_w(0).truncate().text_color(faint(on > 0 || chosen === id, t)).child(name))
        .when(Boolean(under), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(faint(chosen === id, t)).child(under))))
      .children(width ? accounts.map(cell) : [total(chosen)]),
  };
}

/** What the marks of the table say. @param {Panel} panel @param {Group[]} list @param {Theme} t */
export function legend({ checks, reads: { accounts } }, list, t) {
  const cells = list.flatMap(({ places }) => [...new Set(places.map(({ account }) => account))].map((id) => places.filter(({ account }) => account === id)));
  const marks = cells.map((mine) => checks.mark(mine)), twice = cells.some((mine, i) => mine.length > 1 && marks[i] !== "wants");
  /** @param {Element} el @param {string} text */
  const item = (el, text) => h_flex().gap(5).items_center().child(el).child(text);
  return h_flex().id("legend").flex_none().flex_wrap().px(PAD).py(8).gap_x(14).gap_y(4).text_size(SMALL).text_color(t.muted)
    .child(item(sign("on", t), "On")).when(marks.includes("ok"), (el) => el.child(item(sign("ok", t), "Connects")))
    .child(item(sign("off", t), "Off or not loaded")).child(item(sign("wants", t), "Needs you"))
    .when(twice, (el) => el.child(item(sign("on", t, 2), "Added 2 times"))).child(item(sign("none", t), "Not added"))
    .when(accounts.some(({ error }) => error), (el) => el.child(item(sign("unread", t), "Cannot read")));
}

// ---- The other parts ---------------------------------------------------------------

/** The services that only one account has. @param {Panel} panel @param {Account} account @param {Group[]} list @param {number} first @param {Theme} t @returns {Line[]} */
function tiles(panel, account, list, first, t) {
  const { checks } = panel, { shown, more, hidden } = some(panel, `tiles-${account.id}`, list, first);
  const items = shown.map((group) => ({ group, id: `row-${group.key}`, mark: checks.mark(group.places), about: checks.about(group), press: (/** @type {Context} */ cx) => panel.go(group.key, cx) }));
  /** @param {typeof items[number]} item @param {string} chosen */
  const tile = ({ group, mark, ...item }, chosen) => opener(item, chosen, t).flex_none().max_w("100%").h(BUTTON_ROW).px(7).gap(6).rounded(4).line_height("18px").when(chosen !== item.id, (el) => el.bg(t.raised))
    .child(picture(group, t)).child(div().min_w(0).truncate().text_color(faint(mark !== "off" || chosen === item.id, t)).child(group.name))
    // The gray text is hard to read on the color of a tile.
    .when(Boolean(group.under), (el) => el.child(div().min_w(0).truncate().text_size(SMALL).text_color(t.foreground).opacity(0.8).child(group.under)))
    .when(mark !== "on" || group.places.length > 1, (el) => el.child(sign(mark, t, group.places.length)));
  return [heading(`Only in ${nameOf(account.id)}`, t, { brand: toolBrand(account.tool), count: list.length }), {
    stops: [...items.map(({ id, press }) => ({ id, press })), ...more],
    draw: (chosen) => h_flex().flex_none().flex_wrap().px(PAD).pb(2).gap(5).items_center().children(items.map((item) => tile(item, chosen)))
      .children(more.map((item) => textButton({ ...item, ring: chosen === item.id }, t))),
  }, ...others(`tiles-${account.id}`, hidden, t)];
}

/** The services that the repository uses through a CLI. @param {Panel} panel @param {Service[]} services @param {Theme} t @returns {Line[]} */
function throughCli({ filter, reads }, services, t) {
  const asked = reads.signedIn.get(reads.root), fits = services.filter(({ id, name, project, shown, note }) => filter.matches("Services", name, project, shown, note, asked?.found[id]?.account));
  if (!fits.length) return [];
  return [heading("Used here through a CLI", t, { count: "Read only" }), ...fits.map((service) => {
    const { id, name, project, source, shown, note } = service, stop = `cli-${services.indexOf(service)}`, found = asked?.found[id];
    const account = found ? found.account || found.note : asked?.busy ? "Checking…" : "Account not known", under = project || note || "No project in this file";
    /** @param {string} chosen */
    const draw = (chosen) => reached(h_flex().id(stop), chosen === stop, t).role("list_item").flex_none().h(BUTTON_ROW).px(PAD - 1).gap(GAP).items_center().line_height("18px")
      .accessibility_label([name, under, shown, account].join(". ")).tooltip([name, under, tilde(source, home()), account].join("\n"))
      .child(logo(id, t)).child(div().flex_none().child(name)).child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(faint(chosen === stop, t)).child(under))
      .child(div().flex_none().max_w("50%").truncate().text_size(SMALL).text_color(faint(chosen === stop, t)).child(account));
    return { stops: [{ id: stop }], draw };
  })];
}

/** The accounts whose servers are not known. @param {Panel} panel @param {Account[]} accounts @param {Theme} t */
export const unreadable = (panel, accounts, t) => accounts.filter(({ error }) => error).map(({ id, error }) =>
  stateLine({ title: `Cannot read the servers of ${nameOf(id)}`, text: error, kind: "failed", action: tryAgain("Read its file again", (cx) => panel.readAgain(cx), { id: `again-${id}` }) }, t));

/** Why the last check of an account failed. @param {Panel} panel @param {Account} account @param {Theme} t */
export function unchecked({ checks }, account, t) {
  const { id } = account, error = checks.of(id)?.error, again = tryAgain("Runs the check of this account again", (cx) => checks.start([account], cx), { id: `recheck-${id}`, off: checks.queue.has(id) });
  return error ? [stateLine({ title: `Cannot check ${nameOf(id)}`, text: error.message, kind: "failed", action: copyCommand(`check-${id}`, error) ?? again }, t)] : [];
}

/** Whether the filter shows a service. The name of an account finds only this one, not also one with a longer name. @param {Panel} panel @param {Group} group @param {Account} [only] */
function fits({ checks, filter }, group, only) {
  const { places, words } = group;
  if (only) return places.some(({ account }) => account === only.id);
  return filter.matches(words, ...places.map((place) => checks.said(place)));
}

/** The table in its parts, and the button for more of it. @param {Panel} panel @param {Group[]} list @param {Account[]} accounts @param {Theme} t @returns {Line[]} */
function table(panel, list, accounts, t) {
  const width = column(panel.width, accounts), { shown, more, hidden } = some(panel, "rows", list, ROWS, Math.floor(CELLS / (accounts.length + 4)));
  /** @param {(group: Group) => boolean} mine */
  const part = (mine) => ({ count: list.filter(mine).length, rows: shown.filter(mine).map((group) => row(panel, group, accounts, width, t)) });
  const here = part(({ file }) => Boolean(file)), own = part(({ file }) => !file);
  return [
    ...here.count ? [heading("In this repository", t, { count: here.count }), ...here.rows] : [], ...here.count && own.rows.length ? [heading("In your accounts", t, { count: own.count })] : [], ...own.rows,
    ...more.length ? [buttons(more, t)] : [], ...others("rows", hidden, t),
  ];
}

/** Why no connection shows, or that the list is an old one. @param {Panel} panel @param {boolean} here whether the list is of the shown folder @param {string} machine @returns {State | null} */
export function nothing(panel, here, machine) {
  const { error } = panel.reads;
  if (machine) return { title: `This terminal runs on ${machine}`, text: "Connections reads only this computer." };
  if (!here) return { title: "Loading connections…", kind: "loading" };
  if (!error) return null;
  const action = error.unlisted ? accountsButton : tryAgain("Read the connections again", (cx) => panel.readAgain(cx));
  return { title: "Cannot read the connections", text: error.message, kind: "failed", action };
}

/** @param {Panel} panel @param {Connections} found @param {Theme} t @returns {Line[]} */
export function overview(panel, { repo, accounts }, t) {
  const { filter, reads } = panel, query = filter.query(), all = reads.groups(), cli = throughCli(panel, repo.services, t);
  if (query) {
    const only = accounts.find(({ id }) => id === query), lines = [...table(panel, all.filter((group) => fits(panel, group, only)), accounts, t), ...cli];
    if (lines.length) return lines;
    return only?.error ? unreadable(panel, [only], t) : [stateLine({ title: only ? `${nameOf(only.id)} has no servers` : filter.nothing() }, t)];
  }
  const parts = split(all, accounts), first = Math.max(6, Math.floor(TILES / Math.max(1, parts.tiles.length)));
  return [
    ...needs(panel, all, t),
    ...repo.files.flatMap(({ file, path, error }) => error ? [stateLine({ title: `Cannot read ${file}`, text: error, kind: "failed", action: tryAgain("Read the file again", (cx) => panel.readAgain(cx), { id: `again-${path}` }) }, t)] : []),
    ...accounts.flatMap((account) => [...unreadable(panel, [account], t), ...unchecked(panel, account, t)]),
    ...table(panel, parts.table, accounts, t), ...parts.tiles.flatMap(({ account, list }) => tiles(panel, account, list, first, t)), ...cli,
    ...!accounts.length ? [stateLine(noAccounts, t)] : !all.length ? [stateLine({ title: "No servers yet", text: "Choose Add… to add one to an account." }, t)] : [],
  ];
}
