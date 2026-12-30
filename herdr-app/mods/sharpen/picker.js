// The model button of the composer and its menu.
import { div, svg } from "gpui-kit";
import { Button, Input, InputState, Popup, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import { lineHeight, textSize } from "../../shared/look.js";
import { effortName, findModel, label, pickerRows } from "./model.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Choice, Group, Model } from "../../shared/sharpen-model.js" */
/** @typedef {{ recent: Choice[], groups: Group[], loading: boolean }} Models */
/** @typedef {{ model(tool: string, model: Model, cx: Context): void, effort(effort: string, cx: Context): void, opened(cx: Context): void, closed(): void }} Actions */

export class ModelPicker {
  /** @type {{ at: number, tool: string | null } | null} */
  popup = null;
  scroll = ScrollHandle.new();
  input = InputState.new({ placeholder: "Search models" });

  /** @param {Actions} actions */
  constructor(actions) {
    this.actions = actions;
    this.input.on("change", (_e, cx) => {
      if (!this.popup) return;
      this.popup.at = 0;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.pick(this.popup?.at, cx));
  }

  release() {
    this.popup = null;
    this.input.release();
    this.scroll.release();
  }

  /** @param {Context} cx */
  open(cx) {
    this.popup = { at: 0, tool: null };
    this.input.set_value("");
    this.scroll.scroll_to_item(0);
    this.input.focus();
    this.actions.opened(cx);
    cx.notify();
  }

  /** @param {Context} cx @param {boolean} [focus] */
  close(cx, focus = true) {
    if (!this.popup) return;
    this.popup = null;
    if (focus) this.actions.closed();
    cx.notify();
  }

  rows() {
    const { recent, groups } = this.models;
    return pickerRows(groups, recent, this.input.value(), this.popup.tool);
  }

  /** The rows that the keyboard can reach. */
  targets() {
    return this.rows().filter((row) => !("head" in row));
  }

  /** @param {number | undefined} at @param {Context} cx */
  pick(at, cx) {
    if (!this.popup) return;
    const row = this.targets()[at];
    if (!row) return;
    if ("group" in row) {
      this.popup.tool = row.open ? null : row.group.tool;
      this.popup.at = this.targets().findIndex((r) => "group" in r && r.group === row.group);
      cx.notify();
    } else if ("model" in row) {
      this.actions.model(row.tool, row.model, cx);
      this.close(cx);
    }
  }

  /** @param {number} by @param {Context} cx */
  move(by, cx) {
    const targets = this.targets();
    if (!targets.length) return;
    this.popup.at = (this.popup.at + targets.length + by) % targets.length;
    this.scroll.scroll_to_item(this.rows().indexOf(this.rows().filter((row) => !("head" in row))[this.popup.at]));
    cx.notify();
  }

  /** @param {Record<string, Color>} t @param {Models} models */
  render(t, models) {
    this.models = models;
    const { popup } = this, [choice] = models.recent, name = label(choice, models.groups);
    const trigger = Button.new("sharpen-model").flex().items_center().gap(6).min_w(0).line_height(lineHeight())
      .cursor_pointer().text_color(popup ? t.foreground : t.muted).tooltip("Choose a model").accessibility_label(`Model: ${name}. Choose a model`)
      .hover((el) => el.text_color(t.foreground)).focus((el) => el.bg(t.selected))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        if (this.popup !== popup) return; // the press outside already closed it
        if (popup) this.close(cx);
        else this.open(cx);
      })
      .child(div().min_w(0).truncate().child(name))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted));
    const anchor = Popup.new("sharpen-models", trigger).min_w(0).anchor("top_right");
    return popup ? anchor.content(this.menu(t, models)) : anchor;
  }

  /** @param {Record<string, Color>} t @param {Models} models @returns {Element} */
  menu(t, { recent: [choice], groups, loading }) {
    const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
    const rows = this.rows(), targets = rows.filter((row) => !("head" in row)), efforts = findModel(choice, groups)?.efforts ?? [];
    const empty = this.input.value().trim() ? "No model has this name" : loading ? "Loading models…" : "No agent CLI gave its models";
    return v_flex().id("sharpen-menu").w(Math.min(412, Math.max(0, width / zoom - 16))).p(6).gap(2).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => this.close(cx, false))
      .on_key_down((e, cx) => {
        if (e.key === "escape") this.close(cx);
        else if (e.key === "down") this.move(1, cx);
        else if (e.key === "up") this.move(-1, cx);
        else return;
        cx.stop_propagation();
      })
      .child(Input.new(this.input).accessibility_label("Search models").h(32).flex_none().px(10).rounded(6).bg(t.background).text_size(textSize()).text_color(t.foreground))
      .child(v_flex().id("sharpen-model-list").role("list_box").accessibility_label("Models")
        .max_h(Math.max(60, Math.min(340, height / zoom - 180))).min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .when(!targets.length, (el) => el.child(div().p(10).text_size(textSize()).text_color(t.muted).child(empty)))
        .children(rows.map((row) => {
          if ("head" in row) return div().flex_none().px(10).pt(10).pb(4).text_size(textSize()).text_color(t.muted).child(row.head);
          const at = targets.indexOf(row), model = "model" in row ? row : null;
          const selected = model?.tool === choice.tool && model?.model.id === choice.model;
          const title = "group" in row ? row.group.name : row.model.name;
          const detail = "group" in row ? String(row.group.models.length) : selected ? "Selected" : row.detail;
          const said = "group" in row ? `${title}, ${detail} models, ${row.open ? "open" : "closed"}` : [title, detail].filter(Boolean).join(", ");
          return h_flex().id(`sharpen-row-${at}`).h(30).flex_none().px(10).gap(10).items_center().rounded(6).cursor_pointer().text_size(textSize()).text_color(t.foreground)
            .role("list_box_option").aria_selected(selected).accessibility_label(said)
            .hover((el) => el.bg(t.hover)).when(at === this.popup.at, (el) => el.bg(t.selected).aria_active_descendant())
            .on_click((_e, cx) => { cx.stop_propagation(); this.pick(at, cx); })
            .child(div().flex_1().min_w(0).truncate().child(title))
            .child(div().flex_none().text_size(textSize()).text_color(selected ? t.accent : t.muted).child(detail));
        })))
      .when(efforts.length > 0, (el) => el.child(h_flex().flex_none().flex_wrap().min_h(36).px(10).pt(4).gap(14).items_center().border_t(1).border_color(t.border)
        .child(div().text_size(textSize()).text_color(t.muted).child("Effort"))
        .children(efforts.map((effort) => {
          const on = effort === choice.effort, title = effortName(effort);
          return Button.new(`sharpen-effort-${effort || "default"}`).cursor_pointer().text_size(textSize()).text_color(on ? t.accent : t.foreground)
            .accessibility_label(`${title} effort${on ? ", selected" : ""}`).hover((s) => s.text_color(t.accent)).focus((s) => s.bg(t.selected))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => this.actions.effort(effort, cx))
            .child(on ? div().font_semibold().child(title) : title);
        }))));
  }
}
