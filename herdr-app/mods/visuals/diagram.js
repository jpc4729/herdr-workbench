// Flow and table diagrams, drawn from the saved boxes and arrows with the colors
// of the theme. `plan` chooses the routes, which are the same at each size, and
// `layoutOf` gives all positions in px. Both are pure, and run once for each
// visual and size.
//
// Boxes are in cells, with a gutter between two columns or rows and around all.
// A route is a list of straight parts that turn by 90°. Each part stays in one
// lane: a gutter, or a row or column where it passes only empty cells. So no
// arrow runs through a box. Of all such routes with at most 3 turns, an arrow
// takes the one with the fewest turns, crossings, shared lanes and steps. Parts
// beside each other in a lane get tracks of their own.
//
// The limits: arrows can cross, and with many arrows the tracks come very close.
// A label with little space is cut or hides a piece of another line. With none it
// is left out, and only the tooltip of the box where the arrow starts has it.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { filesOf } from "./sets.js";

/** @import { Color, Element, Path } from "gpui-kit" */
/** @import { Size } from "./pictures.js" */
/** @import { Arrow, Box, Change, Diagram, Visual } from "./sets.js" */
/** @typedef {{ width: number, height: number }} Room */
/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** New layouts start only before `until`, and `late` says that some wait for the next frame. Herdr stops a slow `render`. @typedef {{ until: number, late: boolean }} Frame */
/** @typedef {[x: number, y: number]} Point */
/** The size of a text and the height of its line. @typedef {[size: number, line: number]} Font */
/**
 * One straight part of a route, on a grid where the cells have odd numbers and the gutters even ones. `flat` ones
 * are horizontal. It lies in `lane` and goes from `from` to `to`, there at `at` of its width: 0.5 is the middle.
 * @typedef {{ flat: boolean, lane: number, from: number, to: number, at: number, tracks: number }} Part
 */
/** A part at `at`, from `low` to `high`. @typedef {{ flat: boolean, at: number, low: number, high: number }} Line */
/** @typedef {{ x: number, y: number, box: Box }} Cell */
/** @typedef {{ cells: Cell[], columns: number, rows: number, routes: Part[][] }} Plan */
/** `lines` is how many fields show. @typedef {Rect & { box: Box, lines: number }} PlacedBox */
/** `side` is where its text starts. @typedef {Rect & { arrow: Arrow, side: "left" | "center" | "right" }} PlacedLabel */
/** `lines` are the arrows, in their order. @typedef {Room & { boxes: PlacedBox[], lines: Point[][], labels: PlacedLabel[] }} Layout */
/** From the least to the most px. @typedef {{ least: number, usual: number, most: number }} Span */

const STATES = { new: "New", changed: "Changed", unchanged: "Not changed" };

/**
 * `box` is the least, usual and most width, `pad` the least and usual space above and below the text of a box, and
 * `gap` the least and most space between boxes. A gap with a label has at least `labelGap`. `grow`: it can be higher than its room, and scrolls.
 * @type {Record<Size, { grow: boolean, edge: number, box: [number, number, number], inset: number, pad: [number, number], columnGap: [number, number], rowGap: [number, number], labelGap: number, track: number, name: Font, file: Font | null, state: Font, field: Font, label: Font | null, stroke: number, head: number, radius: number }>}
 */
const LOOKS = {
  panel: { grow: false, edge: 6, box: [79, 100, 160], inset: 5, pad: [1, 7], columnGap: [16, 24], rowGap: [18, 64], labelGap: 42, track: 6, name: [12, 16], file: null, state: [11, 14], field: [11, 14], label: [11, 14], stroke: 1.3, head: 5, radius: 7 },
  large: { grow: true, edge: 4, box: [120, 240, 400], inset: 16, pad: [9, 18], columnGap: [36, 64], rowGap: [40, 140], labelGap: 64, track: 14, name: [17, 24], file: [13, 20], state: [13, 20], field: [13, 20], label: [14, 20], stroke: 2, head: 8, radius: 10 },
  thumb: { grow: false, edge: 7, box: [14, 28, 28], inset: 0, pad: [0, 2], columnGap: [6, 11], rowGap: [5, 18], labelGap: 0, track: 2, name: [0, 5], file: null, state: [0, 4], field: [0, 3], label: null, stroke: 1, head: 0, radius: 2.5 },
};

// ---- The routes ------------------------------------------------------------

/** @param {Pick<Part, "from" | "to">} part @returns {[number, number]} */
const ends = ({ from, to }) => from < to ? [from, to] : [to, from];
/** @param {Part} a @param {Part} b */
const beside = (a, b) => a.flat === b.flat && a.lane === b.lane && ends(a)[0] <= ends(b)[1] && ends(b)[0] <= ends(a)[1];
/** Where a part lies between its neighbors. @param {Part} part */
const place = ({ lane, at }) => lane + (at - 0.5) * 0.9;

/** The parts through these lanes, which are of rows and columns in turn. @param {boolean} flat of the first part @param {number[]} lanes @param {Cell} a @param {Cell} b @returns {Part[]} */
function partsOf(flat, lanes, a, b) {
  const start = flat ? a.x : a.y, end = flat === (lanes.length % 2 === 1) ? b.x : b.y;
  return lanes.map((lane, i) => {
    const from = lanes[i - 1] ?? start, to = lanes[i + 1] ?? end, step = Math.sign(to - from) / 2;
    // At a box it starts or ends at the side, so parts at two sides are not beside each other.
    return { flat: flat === (i % 2 === 0), lane, from: i ? from : from + step, to: i < lanes.length - 1 ? to : to - step, at: 0.5, tracks: 1 };
  });
}

/** Each route from a to b with at most 3 turns. @param {Cell} a @param {Cell} b @param {number} columns @param {number} rows */
function* routes(a, b, columns, rows) {
  for (const flat of [true, false]) {
    // `along` is the direction of the first part.
    const count = flat ? columns : rows, [along, across] = /** @type {["x", "y"] | ["y", "x"]} */ (flat ? ["x", "y"] : ["y", "x"]);
    if (a[across] === b[across]) yield partsOf(flat, [a[across]], a, b);
    else {
      yield partsOf(flat, [a[across], b[along]], a, b);
      for (let gutter = 0; gutter <= 2 * count; gutter += 2) yield partsOf(flat, [a[across], gutter, b[across]], a, b);
    }
    // These pass no cell, so there is always a route.
    for (const first of [a[along] - 1, a[along] + 1]) for (const second of [b[across] - 1, b[across] + 1]) yield partsOf(flat, [a[across], first, second, b[along]], a, b);
  }
}

/** The parts of a route as lines, up to the tracks of their neighbors. @param {Part[]} route @returns {Line[]} */
const linesOf = (route) => route.map((part, i) => {
  const from = i ? place(route[i - 1]) : part.from, to = i < route.length - 1 ? place(route[i + 1]) : part.to;
  return { flat: part.flat, at: place(part), low: Math.min(from, to), high: Math.max(from, to) };
});
/** @param {Line[]} some @param {Line[]} others */
function crossings(some, others) {
  let count = 0;
  for (const a of some) for (const b of others) if (a.flat !== b.flat && b.at > a.low && b.at < a.high && a.at > b.low && a.at < b.high) count++;
  return count;
}

/** Give each part a track, so that none lies on another one and few cross. @param {Part[][]} all */
function setTracks(all) {
  /** The way on at both ends, so that a part is on the side where its route goes, and a short one outside. @type {Map<Part, number>} */
  const lean = new Map();
  for (const route of all) route.forEach((part, i) => {
    const way = Math.sign((route[i - 1]?.from ?? part.lane) - part.lane) + Math.sign((route[i + 1]?.to ?? part.lane) - part.lane);
    lean.set(part, way * (100 - Math.abs(part.to - part.from)));
  });
  /** Parts that are beside each other, also through others. @type {Part[][]} */
  const groups = [];
  let reach = 0;
  for (const part of all.flat().sort((a, b) => Number(a.flat) - Number(b.flat) || a.lane - b.lane || ends(a)[0] - ends(b)[0])) {
    const group = groups.at(-1), [low, high] = ends(part), last = group?.[0];
    const joins = last && last.flat === part.flat && last.lane === part.lane && low <= reach;
    if (joins) group.push(part);
    else groups.push([part]);
    reach = joins ? Math.max(reach, high) : high;
  }
  /** @param {Part[]} group in the order of its tracks */
  const lay = (group) => {
    /** @type {number[]} */
    const tracks = [];
    group.forEach((part, i) => tracks.push(group.reduce((most, other, k) => k < i && beside(part, other) ? Math.max(most, tracks[k]) : most, 0) + 1));
    const count = Math.max(...tracks);
    group.forEach((part, i) => Object.assign(part, { at: tracks[i] / (count + 1), tracks: count }));
  };
  for (const group of groups) lay(group.sort((a, b) => lean.get(a) - lean.get(b)));
  const count = () => {
    const lines = all.flatMap(linesOf);
    return crossings(lines.filter(({ flat }) => flat), lines.filter(({ flat }) => !flat));
  };
  let now = count();
  for (const group of groups) for (let i = 1; i < group.length && now; i++) {
    const swap = () => { [group[i - 1], group[i]] = [group[i], group[i - 1]]; lay(group); };
    swap();
    const then = count();
    if (then < now) now = then;
    else swap();
  }
}

/** The cells and routes of a diagram. Empty columns and rows are left out. @param {Pick<Diagram, "boxes" | "arrows">} diagram @returns {Plan} */
export function plan({ boxes, arrows }) {
  /** @param {(box: Box) => number} of */
  const used = (of) => [...new Set(boxes.map(of))].sort((a, b) => a - b);
  const columns = used(({ column }) => column), rows = used(({ row }) => row);
  const cells = boxes.map((box) => ({ box, x: 2 * columns.indexOf(box.column) + 1, y: 2 * rows.indexOf(box.row) + 1 }));
  const byName = new Map(cells.map((cell) => [cell.box.name, cell])), taken = new Set(cells.map(({ x, y }) => `${x}/${y}`));
  /** Whether a part passes no box. Its own ones are half a step away. @param {Part} part */
  const free = (part) => {
    if (part.lane % 2 === 0) return true;
    const [low, high] = ends(part);
    for (let i = Math.ceil(low); i <= high; i++) if (taken.has(part.flat ? `${i}/${part.lane}` : `${part.lane}/${i}`)) return false;
    return true;
  };
  /** @type {Part[]} */
  const parts = [];
  /** @type {Line[]} */
  const lines = [];
  /** How good a route is with those chosen so far, or `best` if it cannot be better. @param {Part[]} route @param {number} best */
  const cost = (route, best) => {
    const steps = route.reduce((sum, part) => sum + Math.abs(part.to - part.from), 0);
    const outside = route.filter(({ flat, lane }) => lane === 0 || lane === 2 * (flat ? rows : columns).length).length, alone = steps + 3 * route.length + outside;
    if (alone >= best || !route.every(free)) return best;
    return alone + 3 * crossings(linesOf(route), lines) + parts.filter((other) => route.some((part) => beside(part, other))).length;
  };
  const jobs = arrows.map(({ from, to }, i) => ({ i, a: byName.get(from), b: byName.get(to) }));
  /** @param {{ a: Cell, b: Cell }} job */
  const far = ({ a, b }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  /** @type {Part[][]} */
  const result = [];
  // The short ones first, because they have the fewest good ways.
  for (const { i, a, b } of jobs.sort((one, two) => far(one) - far(two))) {
    let best = Infinity;
    for (const route of routes(a, b, columns.length, rows.length)) {
      const now = cost(route, best);
      if (now < best) { best = now; result[i] = route; }
    }
    parts.push(...result[i]);
    lines.push(...linesOf(result[i]));
  }
  setTracks(result);
  return { cells, columns: columns.length, rows: rows.length, routes: result };
}

// ---- The positions ---------------------------------------------------------

/** The width of a character in em, a little more than usual. @param {string} char */
const emOf = (char) => char > "~" ? char < "\u1100" ? 0.66 : 1.1 : /[ !'(),.:;I[\]fijlrt|]/.test(char) ? 0.36 : /[MW@mw%]/.test(char) ? 0.92 : /[A-Z0-9]/.test(char) ? 0.68 : 0.58;
/** @type {Map<string, number>} */
const ems = new Map();
/** A mod cannot measure text, so this is a guess. @param {string} text @param {number} size */
function widthOf(text, size) {
  if (!size) return 0;
  let width = 0;
  for (const char of text) {
    let em = ems.get(char);
    if (em === undefined) ems.set(char, em = emOf(char));
    width += em;
  }
  return Math.ceil(width * size) + 2;
}

/**
 * The start and size of boxes and gaps in turn, first and last a gap. Each one gets its least size, then the boxes
 * their usual one, the gaps their most and the boxes their most. The rest is space around all.
 * @param {number} room @param {Span[]} boxes @param {Span[]} gaps @param {boolean} grow
 */
function spread(room, boxes, gaps, grow) {
  /** @param {number[]} sizes */
  const sum = (sizes) => sizes.reduce((all, size) => all + size, 0);
  let box = boxes.map(({ least }) => least), gap = gaps.map(({ least }) => least);
  const length = grow ? Math.max(room, sum(box) + sum(gap)) : room;
  if (sum(box) + sum(gap) > length) { // the gaps give way first, but some of each one stays
    const kept = Math.max(0.3, (length - sum(box)) / sum(gap));
    gap = gap.map((size) => size * kept);
    const share = Math.min(1, (length - sum(gap)) / sum(box));
    box = box.map((size) => size * share);
  }
  /** @param {number[]} sizes @param {number[]} to */
  const enlarge = (sizes, to) => {
    const wanted = sum(to) - sum(sizes), share = wanted > 0 ? Math.min(1, Math.max(0, length - sum(box) - sum(gap)) / wanted) : 0;
    return sizes.map((size, i) => size + (to[i] - size) * share);
  };
  box = enlarge(box, boxes.map(({ usual }) => usual));
  gap = enlarge(gap, gaps.map(({ most }) => most));
  box = enlarge(box, boxes.map(({ most }) => most));
  let at = (length - sum(box) - sum(gap)) / 2;
  const lanes = gap.flatMap((size, i) => i < box.length ? [size, box[i]] : [size]).map((size) => { const start = at; at += size; return { start, size }; });
  return { length, lanes };
}

/** @param {Pick<Diagram, "boxes" | "arrows">} diagram @param {Size} size @param {Room} room @param {Plan} [planned] @returns {Layout} */
export function layoutOf(diagram, size, room, planned = plan(diagram)) {
  const look = LOOKS[size], { cells, columns, rows, routes: all } = planned, { arrows } = diagram;
  const labelWidth = (/** @type {Arrow} */ { label }) => label && look.label ? widthOf(label, look.label[0]) : 0;

  /** The gutters across `flat` parts or the others. @param {boolean} flat @param {number} count @param {[number, number]} gap */
  const gutters = (flat, count, [least, most]) => Array.from({ length: count + 1 }, (_, i) => {
    const parts = all.flatMap((route, k) => route.filter((part) => part.flat !== flat && part.lane === 2 * i).map(({ tracks }) => ({ tracks, label: labelWidth(arrows[k]) })));
    const tracks = Math.max(0, ...parts.map((part) => part.tracks)), named = !flat && parts.some(({ label }) => label > 0);
    const lines = Math.max(tracks && (tracks + 1) * look.track, named ? look.label[1] + 2 : 0);
    if (i === 0 || i === count) return { least: lines, usual: lines, most: lines };
    // The labels of straight arrows from box to box lie in this gutter.
    const labels = all.flatMap((route, k) => route.length === 1 && route[0].flat === flat && ends(route[0])[0] < 2 * i && ends(route[0])[1] > 2 * i ? [labelWidth(arrows[k])] : []);
    const label = Math.max(0, ...labels), wide = !label ? 0 : flat ? label + 4 * look.head : look.label[1] + 2 * look.head;
    const small = Math.max(least, lines, Math.min(wide, look.labelGap));
    return { least: small, usual: small, most: Math.max(small, most, Math.min(wide, 3 * look.labelGap)) };
  });

  const texts = cells.flatMap(({ box }) => [widthOf(box.name, look.name[0]), ...box.fields.map(({ name, state }) => widthOf(name, look.field[0]) + (state === "unchanged" ? 0 : widthOf(STATES[state], look.field[0]) + 8))]);
  const [narrow, usual, wide] = look.box, most = Math.min(wide, Math.max(usual, ...texts.map((text) => text + 2 * look.inset + 2)));
  const across = spread(room.width - 2 * look.edge, Array(columns).fill({ least: narrow, usual, most }), gutters(true, columns, look.columnGap), false);

  const head = look.name[1] + (look.file?.[1] ?? 0) + look.state[1];
  /** @param {Box} box @param {number} lines */
  const heightOf = ({ fields }, lines) => head + (fields.length && lines ? Math.min(fields.length, lines) * look.field[1] + 2 * look.pad[0] : 0);
  const between = gutters(false, rows, look.rowGap), height = room.height - 2 * look.edge;
  /** @param {number} lines the most fields of a box */
  const heights = (lines) => Array.from({ length: rows }, (_, i) => Math.max(...cells.filter(({ y }) => y === 2 * i + 1).map(({ box }) => heightOf(box, lines))));
  let lines = Math.max(...cells.map(({ box }) => box.fields.length));
  const least = (/** @type {number[]} */ sizes) => sizes.reduce((sum, size) => sum + size + 2 * look.pad[0], 0) + between.reduce((sum, gap) => sum + gap.least, 0);
  if (!look.grow) while (lines && least(heights(lines)) > height) lines--;
  const texted = heights(lines);
  const down = spread(height, texted.map((size) => ({ least: size + 2 * look.pad[0], usual: size + 2 * look.pad[1], most: size + 2 * look.pad[1] })), between, look.grow);

  const boxes = cells.map(({ x, y, box }) => {
    const column = across.lanes[x], row = down.lanes[y], own = row.size - texted[(y - 1) / 2] + heightOf(box, lines);
    return { box, lines: Math.min(lines, box.fields.length), x: look.edge + column.start, y: look.edge + row.start + (row.size - own) / 2, width: column.size, height: own };
  });
  /** The part of a row that each of its boxes has. @type {Map<number, number>} */
  const low = new Map();
  cells.forEach(({ y }, i) => low.set(y, Math.min(low.get(y) ?? Infinity, boxes[i].height)));
  /** @param {Part} part */
  const line = ({ flat, lane, at }) => {
    const { start, size } = (flat ? down : across).lanes[lane], used = flat ? low.get(lane) ?? size : size;
    return look.edge + start + size / 2 + (at - 0.5) * used;
  };
  /** The point where an arrow leaves or meets a box. @param {string} name @param {Part} part @param {number} way 1 for the right or lower side @returns {Point} */
  const port = (name, part, way) => {
    const { x, y, width, height } = boxes[cells.findIndex(({ box }) => box.name === name)];
    return part.flat ? [way > 0 ? x + width : x, line(part)] : [line(part), way > 0 ? y + height : y];
  };
  const drawn = all.map((route, i) => {
    const first = route[0], last = route.at(-1);
    /** @type {Point[]} */
    const turns = route.slice(1).map((part, k) => part.flat ? [line(route[k]), line(part)] : [line(part), line(route[k])]);
    return [port(arrows[i].from, first, first.to - first.from), ...turns, port(arrows[i].to, last, last.from - last.to)];
  });
  const whole = { width: across.length + 2 * look.edge, height: down.length + 2 * look.edge };
  return { ...whole, boxes, lines: drawn, labels: look.label ? labelsOf(arrows, drawn, boxes, whole, down.lanes.filter((_, i) => i % 2 === 0).map(({ start, size }) => look.edge + start + size / 2), look) : [] };
}

/** Where on a line a label can be, the best first. */
const SHARES = [0.5, 0.25, 0.75, 0.37, 0.63, 0.12, 0.88];

/** @param {Rect} a @param {Rect} b */
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** A place for each label beside its line, or on it. @param {Arrow[]} arrows @param {Point[][]} lines @param {Rect[]} boxes @param {Room} whole @param {number[]} gutters the middle of each one between rows @param {typeof LOOKS["large"]} look @returns {PlacedLabel[]} */
function labelsOf(arrows, lines, boxes, whole, gutters, look) {
  const [size, height] = look.label, gap = look.head, least = widthOf("…", size), shortest = widthOf("abc…", size);
  /** @type {(Rect & { of: number })[]} */
  const parts = lines.flatMap((points, of) => points.slice(1).map((end, i) => {
    const start = points[i];
    return { of, x: Math.min(start[0], end[0]) - 1, y: Math.min(start[1], end[1]) - 1, width: Math.abs(start[0] - end[0]) + 2, height: Math.abs(start[1] - end[1]) + 2 };
  }));
  /** @type {PlacedLabel[]} */
  const labels = [];
  /** The free space around a point, on a line of text with its middle at `y`. @param {number} x @param {number} y @param {Rect[]} things @returns {[number, number]} */
  const free = (x, y, things) => {
    let left = 0, right = whole.width;
    if (y - height / 2 < 0 || y + height / 2 > whole.height) return [x, x];
    for (const thing of things) {
      if (thing.y >= y + height / 2 || thing.y + thing.height <= y - height / 2) continue;
      if (thing.x + thing.width <= x) left = Math.max(left, thing.x + thing.width + 2);
      else if (thing.x >= x) right = Math.min(right, thing.x - 2);
      else return [x, x];
    }
    return [left, right];
  };
  /** @param {number} of @param {boolean} over whether it can lie on lines of other arrows */
  function* places(of, over) {
    const own = parts.filter((part) => part.of === of).sort((a, b) => b.width + b.height - a.width - a.height);
    for (const part of own) {
      const solid = [...boxes, ...labels, ...over ? [] : parts.filter((other) => other !== part)], flat = part.width > part.height;
      const long = flat ? part.width : part.height, spots = SHARES.map((share) => share * long);
      // Between rows, a label beside a vertical part has the most space.
      if (!flat) spots.unshift(...gutters.map((y) => y - part.y).filter((at) => at > 0 && at < long));
      for (const spot of spots) {
        const x = part.x + (flat ? spot : part.width / 2), y = part.y + (flat ? part.height / 2 : spot);
        if (flat) for (const [line, on] of /** @type {[number, boolean][]} */ ([[y - height / 2 - 2, false], [y + height / 2 + 2, false], [y, true]])) {
          const [left, right] = free(x, line, solid), half = Math.min(x - Math.max(left, part.x + (on ? 2 * gap : 0)), Math.min(right, part.x + part.width - (on ? 2 * gap : 0)) - x);
          yield { x: x - half, y: line, width: 2 * half, side: /** @type {const} */ ("center") };
        } else {
          if (height > part.height) continue;
          const right = free(x + 2, y, solid)[1] - x - gap, left = x - gap - free(x - 2, y, solid)[0];
          const sides = [{ x: x + gap, y, width: right, side: /** @type {const} */ ("left") }, { x: x - gap - left, y, width: left, side: /** @type {const} */ ("right") }];
          yield* left > right ? sides.reverse() : sides;
          const half = Math.min(left, right) + gap, line = Math.min(spot, long - spot) - height / 2; // what still shows of it at that end
          if (line >= 2 * gap) yield { x: x - half, y, width: 2 * half, side: /** @type {const} */ ("center") };
        }
      }
    }
  }
  const length = (/** @type {number} */ of) => parts.reduce((sum, part) => sum + (part.of === of ? part.width + part.height : 0), 0);
  // The short arrows first, because they have the fewest places.
  for (const of of arrows.flatMap(({ label }, i) => label ? [i] : []).sort((a, b) => length(a) - length(b))) {
    const arrow = arrows[of], want = widthOf(arrow.label, size);
    /** @type {PlacedLabel | undefined} */
    let best, most = 0;
    for (const over of [false, true]) {
      if (most >= Math.min(want, shortest)) break;
      for (const { side, x, y, width: space } of places(of, over)) {
        if (space < least) continue;
        const width = Math.min(want, space), rest = space - width, spot = { arrow, side, x: x + { left: 0, center: rest / 2, right: rest }[side], y: y - height / 2, width, height };
        const worth = width - (over ? shortest * parts.filter((part) => part.of !== of && overlap(part, spot)).length : 0);
        if (!best || worth > most) { best = spot; most = worth; }
        if (worth === want) break;
      }
    }
    if (best) labels.push(best);
  }
  return labels;
}

// ---- The drawing -----------------------------------------------------------

/** @param {{ name: string, state: Change }} part */
const inWords = ({ name, state }) => `${name}, ${STATES[state].toLowerCase()}`;
/** The whole diagram as one text for a screen reader. @param {Pick<Diagram, "boxes" | "arrows">} diagram */
export const describe = ({ boxes, arrows }) => [
  `Boxes: ${boxes.map((box) => inWords(box) + (box.fields.length ? `, with the fields ${box.fields.map(inWords).join(", ")}` : "")).join("; ")}.`,
  ...arrows.length ? [`Arrows: ${arrows.map(({ from, to, label }) => `${from} to ${to}${label ? `, ${label}` : ""}`).join("; ")}.`] : [],
].join(" ");

/** @param {Point[][]} lines @param {typeof LOOKS["large"]} look */
function pathOf(lines, { stroke, head }) {
  let path = PathBuilder.stroke(stroke);
  for (const points of lines) {
    points.forEach(([x, y], i) => { path = i ? path.line_to(x, y) : path.move_to(x, y); });
    if (!head) continue;
    const [[fromX, fromY], [x, y]] = points.slice(-2), right = Math.sign(x - fromX) * head, low = Math.sign(y - fromY) * head;
    path = path.move_to(x - right - low * 0.7, y - low - right * 0.7).line_to(x, y).line_to(x - right + low * 0.7, y - low + right * 0.7);
  }
  return path.build();
}

/** What does not change until the size does, by the boxes of a visual, which never change. @type {WeakMap<Box[], { plan: Plan, sizes: Partial<Record<Size, { layout: Layout, room: Room, path: Path | null }>> }>} */
const known = new WeakMap();
/** @param {Diagram} visual @param {Size} size @param {Room} room @param {Frame} frame */
function prepared(visual, size, room, frame) {
  let entry = known.get(visual.boxes);
  const old = entry?.sizes[size];
  if (old && old.room.width === room.width && old.room.height === room.height) return old;
  if (Date.now() >= frame.until) {
    frame.late = true;
    return null;
  }
  if (!entry) known.set(visual.boxes, entry = { plan: plan(visual), sizes: {} });
  const layout = layoutOf(visual, size, room, entry.plan);
  return entry.sizes[size] = { layout, room, path: layout.lines.length ? pathOf(layout.lines, LOOKS[size]) : null };
}

/** A box in full, also what is cut in it or at its arrows. @param {Box} box @param {string} file @param {Arrow[]} arrows */
const tipOf = ({ name, state, fields }, file, arrows) => [
  name, file, STATES[state], ...fields.map(inWords), ...arrows.filter(({ from }) => from === name).map(({ to, label }) => `To ${to}${label ? `: ${label}` : ""}`),
].join("\n");

/** @param {PlacedBox} placed @param {number} i @param {Size} size @param {Arrow[]} arrows @param {(path: string) => string} relative @param {Record<string, Color>} t */
function boxOf({ box, lines, x, y, width, height }, i, size, arrows, relative, t) {
  const look = LOOKS[size], { state, fields } = box, ink = state === "unchanged" ? t.muted : t.accent;
  const el = v_flex().absolute().left(x).top(y).w(width).h(height).overflow_hidden().rounded(look.radius)
    .border_1().border_color(state === "unchanged" ? t.input : t.accent).bg(state === "new" ? `${t.accent}2b` : t.raised);
  if (size === "thumb") return el;
  const file = box.file ? relative(box.file) : "Outside this repo";
  /** @param {string} text @param {Font} font */
  const line = (text, [size, height]) => div().w_full().flex_none().truncate().text_size(size).line_height(`${height}px`).child(text);
  const cut = lines < fields.length ? `, ${lines ? `${lines} of ` : ""}${fields.length} ${fields.length === 1 ? "field" : "fields"}` : "";
  return el.id(`diagram-box-${i}`).tooltip(tipOf(box, file, arrows)).px(look.inset).justify_center().when(size === "panel" && !fields.length, (el) => el.text_center())
    .child(line(box.name, look.name).text_color(t.foreground).font_medium())
    .when(Boolean(look.file), (el) => el.child(line(file, look.file).when(Boolean(box.file), (el) => el.text_ellipsis_start()).text_color(t.muted)))
    .child(line(STATES[state] + cut, look.state).text_color(ink))
    .when(lines > 0, (el) => el.child(v_flex().flex_none().mt(look.pad[0]).pt(look.pad[0] - 1).border_t_1().border_color(t.input).children(fields.slice(0, lines).map((field) => h_flex().gap(8)
      .child(line(field.name, look.field).flex_1().min_w(0).text_color(t.foreground))
      .when(field.state !== "unchanged", (el) => el.child(line(STATES[field.state], look.field).w_auto().text_color(t.accent)))))));
}

/** Where each screen of a diagram that scrolls starts, once it is laid out. @param {Diagram} visual @param {Room} room */
export function pagesOf(visual, room) {
  const height = known.get(visual.boxes)?.sizes.large?.layout.height ?? 0;
  return Array.from({ length: Math.ceil(height / room.height) }, (_, i) => Math.min(i * room.height, height - room.height));
}

/** A diagram for this room, which only the large size can exceed, and only in height. It is empty if this frame has no more time for it. @param {Visual & Diagram} visual @param {Size} size @param {Room} room @param {Frame} frame @param {Record<string, Color>} t @returns {Element} */
export function diagram(visual, size, room, frame, t) {
  const ready = prepared(visual, size, room, frame);
  if (!ready) return div();
  const { layout, path } = ready, { label } = LOOKS[size], files = filesOf(visual, null);
  /** @param {string} path */
  const relative = (path) => files[visual.files.indexOf(path)]?.path ?? path;
  return div().relative().flex_none().w(layout.width).h(layout.height)
    .when(Boolean(path), (el) => el.child(globalThis.window.paint_path(path, t.muted).absolute().inset_0().size_full()))
    .children(layout.boxes.map((box, i) => boxOf(box, i, size, visual.arrows, relative, t)))
    .children(layout.labels.map(({ arrow, side, x, y, width, height }, i) => h_flex().absolute().left(x).top(y).w(width).h(height)
      .when(side === "center", (el) => el.justify_center()).when(side === "right", (el) => el.justify_end())
      .child(div().id(`diagram-label-${i}`).min_w(0).truncate().bg(t.canvas).text_size(label[0]).line_height(`${label[1]}px`).text_color(t.foreground)
        .tooltip(`${arrow.label}\n${arrow.from} to ${arrow.to}`).child(arrow.label))));
}
