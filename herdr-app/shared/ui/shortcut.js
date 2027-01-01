// @ts-nocheck: from Herdr 0.1.21's menu mod, under the Apache License 2.0 in LICENSE.
// How the key of a command reads in a menu, such as "⇧⌘T".
import { keys, window } from "herdr";

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"],
    ...(mac ? /** @type {const} */ ([["enter", "↵"], ["tab", "⇥"], ["backspace", "⌫"], ["left", "←"], ["up", "↑"], ["right", "→"], ["down", "↓"]]) : [])]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

/** What a tooltip says: the action, and its key if it has one. */
export function withKey(text, name) {
  const key = shortcut(name);
  return key ? `${text} (${key})` : text;
}

/** The key bound to a command, or "". The keys of the Workbench layout win over the global ones. */
export function shortcut(name) {
  const own = keys().filter(b => b.section === "layout:workbench"), taken = new Set(own.map(b => b.keys));
  const k = [...own, ...keys().filter(b => b.section === "global" && !taken.has(b.keys))].find(b => b.action === name);
  return formatShortcut(k?.keys, window()?.platform === "macos");
}
