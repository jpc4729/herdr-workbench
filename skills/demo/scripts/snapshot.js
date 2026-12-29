// Draw an HTML file with the WebKit of macOS: osascript -l JavaScript snapshot.js <file.html> <folder> <name> <width>x<look> ...
// For each view, such as 355xdark, it writes <folder>/<name>-355-dark.png at two pixels for each point and
// prints its file name, width and height. The page can run no script and gets nothing from the network.
ObjC.import("AppKit");
ObjC.import("WebKit");

const SCALE = 2, SECONDS = 15;
let perPoint = 1; // pixels that WebKit makes for each point of a picture: 2 if the main display is a Retina one
const LOOKS = { light: "NSAppearanceNameAqua", dark: "NSAppearanceNameDarkAqua" };

/** Let WebKit work until `done` gives something else than null. */
function wait(done, what) {
  const end = Date.now() + SECONDS * 1000;
  for (let value = done(); ; value = done()) {
    if (value !== null) return value;
    if (Date.now() > end) throw Error(`too slow: ${what}`);
    $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.dateWithTimeIntervalSinceNow(0.01));
  }
}

/** One view draws all widths of a look, so the page loads only once for each. */
function load(html, look) {
  const options = $.WKWebViewConfiguration.alloc.init;
  options.websiteDataStore = $.WKWebsiteDataStore.nonPersistentDataStore;
  options.defaultWebpagePreferences.allowsContentJavaScript = false;
  const view = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, 100, 100), options);
  view.appearance = $.NSAppearance.appearanceNamed(LOOKS[look]);
  view.loadHTMLStringBaseURL(html, $());
  wait(() => view.loading ? null : true, "load");
  return view;
}

function snapshot(view, target, width) {
  let size = picture(view, target, width);
  if (size[0] !== width * SCALE) {
    perPoint *= size[0] / (width * SCALE);
    size = picture(view, target, width);
  }
  return size;
}

function picture(view, target, width) {
  view.setFrame($.NSMakeRect(0, 0, width, 100));
  let height = null, size = null;
  view.evaluateJavaScriptCompletionHandler("Math.ceil(document.querySelector('main').getBoundingClientRect().height)", (value) => { height = ObjC.unwrap(value) || 0; });
  wait(() => height, "height");
  if (!height) throw Error("the page is empty");
  view.setFrame($.NSMakeRect(0, 0, width, height));
  const shot = $.WKSnapshotConfiguration.alloc.init;
  shot.afterScreenUpdates = true;
  shot.snapshotWidth = width * SCALE / perPoint;
  view.takeSnapshotWithConfigurationCompletionHandler(shot, (image) => {
    if (image.isNil()) { size = []; return; }
    const pixels = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
    const written = pixels.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(target, true);
    size = written ? [Number(pixels.pixelsWide), Number(pixels.pixelsHigh)] : [];
  });
  wait(() => size, "picture");
  if (!size.length) throw Error("no picture");
  return size;
}

function run([file, folder, name, ...views]) {
  $.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited); // no icon in the Dock
  const html = $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, null), loaded = {};
  return views.map((one) => {
    const [width, look] = one.split("x"), image = `${name}-${width}-${look}.png`;
    return [image, ...snapshot(loaded[look] ??= load(html, look), `${folder}/${image}`, Number(width))].join(" ");
  }).join("\n");
}
