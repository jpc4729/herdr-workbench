// The page of one service in the Connections panel: each account with its state, its switch and its other changes.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { clock } from "../../../shared/time.js";
import { nameOf, toolName, toolOf } from "../../../shared/tools.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { toggle } from "../../../shared/ui/controls/choice.js";
import { chevron } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, PAD, SMALL, TWO_LINES, faint } from "../../../shared/ui/look.js";
import { stateLine } from "../../../shared/ui/layout/state.js";
import { openFile } from "../../../shared/window/files/open.js";
import { toolBrand } from "../model/brands.js";
import { actions, advice, checkAbout, inFile, names, reasons, serversOf, waits } from "../model/server.js";
import { draft } from "../model/services.js";
import { logo } from "./logo.js";
import { SIDE, buttons, copyCommand, heading, indented, note, opener, reached, warned } from "./parts.js";
import { unchecked, unreadable } from "./services.js";

/** @import { Context } from "gpui-kit" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { Line, Stop } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Account, Connections, Group, Place, Server } from "../model/server.js" */
/** @import { Panel } from "./parts.js" */
/** How the page shows its accounts. `alone`: there is one, with its details open. `file`: they load a server of the repository. `slot`: an account without a switch has its room. @typedef {{ alone: boolean, file: boolean, slot: boolean }} How */

const SWITCH = 36, RIM = 4; // px of a switch, and of the space around its track
const ARROW = 18; // px of the chevron and the space after it
const INSET = PAD + ARROW; // of the details of an account, below its logo

/** The running change or the error of a place, and its other changes. @param {Panel} panel @param {string} id @param {TextButton[]} list @param {number} inset @param {Theme} t @returns {Line[]} */
function changes({ changes: { busy, failed } }, id, list, inset, t) {
  if (busy === id) return [indented(stateLine({ title: "Changing…", kind: "loading" }, t), inset)];
  if (failed?.id !== id) return list.length ? [buttons(list, t, { inset })] : [];
  const { title, error } = failed, copy = copyCommand(id, error), all = copy ? [copy, ...list] : list;
  return [indented(stateLine({ title, text: error.message, kind: "failed" }, t), inset), ...all.length ? [buttons(all, t, { inset })] : []];
}

/** Where a server is, with a button for its file. That of an account can have keys in it, so the panel gives only its name. @param {string} id @param {Server} server @param {boolean} opens @param {number} inset @param {Theme} t @returns {Line} */
function source(id, server, opens, inset, t) {
  const path = server.managed || (opens ? server.source : ""), told = `Defined in ${server.shown}${server.managed ? `, from ${tilde(server.managed, home())}` : ""}`;
  if (!path) return note(`open-${id}`, told, t, { inset });
  const press = (/** @type {Context} */ cx) => { cx.spawn((cx) => openFile({ path }, cx)); };
  return buttons([{ id: `open-${id}`, text: server.managed ? "Open source" : "Open file", about: path, press }], t, { before: told, inset });
}

/** The address or the command of a server, and what else tells it from others. @param {string} id @param {Server} server @param {string} more @param {number} inset @param {Theme} t */
const target = (id, { remote, target }, more, inset, t) => remote ? note(id, `${target} · ${more}`, t, { inset }) : note(id, more, t, { code: target, inset });

/** One account that has the service, with what it can do here. @param {Panel} panel @param {Place} place @param {How} how @param {Theme} t @returns {Line[]} */
function member(panel, place, { alone, file, slot }, t) {
  const { checks } = panel, { id, account, server, own = "" } = place, name = nameOf(account), tool = toolOf(account), checked = checks.state(place), state = checks.said(place), wants = checks.wants(place);
  const open = alone || panel.open === id, off = Boolean(panel.changes.busy), inset = alone ? PAD : INSET, turnId = `switch-${id}`;
  const list = actions(server, name, checked), login = panel.changes.login(place), turn = list.find(({ act }) => act === "on" || act === "off");
  const rest = list.filter(({ act }) => !(login && act === "login") && act !== turn?.act && !(file && act === "remove"));
  /** @param {Context} cx */
  const fold = (cx) => panel.fold(id, cx);
  /** @param {Context} cx */
  const change = (cx) => panel.changes.press(place, turn.act, cx);
  /** @type {Stop[]} */
  const stops = [{ id, press: alone ? undefined : fold }];
  if (login) stops.push({ id: login.id, press: off ? undefined : login.press });
  if (turn) stops.push({ id: turnId, press: off ? undefined : change });
  /** @param {string} chosen */
  const draw = (chosen) => {
    const second = faint(chosen === id, t);
    // The names wrap: a change for another account than the user thinks is wrong.
    const words = v_flex().flex_1().min_w(0).line_height("18px")
      .child(h_flex().flex_wrap().gap_x(6).child(div().max_w("100%").child(name)).when(Boolean(own), (el) => el.child(div().max_w("100%").text_color(second).child(own))))
      .child(wants ? warned(state, t) : div().text_size(SMALL).text_color(second).child(state));
    const about = [own ? `${name}, ${own}` : name, state], tip = [server.target, server.where];
    const main = alone ? reached(h_flex().id(id), chosen === id, t).role("list_item").accessibility_label(about.join(". ")).tooltip(tip.join("\n")).px(PAD - 1)
      : opener({ id, about: [...about, open ? "Open" : "Closed"], tip, press: fold }, chosen, t).pl(PAD - 1).pr(4);
    return h_flex().flex_none().min_h(TWO_LINES).pr(turn ? SIDE - RIM : SIDE).gap(8).items_center()
      .child(main.flex_1().min_w(0).py(4).gap(8).when(!alone, (el) => el.child(h_flex().w(ARROW - 8).flex_none().text_color(t.muted).child(chevron(open)))).child(logo(toolBrand(tool), t)).child(words))
      .when(Boolean(login), (el) => el.child(textButton({ ...login, ring: chosen === login?.id }, t)))
      .when(slot && !turn, (el) => el.child(div().w(SWITCH - RIM).flex_none()))
      .when(Boolean(turn), (el) => el.child(toggle({ id: turnId, on: server.on, label: `${server.name} in ${name}`, about: turn.about, off, ring: chosen === turnId, change: (_on, cx) => change(cx) }, t)));
  };
  const next = advice(server, tool, checked), last = checks.lastOf(place);
  const details = !open ? [] : [
    ...next ? [note(`advice-${id}`, next, t, { inset })] : [],
    ...file ? [] : [target(`about-${id}`, server, server.where, inset, t), source(id, server, false, inset, t)],
    ...last ? [note(`last-${id}`, `Last check, ${clock(last.at, Date.now())}: ${last.text}`, t, { inset })] : [],
  ];
  return [{ stops, draw }, ...details, ...changes(panel, id, open ? rest.map((action) => panel.changes.button(place, action)) : [], inset, t)];
}

/** Each reason why a change is not possible, once, with the accounts that it is for. @param {Panel} panel @param {Place[]} places @param {Theme} t @param {string[]} [whole] the reasons that are for each account @returns {Line[]} */
function limits(panel, places, t, whole = []) {
  /** @type {Map<string, Set<string>>} */
  const said = new Map(), { found } = panel.reads;
  /** @param {string} why @param {string} account */
  const say = (why, account) => { said.set(why, (said.get(why) ?? new Set()).add(account)); };
  for (const place of places) {
    const { account, server } = place, tool = toolOf(account), { name } = server;
    // Its row says already that the server waits, and what to do.
    const why = waits(server, panel.checks.state(place)) ? { ...server.why, login: undefined } : server.why;
    for (const one of reasons(server, [why])) if (!whole.includes(one)) say(one, account);
    // Grok keeps one list of the names that are off.
    const twins = tool === "grok" && !server.why.switch && found && serversOf(account, found).filter((other) => other.name === name).length > 1;
    if (twins) say(`Grok turns all servers with the name ${name} on or off together.`, account);
    if (!checkAbout(tool)) say("Antigravity has no command that checks a connection. See /mcp in a session.", account);
  }
  const all = [...new Set(places.map(({ account }) => account))];
  /** The accounts, if the reason is not for all of them and does not name the tool itself. @param {string} why @param {string[]} mine */
  const whose = (why, mine) => {
    const tool = toolOf(mine[0]), named = why.includes(toolName(tool));
    return mine.length === all.length || named && all.every((id) => mine.includes(id) || toolOf(id) !== tool) ? "" : names(mine);
  };
  const lines = [...whole, ...[...said].map(([why, accounts]) => [whose(why, [...accounts]), why].filter(Boolean).join(": "))];
  return lines.length ? [heading("Good to know", t), ...lines.map((why, i) => note(`why-${i}`, why, t))] : [];
}

/** An account without the service. @param {Panel} panel @param {Account} account @param {{ name: string, target: string }} filled @param {Theme} t @returns {Line} */
function spare({ changes: { busy }, form }, { id, tool, add: stop }, filled, t) {
  /** @type {TextButton} */
  const add = { id: `add-${id}`, text: "Add…", about: `Add it to ${nameOf(id)}`, off: Boolean(busy), press: (cx) => form.show(id, filled, cx) };
  return {
    stops: stop ? [] : [{ id: add.id, press: add.off ? undefined : add.press }],
    draw: (chosen) => h_flex().flex_none().min_h(stop ? TWO_LINES : BUTTON_ROW).pl(PAD).pr(SIDE).py(3).gap(8).items_center().line_height("18px").child(logo(toolBrand(tool), t))
      .child(v_flex().flex_1().min_w(0).child(div().child(nameOf(id))).when(Boolean(stop), (el) => el.child(div().text_size(SMALL).text_color(t.muted).child(stop))))
      .when(!stop, (el) => el.child(textButton({ ...add, ring: chosen === add.id }, t))),
  };
}

/** @param {Panel} panel @param {Group} group @param {Connections} found @param {Theme} t @returns {Line[]} */
export function service(panel, group, { accounts }, t) {
  const { key, file, server, places } = group, mine = new Set(places.map(({ account }) => account));
  const others = accounts.filter(({ id, error }) => !error && !mine.has(id)), without = names(others.map(({ id }) => id));
  const how = { alone: places.length === 1 && !file, file: Boolean(file), slot: places.some(({ server }) => !server.why.switch) };
  const lines = [...accounts.filter(({ id }) => mine.has(id)).flatMap((account) => unchecked(panel, account, t)), ...places.flatMap((place) => member(panel, place, how, t))];
  const unknown = unreadable(panel, accounts.filter(({ id }) => !mine.has(id)), t);
  if (file && server) {
    const place = inFile(group, accounts), can = place.account ? actions({ ...server, remote: false, why: { ...server.why, switch: "No" } }, nameOf(place.account)) : [];
    const alone = place.account || server.why.remove ? [] : [`Only ${file.tool} can remove it here, and it has no connected account. You can edit the file.`];
    return [
      target(`about-${key}`, server, server.name, PAD, t), source(key, server, true, PAD, t), ...changes(panel, key, can.map((action) => panel.changes.button(place, action)), PAD, t),
      ...lines, ...others.length ? [note("others", `Not loaded by ${without}.`, t)] : [], ...unknown, ...limits(panel, places, t, [...reasons(server, [server.why]), ...alone]),
    ];
  }
  const filled = draft(group);
  const missing = !others.length ? [] : filled ? [heading("Not added", t, { count: others.length }), ...others.map((account) => spare(panel, account, filled, t))]
    : [note("others", `Not in ${without}. The panel does not know its whole address or command, so Add… cannot fill it in.`, t)];
  return [...lines, ...missing, ...unknown, ...limits(panel, places, t)];
}
