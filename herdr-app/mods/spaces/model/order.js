// The order of the rows and of the spaces in Herdr, after a drag.

// Save all sibling lists on a drop. One space can span folders, so following
// the new space order must not change which folder or checkout comes first.
/** @param {Map<string, string[]>} siblings @param {string} from @param {string} to @param {Iterable<string>} [keep] */
export function reorder(siblings, from, to, keep = []) {
  if (from === to || !siblings.has(from) || siblings.get(from) !== siblings.get(to)) return null;
  const ids = [...siblings.keys()];
  const at = ids.indexOf(to);
  ids.splice(at, 0, ids.splice(ids.indexOf(from), 1)[0]);
  for (const id of keep) if (!siblings.has(id)) ids.push(id);
  return ids;
}

// The space.move calls, in order, that turn `order` into `target`: each one
// moves an id to its 1-based place, as the app does it.
/** @param {string[]} order @param {string[]} target */
export function moves(order, target) {
  // A downward drag shifts its neighbours up by one. Move the dragged
  // space once instead of sending a command for each neighbour.
  const first = order.findIndex((id, i) => id !== target[i]);
  if (first < 0) return [];
  let last = order.length - 1;
  while (last > first && order[last] === target[last]) last--;
  if (last > first + 1 && order[first] === target[last] &&
      order.slice(first + 1, last + 1).every((id, i) => id === target[first + i])) {
    return [{ id: order[first], index: last + 1 }];
  }
  const now = [...order], out = [];
  for (let i = first; i < target.length; i++) {
    if (now[i] === target[i]) continue;
    const from = now.indexOf(target[i]);
    if (from < 0) continue;
    out.push({ id: target[i], index: i + 1 });
    now.splice(i, 0, now.splice(from, 1)[0]);
  }
  return out;
}
