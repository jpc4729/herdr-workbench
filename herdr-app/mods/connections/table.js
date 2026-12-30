// The list of the Connections panel: what needs the user, the table with a column for each account, the
// tiles, and the services that the repository uses through a CLI.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { home, run } from "herdr";
import { tilde } from "../../shared/paths.js";
import { widthOf } from "./text-width.js";
import { logo, toolBrand } from "./brands.js";
import { accountName, labels, runs, split, wantsUser } from "./model.js";
import { button, buttons, caption, copying, edge, note, picture, quiet, sign, warned } from "./parts.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Account, Connections, Group, Service } from "./model.js" */
/** @import { Press, Theme } from "./parts.js" */
/** @import ConnectionsPanel from "./main.js" */

const ROW = 26; // the px of a service in the table
const COL = 29; // the px of an account in the table, for most names of 4 letters
const SMALL = 24; // of a column, if the panel has less room
const LONG = 68; // of a column with a longer name, if all accounts have room for it
const NAME = 120; // the least room for the name of a service
const MOST = 3; // of the services that need the user, before “more”
const BESIDE = 480; // from this width, the account is beside the name of what needs the user
// Herdr stops a render after 50 ms, so a long list shows a part until the user asks for more. The numbers leave about half of that time.
const ROWS = 40, TILES = 72, MORE = 60, CELLS = 700;

/** The px of the column of each account, or 0 in a narrow panel, which has only the total. @param {number} width of the panel @param {Account[]} accounts */
export function column(width, accounts) {
  const room = width - 24, many = accounts.length;
  return room - many * LONG >= 2 * NAME ? LONG : [COL, SMALL].find((col) => room - many * col >= NAME) ?? 0;
}

/**
 * The first items of a part of the list, and the button that shows more of them.
 * @template T @param {ConnectionsPanel} panel @param {string} part @param {T[]} list @param {number} first @param {number} [most] @returns {{ shown: T[], more: Press[], hidden: number }}
 */
function some(panel, part, list, first, most = MORE) {
  if (list.length <= first + 1) return { shown: list, more: [], hidden: 0 };
  const open = panel.expanded === part, shown = list.slice(0, open ? Math.max(first, most) : first), rest = list.length - first;
  /** @param {Context} cx */
  const press = (cx) => {
    panel.expanded = open ? "" : part;
    cx.notify();
  };
  const more = { id: `more-${part}`, text: open ? "Show fewer" : `${rest} more`, about: open ? "Show only the first ones" : `Show more of the other ${rest}`, press };
  return { shown, more: [more], hidden: open ? list.length - shown.length : 0 };
}

/** What the user can do if a part is still too long. @param {string} part @param {number} hidden @param {Theme} t */
const others = (part, hidden, t) => hidden ? [note(`hidden-${part}`, `${hidden} do not show. Type a name to find one.`, t)] : [];

/** The services that need the user come first. @param {ConnectionsPanel} panel @param {Group[]} list @param {Theme} t @returns {Line[]} */
function needs(panel, list, t) {
  const all = list.flatMap((group) => {
    const places = group.places.filter(({ account, server }) => wantsUser(server, panel.checked(account, server.name)));
    if (!places.length) return [];
    const [first] = places, { id, account, server } = first, states = new Set(places.map((place) => panel.said(place)));
    // One sign-in counts for all accounts of Codex with this name and address. For other accounts, the page has a button for each.
    const one = places.every(({ server: other }, i) => !i || server.shared && other.shared && other.name === server.name && other.link === server.link);
    const many = new Set(places.map((place) => place.account)).size;
    const who = many > 1 && !one ? `${many} accounts` : server.shared ? panel.sharers(first) : panel.short(account);
    const login = one && panel.loginOf(first);
    /** @param {Context} cx */
    const go = (cx) => panel.go(group.key, cx, id);
    /** @type {Press} */
    const details = { id: `details-${id}`, text: "Details", about: `Show what is wrong with ${group.name}`, press: go };
    return [{
      id: `need-${group.key}`, group, go, last: !login, state: states.size > 1 ? "Needs you" : [...states][0],
      whose: [who, one && first.own, group.under].filter(Boolean).join(" · "), brand: one || many === 1 ? toolBrand(panel.toolOf(account)) : "",
      about: [group.name, ...places.map((place) => panel.line(group, place))], action: login ? panel.act(first, login, true) : details,
    }];
  }).sort((a, b) => Number(a.last) - Number(b.last));
  if (!all.length) return [];
  const { shown, more, hidden } = some(panel, "needs", all, MOST, 20), beside = panel.width >= BESIDE;
  /** @param {typeof all[number]} item @param {string} chosen */
  const line = ({ id, group, state, whose, brand, go, about, action }, chosen) => {
    const name = h_flex().min_w(0).gap(8).items_center().child(div().flex_1().min_w(0).line_height("17px").child(group.name)).child(warned(state, t));
    // The account wraps, because a sign-in for another account than the user thinks is wrong.
    const account = h_flex().min_w(0).gap(5).items_center().when(Boolean(brand), (el) => el.child(logo(brand, t)))
      .child(div().flex_1().min_w(0).text_size(13).line_height("18px").text_color(t.foreground).child(whose));
    return h_flex().pr(3).gap(6).items_center()
      .child(Button.new(id).flex().flex_1().min_w(0).min_h(beside ? 26 : 40).px(5).py(2).gap(8).items_center().rounded(4).cursor_pointer()
        .border_1().border_color(edge(chosen === id, t)).tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
        .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => go(cx)).child(picture(group, t))
        .child(beside ? h_flex().flex_1().min_w(0).gap(12).items_center().child(name.flex_1()).child(account.flex_1())
          : v_flex().flex_1().min_w(0).gap(1).child(name).child(account)))
      .child(action.main ? button(action, t, chosen) : button(action, t, chosen).bg(t.selected));
  };
  return [{
    stops: [...shown.flatMap(({ id, go, action }) => [{ id, press: go }, { id: action.id, press: action.off ? undefined : action.press }]), ...more],
    draw: (chosen) => v_flex().id("needs").flex_none().mx(8).mt(2).mb(4).p(3).rounded(8).bg(t.raised).role("group").accessibility_label(`${all.length} need you`)
      .children(shown.map((item) => line(item, chosen)))
      .when(more.length > 0, (el) => el.child(h_flex().h(28).px(3).child(button(more[0], t, chosen).bg(t.selected)))),
  }, ...others("needs", hidden, t)];
}

/** The names of the columns, which stay above the list. A click filters it by the account. @param {ConnectionsPanel} panel @param {Account[]} accounts @param {number} width of a column @param {Theme} t */
export function heads(panel, accounts, width, t) {
  const long = width === LONG, size = long ? 11 : width === SMALL ? 9 : 10, names = labels(accounts, long ? 9 : 4, (text) => widthOf(text, size) <= width), query = panel.filter.query();
  return h_flex().id("heads").flex_none().pl(14).pr(10).pb(2).items_end().text_color(t.muted)
    .child(div().flex_1().min_w(0).pb(2).truncate().text_size(13).child("Service"))
    .children(accounts.map(({ id, tool, shown }) => {
      const busy = panel.queue.has(id), only = query === id;
      const about = `${panel.who(id)}, ${shown}${busy ? ". Checking…" : ""}. ${only ? "Shows only its services. Click to show all" : "Click to show only its services"}.`;
      return Button.new(`head-${id}`).selected(only).flex().flex_col().w(width).flex_none().items_center().gap(2).py(2).rounded(4).cursor_pointer()
        .border_1().border_color(edge(only, t)).tooltip(about).accessibility_label(about).hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
        .on_click((_e, cx) => only ? panel.filter.hide(cx) : panel.filter.show(cx, id))
        .child(logo(toolBrand(tool), t)).child(div().whitespace_nowrap().text_size(size).line_height("13px").text_color(quiet(only, t)).child(names.get(id) ?? ""));
    }));
}

/** @param {ConnectionsPanel} panel @param {Group} group @param {Account[]} accounts @param {number} width of a column @param {Theme} t @returns {Line} */
function row(panel, group, accounts, width, t) {
  const id = `row-${group.key}`, about = panel.about(group);
  const on = new Set(group.places.filter(({ account, server }) => runs(server, panel.checked(account, server.name))).map(({ account }) => account)).size;
  /** @param {Context} cx */
  const press = (cx) => panel.go(group.key, cx);
  /** @param {Account} account */
  const cell = (account) => {
    const mine = group.places.filter((place) => place.account === account.id);
    return h_flex().w(width).flex_none().justify_center().child(sign(account.error ? "unread" : panel.mark(mine), t, mine.length));
  };
  const total = () => h_flex().flex_none().gap(6).items_center().text_size(13).text_color(t.muted)
    .when(panel.mark(group.places) === "wants", (el) => el.child(sign("wants", t))).child(`On in ${on} of ${accounts.length}`);
  return {
    stops: [{ id, press }],
    draw: (chosen) => Button.new(id).flex().flex_none().w_full().h(ROW).pl(13).pr(9).items_center().cursor_pointer().border_1().border_color(edge(chosen === id, t))
      .tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
      .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => press(cx))
      .child(h_flex().flex_1().min_w(0).pr(6).gap(8).items_center().child(picture(group, t))
        .child(div().min_w(0).truncate().text_color(quiet(on > 0, t)).child(group.name))
        .when(Boolean(group.under), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(group.under))))
      .children(width ? accounts.map(cell) : [total()]),
  };
}

/** The services that only one account has. @param {ConnectionsPanel} panel @param {Account} account @param {Group[]} list @param {number} first @param {Theme} t @returns {Line[]} */
function tiles(panel, account, list, first, t) {
  const { shown, more, hidden } = some(panel, `tiles-${account.id}`, list, first);
  const items = shown.map((group) => ({
    group, id: `row-${group.key}`, mark: panel.mark(group.places), about: panel.about(group), press: (/** @type {Context} */ cx) => panel.go(group.key, cx),
  }));
  /** @param {typeof items[number]} item @param {string} chosen */
  const tile = ({ group, id, mark, about, press }, chosen) => Button.new(id).flex().flex_none().max_w("100%").h(26).px(7).gap(6).items_center().rounded(4)
    .bg(t.raised).border_1().border_color(edge(chosen === id, t)).cursor_pointer().text_size(13).tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
    .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => press(cx))
    .child(picture(group, t)).child(div().min_w(0).truncate().text_color(quiet(mark !== "off", t)).child(group.name))
    .when(Boolean(group.under), (el) => el.child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(group.under)))
    .when(mark !== "on" || group.places.length > 1, (el) => el.child(sign(mark, t, group.places.length)));
  return [caption(`Only in ${accountName(account)}`, t, { brand: toolBrand(account.tool), end: `${list.length}` }), {
    stops: [...items.map(({ id, press }) => ({ id, press })), ...more],
    draw: (chosen) => h_flex().flex_none().flex_wrap().px(14).pb(2).gap(5).items_center().children(items.map((item) => tile(item, chosen)))
      .children(more.map((item) => button(item, t, chosen))),
  }, ...others(`tiles-${account.id}`, hidden, t)];
}

/** The services that the repository uses through a CLI. @param {ConnectionsPanel} panel @param {Service[]} services @param {Theme} t @returns {Line[]} */
function throughCli(panel, services, t) {
  const asked = panel.signedIn.get(panel.result.found?.repo.root ?? "");
  const fits = services.filter(({ id, name, project, shown, note }) => panel.filter.matches("Services", name, project, shown, note, asked?.found[id]?.account));
  if (!fits.length) return [];
  return [caption("Used here through a CLI", t, { end: "Read only" }), ...fits.map((service) => {
    const { id, name, project, source, shown, note } = service, stop = `cli-${services.indexOf(service)}`, who = asked?.found[id];
    const account = who ? who.account || who.note : asked?.busy ? "Checking…" : "Account not known", under = project || note || "No project in this file";
    /** @param {string} chosen */
    const draw = (chosen) => h_flex().id(stop).role("list_item").flex_none().h(ROW).px(13).gap(8).items_center().border_1().border_color(edge(chosen === stop, t))
      .accessibility_label([name, under, shown, account].join(". ")).tooltip([name, under, tilde(source, home()), account].join("\n"))
      .child(logo(id, t)).child(div().flex_none().child(name)).child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(under))
      .child(div().flex_none().max_w("50%").truncate().text_size(13).text_color(t.muted).child(account));
    return { stops: [{ id: stop }], draw };
  })];
}

/** Whether the filter shows a service. The name of an account finds only this one, not also one with a longer name. @param {ConnectionsPanel} panel @param {Group} group @param {Account} [only] */
function fits(panel, group, only) {
  const { name, file, places } = group;
  if (only) return places.some(({ account }) => account === only.id);
  group.words ??= [name, file?.file, ...places.flatMap(({ account, server }) => [account, panel.who(account), server.name, server.target, server.where, server.shown, server.note])].filter(Boolean).join("\n");
  return panel.filter.matches(group.words, ...places.map((place) => panel.said(place)));
}

/** @param {ConnectionsPanel} panel @param {Connections} found @param {Theme} t @returns {Line[]} */
export function overview(panel, { repo, accounts }, t) {
  const query = panel.filter.query(), only = accounts.find(({ id }) => id === query), all = panel.groups(), width = column(panel.width, accounts);
  const parts = query ? { table: all.filter((group) => fits(panel, group, only)), tiles: [] } : split(all, accounts), cli = throughCli(panel, repo.services, t);
  const { shown, more, hidden } = some(panel, "rows", parts.table, ROWS, Math.floor(CELLS / (accounts.length + 4)));
  const inRepo = shown.filter(({ file }) => file), own = shown.filter(({ file }) => !file);
  /** @param {Group[]} list */
  const rows = (list) => list.map((group) => row(panel, group, accounts, width, t));
  const table = [
    ...inRepo.length ? [caption("In this repository", t), ...rows(inRepo)] : [], ...inRepo.length && own.length ? [caption("In your accounts", t)] : [], ...rows(own),
    ...more.length ? [buttons(more, t)] : [], ...others("rows", hidden, t),
  ];
  if (query) {
    if (table.length || cli.length) return [...table, ...cli];
    return [only ? note("nothing", only.error ? `${accountName(only)}: ${only.error}` : `${accountName(only)} has no server.`, t, { wrong: Boolean(only.error) })
      : note("nothing", panel.filter.nothing(), t)];
  }
  const first = Math.max(6, Math.floor(TILES / Math.max(1, parts.tiles.length)));
  return [
    ...needs(panel, all, t),
    ...repo.files.flatMap((file, i) => file.error ? [note(`file-${i}`, `${file.file}: ${file.error}`, t, { wrong: true })] : []),
    ...accounts.flatMap((account) => [...unreadable([account], t), ...unchecked(panel, account, t)]),
    ...table, ...parts.tiles.flatMap(({ account, list }) => tiles(panel, account, list, first, t)), ...cli, ...accounts.length ? [] : noAccounts(t),
    ...accounts.length && !all.length ? [note("empty", "No servers yet. Choose Add… to add one.", t)] : [],
  ];
}

/** @param {Theme} t @returns {Line[]} */
export const noAccounts = (t) => [note("no-accounts", "No account is connected.", t), openAccounts(t)];

/** @param {Theme} t */
export const openAccounts = (t) => buttons([{ id: "open-accounts", text: "Open Accounts", about: "Connect an account of a tool", main: true, press: () => { run("workbench-spaces.accounts"); } }], t);

/** The accounts whose servers are not known. @param {Account[]} accounts @param {Theme} t */
export const unreadable = (accounts, t) => accounts.filter(({ error }) => error)
  .map((account) => note(`error-${account.id}`, `${accountName(account)}: ${account.error}`, t, { wrong: true }));

/** Why the last check of an account failed. @param {ConnectionsPanel} panel @param {Account} account @param {Theme} t */
export function unchecked(panel, account, t) {
  const failed = panel.checks.get(panel.checkKey(account.id))?.error;
  return failed ? [note(`checkerror-${account.id}`, `The check of ${accountName(account)} failed: ${failed}`, t, { wrong: true }), ...copying(`check-${account.id}`, failed, t)] : [];
}

/** What the marks of the table say. @param {ConnectionsPanel} panel @param {Group[]} list @param {Account[]} accounts @param {Theme} t */
export function legend(panel, list, accounts, t) {
  const cells = list.flatMap(({ places }) => [...new Set(places.map(({ account }) => account))].map((id) => places.filter(({ account }) => account === id)));
  const marks = cells.map((mine) => panel.mark(mine)), twice = cells.some((mine, i) => mine.length > 1 && marks[i] !== "wants");
  /** @param {Element} el @param {string} text */
  const item = (el, text) => h_flex().gap(5).items_center().child(el).child(text);
  return h_flex().id("legend").flex_none().flex_wrap().px(14).py(8).gap_x(14).gap_y(4).text_size(12).text_color(t.muted)
    .child(item(sign("on", t), "On")).when(marks.includes("ok"), (el) => el.child(item(sign("ok", t), "Connects")))
    .child(item(sign("off", t), "Off or not loaded")).child(item(sign("wants", t), "Needs you"))
    .when(twice, (el) => el.child(item(sign("on", t, 2), "Added 2 times"))).child(item(sign("none", t), "Not added"))
    .when(accounts.some(({ error }) => error), (el) => el.child(item(sign("unread", t), "Cannot read")));
}
