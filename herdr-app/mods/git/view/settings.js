// The Settings tab: each setting with its control, where its value comes from and the link that overrides or resets it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { linkButton } from "../../../shared/ui/controls/button.js";
import { radioRows, toggle } from "../../../shared/ui/controls/choice.js";
import { segments } from "../../../shared/ui/controls/tabs.js";
import { chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { SMALL } from "../../../shared/ui/look.js";
import { INTERVALS, originLabel, strategyNote } from "../model/settings.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Choices, Field, Setting } from "../model/settings.js" */
/** @import { RepoSettings } from "../state/settings.js" */

/** @type {{ value: Choices["strategy"], text: string, about: string }[]} */
const STRATEGIES = [
  { value: "merge", text: "Merge", about: "Fast-forwards when it can, else makes a merge commit." },
  { value: "rebase", text: "Rebase", about: "Replays your unpushed commits on top. Stops if files have changes." },
  { value: "ff-only", text: "Fast-forward only", about: "Pulls only when you have no commits of your own." },
];
const NAMES = { strategy: "pull strategy", prune: "pruning", autofetch: "auto-fetch", minutes: "auto-fetch interval" };

/** @param {Setting} setting */
function originOf({ workbench, overridden, origin, winner }) {
  if (workbench) return overridden ? "Saved in Workbench" : "Workbench default";
  return originLabel(origin, home()) + (winner ? ` · ${originLabel(winner, home())} wins in this checkout` : "");
}

/** What the link of a setting does, or null. @param {RepoSettings} repo @param {Field} field @param {Setting} setting @param {boolean} locked @returns {{ text: string, about: string, press: (cx: Context) => void } | null} */
function linkOf(repo, field, { workbench, overridden }, locked) {
  if (locked) return { text: "Override", about: `Override the ${NAMES[field]} for ${repo.repo}`, press: (cx) => repo.unlock(field, cx) };
  return overridden ? { text: "Reset", about: `Use the ${workbench ? "default" : "inherited"} ${NAMES[field]} in ${repo.repo}`, press: (cx) => repo.apply(field, null, cx) } : null;
}

/** @param {RepoSettings["status"][Field]} status @param {Theme} t */
function saveState(status, t) {
  const line = h_flex().gap(5).items_center().text_size(SMALL).text_color(t.muted);
  if (status === "saving") return line.child(spinner(t.muted)).child("Saving");
  return status === "saved" ? line.child(icon(chromeIcon("check"))).child("Saved") : div();
}

/** @param {RepoSettings} repo @param {Field} field @param {Setting} setting @param {string} title @param {(off: boolean) => Element} control @param {Theme} t */
function settingField(repo, field, setting, title, control, t) {
  const status = repo.status[field], failed = repo.failed[field], locked = !setting.workbench && !setting.overridden && !repo.unlocked.has(field), link = linkOf(repo, field, setting, locked);
  return v_flex().flex_none().pt(14).gap(4)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_1().text_size(SMALL).font_semibold().text_color(t.muted).child(title))
      .child(saveState(status, t)))
    .child(control(locked || status === "saving"))
    .child(h_flex().px(10).gap(8).items_center().text_size(SMALL).text_color(t.muted)
      // With no pull setting at all, the note of the strategy says what Git does.
      .child(div().flex_1().min_w(0).child(field === "strategy" && setting.value === null && !setting.origin ? "" : originOf(setting)))
      .when(Boolean(link), (el) => el.child(linkButton({ id: `rg-link-${field}`, ...link }, t))))
    .when(Boolean(failed), (el) => el.child(div().role("alert").px(10).text_color(t.blocked).child(`Cannot save the ${NAMES[field]}: ${failed}`)));
}

/** @param {RepoSettings} repo @param {Setting} setting @param {boolean} off @param {Theme} t */
function strategyControl(repo, { value, values }, off, t) {
  const note = strategyNote(values["pull.rebase"], values["pull.ff"]);
  return v_flex().gap(4)
    .child(radioRows({ id: "rg-strategy", label: "Pull strategy", options: STRATEGIES, current: value, off, lines: true, choose: (value, cx) => repo.apply("strategy", /** @type {Choices["strategy"]} */ (value), cx) }, t))
    .when(Boolean(note), (el) => el.child(div().px(10).text_color(t.muted).child(note)));
}

/** @param {RepoSettings} repo @param {"prune" | "autofetch"} field @param {string} text @param {{ on: boolean, off: boolean, note?: string }} how @param {Theme} t */
const switchControl = (repo, field, text, how, t) => toggle({ id: `rg-${field}`, label: text, text, ...how, change: (on, cx) => repo.apply(field, on, cx) }, t);

/** A value from outside this window can be none of the choices. @param {RepoSettings} repo @param {number} minutes @param {{ off: boolean, narrow: boolean }} how @param {Theme} t */
const intervalControl = (repo, minutes, { off, narrow }, t) => v_flex().px(10).gap(4)
  .child(h_flex().child(segments({
    id: "rg-minutes", label: "Fetch every", options: INTERVALS.map((n) => /** @type {[number, string]} */ ([n, `${n} min`])), current: minutes, off, stacked: narrow,
    choose: (n, cx) => repo.apply("minutes", n, cx),
  }, t)))
  .when(!INTERVALS.includes(minutes), (el) => el.child(div().text_color(t.muted).child(`Every ${minutes} min, set outside this window`)));

/** @param {RepoSettings} repo @param {boolean} narrow @param {Theme} t */
export function settingsTab(repo, narrow, t) {
  const failed = repo.error && stateNote({
    kind: "failed", title: "Cannot read the Git settings", text: repo.error, action: repo.checkout ? tryAgain("Read the Git settings again", (cx) => repo.readAgain(cx)) : undefined,
  }, t);
  if (!repo.entries) return div().pt(12).child(failed || stateNote({ kind: "loading", title: "Loading the Git settings…" }, t));
  const { strategy, prune, autofetch, minutes } = repo.values(), scope = repo.checkouts === 1 ? "its only checkout" : `all ${repo.checkouts} checkouts`;
  return v_flex().id("rg-settings").flex_1().min_h(0).mr(-10).pr(10).overflow_y_scrollbar().mode("always")
    .child(div().pt(8).text_color(t.muted).child(`For ${repo.repo}. Pull and prune settings also apply to Git in your terminal.`))
    .when(Boolean(failed), (el) => el.child(div().pt(12).child(failed)))
    .child(settingField(repo, "strategy", strategy, "Pull strategy", (off) => strategyControl(repo, strategy, off, t), t))
    .child(settingField(repo, "prune", prune, "Fetch", (off) => switchControl(repo, "prune", "Remove remote branches deleted upstream", { on: prune.value === true, off }, t), t))
    .child(settingField(repo, "autofetch", autofetch, "Auto-fetch", (off) => switchControl(repo, "autofetch", "Fetch in the background", {
      on: autofetch.value === true, off, note: "Updates counts while Herdr is visible. Leaves working files unchanged.",
    }, t), t))
    .child(settingField(repo, "minutes", minutes, "Fetch every", (off) => intervalControl(repo, Number(minutes.value), { off: off || !autofetch.value, narrow }, t), t))
    .child(div().pt(14).text_size(SMALL).text_color(t.muted).child(`Pull and prune changes write to ${tilde(repo.commonDir, home())}/config, shared by ${scope} of ${repo.repo}.`));
}
