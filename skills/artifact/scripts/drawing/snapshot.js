// What artifact.py needs from macOS, with no other program: osascript -l JavaScript snapshot.js ...
//   page FILE.html FOLDER NAME WIDTH TILE LOOK   draw a page with WebKit as FOLDER/NAME-1.png and so on, from the top.
//                                                Prints {width, height, tiles: [{image, height}], spots: [{kind, x, y, width, height, to, label}]} in points.
//                                                With `solid` in LOOK also {problems}, what a reader could not read
//   poster VIDEO OUT.png                         the first frame of a video
//   clip VIDEO OUT.gif SECONDS                   a video of at most SECONDS as an animated picture with no sound. Prints {frames}
// The page can run no script and gets nothing from the network. It can read only its own folder.
ObjC.import("AppKit");
ObjC.import("WebKit");
ObjC.import("AVFoundation");
ObjC.import("ImageIO");
ObjC.import("CoreMedia");

const SECONDS = 15;
// The window keeps each frame of a clip in memory with 4 bytes for a pixel, so all of a clip have a limit: 120 MB.
const CLIP = { pixels: 30e6, frames: 150, fps: 10, width: 1200 };

/** Let macOS work until `done` gives something else than null. */
function wait(done, what) {
  const end = Date.now() + SECONDS * 1000;
  for (let value = done(); ; value = done()) {
    if (value !== null) return value;
    if (Date.now() > end) throw Error(`too slow: ${what}`);
    $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.dateWithTimeIntervalSinceNow(0.01));
  }
}

function ask(view, script) {
  let reply = null;
  view.evaluateJavaScriptCompletionHandler(`JSON.stringify((() => { ${script} })() ?? 0)`, (value) => { reply = ObjC.unwrap(value) || ""; });
  const text = wait(() => reply, "script");
  if (!text) throw Error("the page gave no answer");
  return JSON.parse(text);
}

// This runs in the page, from outside of it.
const PREPARE = ({ look, line, solid }) => `
  const root = document.documentElement, main = document.querySelector("main");
  root.className = ${solid} ? "pane solid" : "pane";
  for (const [name, value] of Object.entries(${JSON.stringify(look)})) root.style.setProperty(name, value);
  const probe = main.appendChild(document.createElement("div"));
  probe.style.cssText = "line-height:normal;position:absolute";
  probe.textContent = "X";
  root.style.setProperty("--row", Math.ceil(probe.getBoundingClientRect().height * ${line} - 0.01) + "px");
  probe.remove();
  // A column is as wide as its longest word. If the table does not fit, only long words such as a path break, and all words at last.
  for (const table of document.querySelectorAll("table")) {
    const wide = () => table.getBoundingClientRect().right > main.getBoundingClientRect().right + 1;
    if (wide()) for (const cell of table.querySelectorAll("th, td")) if (/\\S{13}/.test(cell.textContent)) cell.style.overflowWrap = "anywhere";
    if (wide()) table.style.overflowWrap = "anywhere";
  }
  // A drawing with characters gets smaller until it fits. If it is much too wide, its lines break, as those of code do.
  for (const pre of document.querySelectorAll("pre")) {
    const fit = pre.clientWidth / pre.scrollWidth;
    if (fit >= 1) continue;
    if (fit < 0.65 || !/[\u2500-\u259f]/.test(pre.textContent)) { pre.style.whiteSpace = "pre-wrap"; pre.style.overflowWrap = "anywhere"; continue; }
    pre.style.fontSize = Math.floor(parseFloat(getComputedStyle(pre).fontSize) * fit * 20) / 20 + "px";
    pre.style.lineHeight = fit * parseFloat(getComputedStyle(pre).lineHeight) + "px";
  }`;
const HEIGHT = `return Math.ceil(document.querySelector("main").getBoundingClientRect().height);`;
const SPOTS = `return [...document.querySelectorAll("a, img")].flatMap((el) => {
  const kind = el.dataset.video ? "video" : el.tagName === "IMG" ? "image" : "link";
  return [...el.getClientRects()].map(({ x, y, width, height }) => ({ kind, x, y, width, height,
    to: el.dataset.video ?? (kind === "image" ? el.getAttribute("src") : el.getAttribute("href")), label: el.alt ?? el.textContent.trim() }));
});`;

// What a reader could not read, for the agent that wrote the page.
const PROBLEMS = `
  const found = [], words = (el) => "“" + el.textContent.trim().slice(0, 40) + "”";
  const out = (a, b, by) => a.left < b.left - by || a.right > b.right + by || a.top < b.top - by || a.bottom > b.bottom + by;
  for (const svg of document.querySelectorAll("main svg")) {
    const texts = [...svg.querySelectorAll("text")].map((el) => ({ el, at: el.getBoundingClientRect() })).filter(({ at }) => at.width);
    const boxes = [...svg.querySelectorAll("rect.box")].map((el) => el.getBoundingClientRect()).sort((a, b) => a.width * a.height - b.width * b.height);
    const scale = svg.getScreenCTM().a, edge = svg.getBoundingClientRect();
    if (texts.length && scale < 0.8) found.push("A diagram is " + Math.round(scale * 100) + "% of its size, so its text is small: make its viewBox narrower.");
    texts.forEach(({ el, at }, i) => {
      const x = (at.left + at.right) / 2, y = (at.top + at.bottom) / 2, box = boxes.find((one) => x > one.left && x < one.right && y > one.top && y < one.bottom);
      if (out(at, edge, 1)) found.push(words(el) + " is cut at the edge of its diagram.");
      else if (box && out(at, box, 0)) found.push(words(el) + " does not fit in its box.");
      const other = texts.slice(i + 1).find(({ at: b }) => Math.min(at.right, b.right) - Math.max(at.left, b.left) > 2 && Math.min(at.bottom, b.bottom) - Math.max(at.top, b.top) > 4);
      if (other) found.push(words(el) + " is on top of " + words(other.el) + ".");
    });
  }
  for (const img of document.querySelectorAll("main img")) if (!img.naturalWidth) found.push("The picture “" + img.alt.slice(0, 40) + "” cannot be read: its file is damaged.");
  for (const pre of document.querySelectorAll("pre")) if (pre.style.whiteSpace && /[\u2500-\u259f]/.test(pre.textContent)) found.push("A drawing in a <pre> is too wide for the pane, so its lines break: " + words(pre) + ".");
  for (const table of document.querySelectorAll("table")) if (table.style.overflowWrap) found.push("A table is too wide for the pane, so its words break: " + words(table) + ". Use fewer columns or shorter words.");
  const right = document.querySelector("main").getBoundingClientRect().right;
  for (const el of document.querySelectorAll("main table, main p, main li")) if (el.getBoundingClientRect().right > right + 1) found.push(words(el) + " is wider than the pane.");
  return found.slice(0, 20);`;

function page(file, folder, name, width, tile, given) {
  const look = JSON.parse(given), { scale } = look, url = $.NSURL.fileURLWithPath(file);
  const options = $.WKWebViewConfiguration.alloc.init;
  options.websiteDataStore = $.WKWebsiteDataStore.nonPersistentDataStore;
  options.defaultWebpagePreferences.allowsContentJavaScript = false;
  const view = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, width, 100), options);
  view.setValueForKey(false, "drawsBackground"); // the pane is the background
  view.loadFileURLAllowingReadAccessToURL(url, $.NSURL.fileURLWithPathIsDirectory(folder, true));
  wait(() => view.loading ? null : true, "load");
  ask(view, PREPARE(look));
  // At 1x on Retina, WebKit truncates the last half-point of an odd-height snapshot.
  const content = ask(view, HEIGHT);
  const height = scale === 1 ? 2 * Math.ceil(content / 2) : content;
  if (!height) throw Error("the page is empty");
  view.setFrame($.NSMakeRect(0, 0, width, height));
  // A Retina display makes more pixels for each point than another one, so the first picture tells how many.
  let perPoint = 1;
  const tiles = [];
  for (let top = 0; top < height; top += tile) {
    const part = Math.min(tile, height - top), image = `${name}-${tiles.length + 1}.png`, want = Math.round(width * scale);
    let got = shoot(view, `${folder}/${image}`, top, width, part, want / perPoint);
    if (got !== want) {
      perPoint *= got / want;
      got = shoot(view, `${folder}/${image}`, top, width, part, want / perPoint);
    }
    tiles.push({ image, height: part });
  }
  return { width, height, tiles, spots: ask(view, SPOTS), ...look.solid && { problems: ask(view, PROBLEMS) } };
}

function shoot(view, target, top, width, height, points) {
  const shot = $.WKSnapshotConfiguration.alloc.init;
  shot.rect = $.NSMakeRect(0, top, width, height);
  shot.afterScreenUpdates = true;
  shot.snapshotWidth = points;
  let size = null;
  view.takeSnapshotWithConfigurationCompletionHandler(shot, (image) => {
    if (image.isNil()) { size = 0; return; }
    const pixels = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
    size = save(pixels, target) ? Number(pixels.pixelsWide) : 0;
  });
  wait(() => size, "picture");
  if (!size) throw Error("no picture");
  return size;
}

const save = (pixels, target) => pixels.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(target, true);

/** What takes the frames of a video, each at most `width` by `height`. */
function frames(file, width, height) {
  // The bridge does not know these two classes by their short names.
  // A video can name other files as its data. 65535 forbids all of them.
  const asset = $.NSClassFromString("AVURLAsset").URLAssetWithURLOptions($.NSURL.fileURLWithPath(file), $({ AVURLAssetReferenceRestrictionsKey: 65535 }));
  const taker = $.NSClassFromString("AVAssetImageGenerator").assetImageGeneratorWithAsset(asset);
  taker.appliesPreferredTrackTransform = true;
  taker.maximumSize = $.CGSizeMake(width, height);
  return { taker, seconds: $.CMTimeGetSeconds(asset.duration) };
}
const frameAt = (taker, seconds) => taker.copyCGImageAtTimeActualTimeError($.CMTimeMakeWithSeconds(seconds, 600), null, null);

function poster(file, target) {
  const frame = frameAt(frames(file, 2400, 2400).taker, 0);
  return { saved: save($.NSBitmapImageRep.alloc.initWithCGImage(frame), target) };
}

function clip(file, target, most) {
  const { taker, seconds } = frames(file, CLIP.width, CLIP.width);
  if (!(seconds > 0) || seconds > most) return { frames: 0 };
  const count = Math.max(1, Math.round(Math.min(seconds * CLIP.fps, CLIP.frames)));
  const first = frameAt(taker, 0), wide = $.CGImageGetWidth(first), high = $.CGImageGetHeight(first);
  const fit = Math.min(1, Math.sqrt(CLIP.pixels / (count * wide * high)));
  taker.maximumSize = $.CGSizeMake(Math.floor(wide * fit), Math.floor(high * fit));
  // Else a frame can be the one of a key frame seconds away.
  taker.requestedTimeToleranceBefore = taker.requestedTimeToleranceAfter = $.CMTimeMakeWithSeconds(seconds / count / 2, 600);
  const out = $.CGImageDestinationCreateWithURL($.NSURL.fileURLWithPath(target), $("com.compuserve.gif"), count, null);
  $.CGImageDestinationSetProperties(out, $({ "{GIF}": { LoopCount: 0 } }));
  for (let i = 0; i < count; i++) {
    $.CGImageDestinationAddImage(out, frameAt(taker, i * seconds / count), $({ "{GIF}": { DelayTime: seconds / count, UnclampedDelayTime: seconds / count } }));
  }
  if (!$.CGImageDestinationFinalize(out)) throw Error("no clip");
  return { frames: count };
}

function run([what, ...args]) {
  $.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited); // no icon in the Dock
  if (what === "page") return JSON.stringify(page(args[0], args[1], args[2], Number(args[3]), Number(args[4]), args[5]));
  if (what === "poster") return JSON.stringify(poster(args[0], args[1]));
  return JSON.stringify(clip(args[0], args[1], Number(args[2])));
}
