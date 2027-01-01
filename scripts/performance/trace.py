"""Count calls where each mod makes them, including calls from its private shared modules."""

import re


def instrument(mod):
    for file in mod.rglob("*.js"):
        js = original = file.read_text()
        wrappers = []

        # Some modules pass exec to utility functions. Wrap its import, not its call sites.
        def imports(match, wrappers=wrappers):
            names = match[1]
            for name in ("exec", "hc", "setShared"):
                if used := re.search(rf"\b{name}\b(?:\s+as\s+(\w+))?", names):
                    names = names.replace(used[0], f"{name} as _host_{name}")
                    wrappers.append(f'function {used[1] or name}(...args) {{ _measure("{name}", args[0]); return _host_{name}(...args); }}')
            return match[0].replace(match[1], names)

        js = re.sub(r"""import\s*\{([^{}]+)\}\s*from\s*["']herdr["']""", imports, js)
        js = js.replace("cx?.notify()", "(cx == null ? undefined : cx.notify())")
        js, count = re.subn(r"(?<![.\w])cx\.notify\(\)", '(_measure("notify"), cx.notify())', js)
        if count != len(re.findall(r"\.notify\s*\(", original)):
            raise ValueError(f"unmeasured notify call in {file}")
        if file == mod / "main.js":
            js, count = re.subn(r"^  render\(\w*\) \{", r'\g<0> _measure("render");', js, flags=re.MULTILINE)
            if count != 1:
                raise ValueError(f"cannot instrument {file}")
            if mod.name in ("changes", "workbench-changes"):
                js = js.replace("init(_props, cx) {", """init(_props, cx) {
    cx.timer.every(5000, () => { const w = _window(); _measure("window", w.active + "/" + w.visible); });""")
                wrappers.append('import { window as _window } from "herdr";')
        if js != original:
            wrappers.append(f'function _measure(kind, value="") {{ console.log("WBM", Date.now(), "{mod.name}", kind, value); }}')
            file.write_text(js + "\n" + "\n".join(wrappers) + "\n")
