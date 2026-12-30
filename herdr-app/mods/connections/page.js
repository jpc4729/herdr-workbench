// The page of one service in the Connections panel: each account with its state, its switch and its other changes.
import { div, svg } from "gpui-kit";
import { Button, Switch, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { clock } from "../../shared/record.js";
import { openFile } from "../../shared/open.js";
import { tilde } from "../../shared/paths.js";
import { logo, toolBrand } from "./brands.js";
import { accountName, actions, advice, checkAbout, draft, owner, question, reasons, wantsUser } from "./model.js";
import { CLEAR, INSET, button, buttons, caption, copying, edge, note, quiet, warned } from "./parts.js";
import { unchecked, unreadable } from "./table.js";

/** @import { Context } from "gpui-kit" */
/** @import { Line, Stop } from "../../shared/lines.js" */
/** @import { Account, Action, Connections, Group, Place, Server } from "./model.js" */
/** @import { Press, Theme } from "./parts.js" */
/** @import ConnectionsPanel from "./main.js" */
/** How the page shows an account. `own` is the name of the server, if the page does not say it. @typedef {{ alone: boolean, own: string, file: boolean, slot: boolean }} How */

const SWITCH = 36; // the px of a switch with its border

/**
 * The open question, the running change or the error of a place, then its other changes.
 * @param {ConnectionsPanel} panel @param {Place} place @param {Theme} t @param {Action[]} list @param {number} [inset] @returns {Line[]}
 */
function changes(panel, place, t, list, inset = INSET) {
  const { asking } = panel, { id, account, server } = place;
  if (panel.busy === id) return [note(`busy-${id}`, "Changing…", t, { inset })];
  const failed = panel.failed.id === id ? [note(`failed-${id}`, panel.failed.text, t, { wrong: true, inset }), ...copying(id, panel.failed.text, t, inset)] : [];
  if (asking?.place.id !== id) return list.length ? [...failed, buttons(list.map((action) => panel.act(place, action)), t, { inset })] : failed;
  const { action } = asking, said = question(action.act, server, panel.who(account));
  return [...failed, buttons([
    { id: `yes-${id}`, text: action.text, about: said, press: (cx) => panel.press(place, action, cx) },
    { id: `no-${id}`, text: "Cancel", about: "Change nothing", press: (cx) => panel.cancel(cx) },
  ], t, { before: said, inset, wide: true })];
}

/** Where a server is. @param {string} id @param {Server} server @param {Theme} t @param {{ opens?: boolean, inset?: number, more?: Press[] }} [how] @returns {Line} */
function source(id, server, t, { opens = false, inset = INSET, more = [] } = {}) {
  // The file of an account can have keys in it, so the panel gives only its name.
  const path = server.managed || (opens ? server.source : "");
  const told = `Defined in ${server.shown}${server.managed ? `, from ${tilde(server.managed, home())}` : ""}`;
  const open = { id: `open-${id}`, text: server.managed ? "Open source" : "Open file", about: path, press: (/** @type {Context} */ cx) => { cx.spawn((cx) => openFile({ path }, cx)); } };
  const list = path ? [open, ...more] : more;
  return list.length ? buttons(list, t, { before: told, inset }) : note(`open-${id}`, told, t, { inset });
}

/** @param {ConnectionsPanel} panel @param {Place} place @param {Action} turn @param {Theme} t @param {string} chosen */
function toggle(panel, place, turn, t, chosen) {
  const { id, account, server } = place, key = `switch-${id}`, off = Boolean(panel.busy);
  const knob = div().size(12).rounded(6).bg(server.on ? t.accent_foreground : t.muted);
  // A switch shows no tooltip of its own.
  return h_flex().id(`about-${key}`).flex_none().tooltip(turn.about)
    .child(Switch.new(key).checked(server.on).disabled(off).flex().flex_none().w(SWITCH).p(3).rounded(12).border_1().border_color(edge(chosen === key, t))
      .accessibility_label(`${server.name} in ${panel.who(account)}`).when(!off, (el) => el.cursor_pointer()).on_change((_on, cx) => panel.press(place, turn, cx))
      .child(div().w(28).h(16).p(2).flex().rounded(8).bg(server.on ? off ? t.dim : t.accent : t.hover).when(server.on, (el) => el.justify_end()).child(knob)));
}

/** One account that has the service, with what it can do here. @param {ConnectionsPanel} panel @param {Place} place @param {How} how @param {Theme} t @returns {Line[]} */
function member(panel, place, { alone, own, file, slot }, t) {
  const { id, account, server } = place, name = panel.who(account), tool = panel.toolOf(account), state = panel.said(place), off = Boolean(panel.busy);
  const checked = panel.checked(account, server.name), wants = wantsUser(server, checked), open = alone || panel.open === id;
  const list = actions(server, name, checked), first = panel.loginOf(place), login = first && panel.act(place, first, true);
  const turn = list.find(({ act }) => act === "on" || act === "off");
  const rest = list.filter((action) => action.act !== first?.act && action !== turn && !(file && action.act === "remove"));
  /** @param {Context} cx */
  const fold = (cx) => {
    panel.open = open ? "" : id;
    panel.asking = null;
    cx.notify();
  };
  /** @type {Stop[]} */
  const stops = [{ id, press: alone ? undefined : fold }];
  if (login) stops.push({ id: login.id, press: off ? undefined : login.press });
  if (turn) stops.push({ id: `switch-${id}`, press: off ? undefined : (cx) => panel.press(place, turn, cx) });
  /** @param {string} chosen */
  const draw = (chosen) => {
    // The names wrap: a change for another account than the user thinks is wrong.
    const words = v_flex().flex_1().min_w(0).line_height("17px")
      .child(h_flex().flex_wrap().gap_x(6).child(div().max_w("100%").child(name))
        .when(Boolean(own), (el) => el.child(div().max_w("100%").text_size(13).text_color(quiet(chosen === id, t)).child(own))))
      .child(wants ? warned(state, t) : div().text_size(13).line_height("16px").text_color(quiet(chosen === id, t)).child(state));
    const said = `${name}${own ? `, ${own}` : ""}. ${state}`;
    const main = alone ? h_flex().id(id).role("list_item").accessibility_label(said)
      : Button.new(id).flex().items_center().cursor_pointer().accessibility_label(`${said}. ${open ? "Open" : "Closed"}`)
        .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => fold(cx));
    return h_flex().flex_none().min_h(42).pl(8).pr(14).gap(8).items_center()
      .child(main.flex_1().min_w(0).px(5).py(4).gap(8).rounded(4).border_1().border_color(edge(chosen === id, t)).tooltip(`${server.target}\n${server.where}`)
        .child(logo(toolBrand(tool), t)).child(words)
        .when(!alone, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))))
      .when(Boolean(login), (el) => el.child(button(/** @type {Press} */ (login), t, chosen)))
      .when(slot && !turn, (el) => el.child(div().w(SWITCH).flex_none()))
      .when(Boolean(turn), (el) => el.child(toggle(panel, place, /** @type {Action} */ (turn), t, chosen)));
  };
  const last = panel.last.get(panel.lastKey(account, panel.result.found?.repo.root ?? "", server));
  const details = !open ? [] : [
    ...checked === "failed" && server.on ? [note(`advice-${id}`, advice(server, tool), t, { inset: INSET })] : [],
    ...file ? [] : [note(`about-${id}`, `${server.target} · ${server.where}`, t, { inset: INSET }), source(id, server, t)],
    ...last ? [note(`last-${id}`, `Last check, ${clock(last.at, Date.now())}: ${last.text}`, t, { inset: INSET })] : [],
  ];
  return [{ stops, draw }, ...details, ...changes(panel, place, t, open ? rest : [])];
}

/** Each reason why a change is not possible, once, with the accounts that it is for. @param {ConnectionsPanel} panel @param {Place[]} places @param {Theme} t @param {string[]} [whole] the reasons that are for each account @returns {Line[]} */
function limits(panel, places, t, whole = []) {
  /** @type {Map<string, Set<string>>} */
  const said = new Map(), { found } = panel.result;
  /** @param {string} why @param {string} account */
  const say = (why, account) => { said.set(why, (said.get(why) ?? new Set()).add(account)); };
  for (const { account, server } of places) {
    const tool = panel.toolOf(account), { name } = server;
    for (const why of reasons(server, [server.why])) if (!whole.includes(why)) say(why, account);
    // Grok keeps one list of the names that are off.
    const twins = tool === "grok" && !server.why.switch && found && panel.serversOf(account, found).filter((other) => other.name === name).length > 1;
    if (twins) say(`Grok turns all servers with the name ${name} on or off together.`, account);
    if (!checkAbout(tool)) say("Antigravity has no command that checks a connection. See /mcp in a session.", account);
  }
  const all = [...new Set(places.map(({ account }) => account))];
  /** The accounts, if the reason is not for all of them and does not name the tool itself. @param {string} why @param {string[]} mine */
  const whose = (why, mine) => {
    const tool = panel.toolOf(mine[0]), named = why.includes(panel.who(mine[0]).split(" · ")[0]);
    return mine.length === all.length || named && all.every((id) => mine.includes(id) || panel.toolOf(id) !== tool) ? "" : panel.names(mine);
  };
  const lines = [...whole, ...[...said].map(([why, accounts]) => [whose(why, [...accounts]), why].filter(Boolean).join(": "))];
  return lines.length ? [caption("Good to know", t), ...lines.map((why, i) => note(`why-${i}`, why, t))] : [];
}

/** An account without the service. @param {ConnectionsPanel} panel @param {Account} account @param {{ name: string, target: string }} filled @param {Theme} t @returns {Line} */
function spare(panel, account, filled, t) {
  const name = accountName(account), off = Boolean(panel.busy);
  const add = { id: `add-${account.id}`, text: "Add…", about: `Add it to ${name}`, off, press: (/** @type {Context} */ cx) => panel.openForm(cx, account.id, filled) };
  return {
    stops: account.add ? [] : [{ id: add.id, press: off ? undefined : add.press }],
    draw: (chosen) => h_flex().flex_none().min_h(32).px(14).py(3).gap(8).items_center().child(logo(toolBrand(account.tool), t))
      .child(v_flex().flex_1().min_w(0).child(div().child(name))
        .when(Boolean(account.add), (el) => el.child(div().text_size(13).line_height("16px").text_color(t.muted).child(account.add))))
      .when(!account.add, (el) => el.child(button(add, t, chosen).border_color(chosen === add.id ? t.accent : CLEAR))),
  };
}

/** @param {ConnectionsPanel} panel @param {Group} group @param {Connections} found @param {Theme} t @returns {Line[]} */
export function service(panel, group, { accounts }, t) {
  const { key, file, server, places } = group, mine = new Set(places.map(({ account }) => account));
  const others = accounts.filter(({ id, error }) => !error && !mine.has(id)), names = panel.names(others.map(({ id }) => id));
  const how = { alone: places.length === 1 && !file, file: Boolean(file), slot: places.some(({ server }) => !server.why.switch) };
  const lines = [
    ...accounts.filter(({ id }) => mine.has(id)).flatMap((account) => unchecked(panel, account, t)),
    ...places.flatMap((place) => member(panel, place, { ...how, own: place.own ?? "" }, t)),
  ];
  const unknown = unreadable(accounts.filter(({ id }) => !mine.has(id)), t);
  if (file && server) {
    const remover = owner(file.tool, accounts), place = { id: key, account: remover, server: { ...server, where: file.file } };
    const can = remover ? actions({ ...server, remote: false, why: { ...server.why, switch: "No" } }, panel.who(remover)) : [];
    const alone = remover || server.why.remove ? [] : [`Only ${file.tool} can remove it here, and it has no connected account. You can edit the file.`];
    const more = panel.busy !== key && panel.asking?.place.id !== key ? can.map((action) => panel.act(place, action)) : [];
    return [
      note(`about-${key}`, `${server.name} · ${server.target}`, t), source(key, server, t, { opens: true, inset: 14, more }), ...changes(panel, place, t, [], 14),
      ...lines, ...others.length ? [note("others", `Not loaded by ${names}.`, t)] : [], ...unknown, ...limits(panel, places, t, [...reasons(server, [server.why]), ...alone]),
    ];
  }
  const filled = draft(group);
  const missing = !others.length ? [] : filled ? [caption("Not added", t), ...others.map((account) => spare(panel, account, filled, t))]
    : [note("others", `Not in ${names}. The panel does not know its whole address or command, so Add… cannot fill it in.`, t)];
  return [...lines, ...missing, ...unknown, ...limits(panel, places, t)];
}
