"""Pack the layout: into a personal one, to share it, and over an earlier one. All choices of the user must survive."""

import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
LAYOUTS = REPO / "herdr-app/layouts"
sys.dont_write_bytecode = True
sys.path.append(str(REPO / "scripts"))
from app_home import contents, mods
from app_home.merge import add_layout, nodes


def sheet():
    def block(name, mod, **props):
        return {"id": name, "type": "block", "content": {"mod": mod, "props": props}}

    sidebar = {"id": "sidebar", "type": "column", "hidden": True, "size": {"px": 322}, "children": [
        block("sidebar-top", "sheet-side", part="top"), block("agents", "sheet-side", part="agents"),
        {**block("spaces", "sheet-side", part="spaces", mine=True), "min": 101},
        block("sidebar-footer", "sheet-side", part="foot"),
    ]}
    panels = {"id": "panel-body", "type": "stack", "active": "mine", "children": [
        block("files", "files"), block("mine", "custom", id="checks"), block("changes", "changes"),
    ]}
    return {"type": "row", "link_handlers": ["mine"], "terminal_menu": "mine", "children": [
        {"id": "panel", "type": "column", "children": [panels]},
        {"id": "main", "type": "block", "content": {"tab": "active", "pane": {"header": {"content": {"mod": "sheet-pane"}}}}},
        {**block("tabs", "sheet-tabs"), "size": {"px": 50}, "hidden": True}, sidebar,
        {"id": "sheet-right-margin", "type": "row", "size": {"px": 62}, "children": []},
    ]}


def layouts(folder):
    main, personal, stage = (folder / name for name in ("main.json", "workbench.json", "new.json"))

    def prepare():
        shutil.copyfile(LAYOUTS / "workbench.json", stage)
        add_layout(stage, personal)

    main.write_text(json.dumps(sheet()))
    prepare()
    layout = json.loads(stage.read_bytes())
    found = nodes(layout)
    assert json.loads(main.read_bytes()) == sheet() and not personal.exists()
    assert layout["terminal_menu"] == "mine" and layout["link_handlers"] == ["mine", "workbench-editor"]
    assert found["workbench-body"]["children"][0]["id"] == "panel"
    assert found["sidebar"]["hidden"] and found["sidebar"]["size"] == {"px": 322}
    assert found["sidebar-view"]["min"] == 101 and found["spaces"]["content"]["props"] == {"mine": True}
    assert found["workbench-tabs"]["size"] == {"px": 50} and found["workbench-tabs"]["hidden"]
    assert found["rail"]["size"] == {"px": 62}
    assert found["panel-body"]["active"] == "mine" and found["mine"]["content"]["props"] == {"id": "checks"}
    assert found["checks"]["hidden"] and found["stickies"]["content"]["mod"] == "workbench-notes"

    # Earlier Workbench layout. Move Checks, resize it and drop Sources. Keep a backup that is already there.
    found["panel"]["children"].remove(found["checks"])
    found["checks"].update(hidden=False, size={"px": 100})
    layout["children"].insert(0, found["checks"])
    found["panel-body"]["children"].remove(found["sources"])
    personal.write_text(json.dumps(layout))
    backup = folder / "workbench.json.bak"
    backup.write_text("Keep this.")
    prepare()
    assert backup.read_text() == "Keep this." and (folder / "workbench.json.bak.1").read_bytes() == personal.read_bytes()
    stage.replace(personal)
    saved = json.loads(personal.read_bytes())
    assert saved["children"][0] == found["checks"] and nodes(saved)["sources"] == found["sources"]
    prepare()
    assert not stage.exists() and not (folder / "workbench.json.bak.2").exists()

    for conflict in ("sources", "checks", "tabs", "workbench-body"):
        other = sheet()
        other["children"].append({"id": conflict, "type": "block", "content": {"mod": "mine"}})
        personal.unlink()
        personal.write_text(json.dumps(other))
        try:
            prepare()
            raise AssertionError("accepted a name in use")
        except ValueError:
            assert json.loads(personal.read_bytes()) == other and not (folder / "workbench.json.bak.2").exists()


PACK = REPO / "scripts/pack-layout"
# The program as it ends at once when it has moved the old Sources mod away.
STOP = """
import os, runpy, sys
from pathlib import Path
sys.argv = sys.argv[1:]
rename = Path.rename
def stop(path, target):
    rename(path, target)
    if path.name == "workbench-sources":
        os._exit(42)
Path.rename = stop
runpy.run_path(sys.argv[0], run_name="__main__")
"""
# It ends in the clean-up, as soon as the mark of the folder is gone.
STOP_CLEANING = """
import os, runpy, sys
sys.argv = sys.argv[1:]
unlink = os.unlink
def stop(path, **more):
    unlink(path, **more)
    if str(path).endswith(".workbench-pack"):
        os._exit(42)
os.unlink = stop
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def pack(home, *args, program=PACK):
    return subprocess.run([program, *args, home], env={"HOME": str(home), "PATH": "/usr/bin:/bin"},
                          capture_output=True, text=True, timeout=120)


def no_links(folder):
    """A link in the checkout could bring a file of the user into a package for other people."""
    (folder / "mine").mkdir()
    (folder / "mine/rules.md").write_text("private")
    (folder / "rules").symlink_to(folder / "mine")
    with patch.object(contents, "contents", lambda: [(folder / "rules/rules.md", "rules.md")]):
        try:
            contents.write(folder / "package", "")
            raise AssertionError("no error")
        except ValueError as error:
            assert "Unexpected link" in str(error) and not (folder / "package").exists()
    try:
        list(contents.files(folder / "rules"))
        raise AssertionError("no error")
    except ValueError as error:
        assert "Unexpected link" in str(error)


def sharing(folder):
    assert pack(folder, "--share").returncode == 0
    assert {path.name for path in folder.iterdir()} == {"layouts", "mods", "themes", "RECIPE.md", "preview.png"}
    assert (folder / "preview.png").read_bytes() == (REPO / "docs/images/hero.png").read_bytes()
    assert (folder / "RECIPE.md").read_bytes() == (LAYOUTS / "RECIPE.md").read_bytes()
    assert "empty folder" in pack(folder, "--share").stderr
    (folder.parent / "checkout").symlink_to(REPO)
    linked = pack(folder.parent / "through a link", "--share", program=folder.parent / "checkout/scripts/pack-layout")
    assert linked.returncode == 0 and (folder.parent / "through a link/RECIPE.md").is_file(), linked.stderr


def update(folder):
    """A copy of a package can be updated too. What the user changed stays, and then nothing changes."""
    def content():
        return {path: path.read_bytes() for path in folder.rglob("*") if path.is_file()}

    first = content()
    sources, old, gone = (folder / "mods" / name for name in ("workbench-sources", "workbench-find", "workbench-gone"))
    place = sources.stat().st_ino
    assert pack(folder).returncode == 0 and content() == first and sources.stat().st_ino == place

    # An earlier version, which Herdr loaded, with one more mod, and a mod of the user.
    (old / "main.js").write_text("// The old version.")
    (old / "gone.js").touch()
    mods.seal(old)
    (old / "jsconfig.json").touch()
    (old / "view/gpui-kit.d.ts").touch()
    shutil.copytree(old, gone)
    own = folder / "mods/workbench-own/main.js"
    own.parent.mkdir()
    own.write_text("// Mine.")
    theme = folder / "themes/dark-2026.json"
    theme.write_text("{}")
    assert pack(folder).returncode == 0
    assert content() == {**first, own: b"// Mine.", theme: b"{}"}

    for change in (lambda: (old / "main.js").write_text("// Mine."), lambda: (old / "mine.svg").touch(),
                   lambda: (old / "main.js").unlink(), lambda: (old / "link").symlink_to(old),
                   lambda: (old / "view/jsconfig.json").touch(), lambda: (old / "view").chmod(0),
                   lambda: (old / "main.js").chmod(0o700), lambda: (old / mods.PROOF).unlink()):
        shutil.copytree(old, folder / "kept")
        assert not mods.is_edited(old)
        change()
        assert mods.is_edited(old)
        (old / "view").chmod(0o700)
        shutil.rmtree(old)
        (folder / "kept").rename(old)
    (old / "mine.svg").touch()
    before = content()
    assert str(old) in pack(folder).stderr and content() == before
    assert not [path for path in folder.iterdir() if path.name.startswith(".")]

    # If the new one cannot take its place, the old one stays.
    (old / "mine.svg").unlink()
    loader = SourceFileLoader("pack_layout", str(REPO / "scripts/pack-layout"))
    program = module_from_spec(spec_from_loader("pack_layout", loader))
    loader.exec_module(program)
    try:
        program.replace(old, folder / "missing", folder / "aside")
        raise AssertionError("no error")
    except FileNotFoundError:
        assert not mods.is_edited(old) and not (folder / "aside").exists()
    # What the user saved after the check stays.
    for path in (own, theme):
        try:
            program.replace(path.parent if path == own else path, folder / "missing", folder / "aside")
            raise AssertionError("no error")
        except ValueError as error:
            assert "changed meanwhile" in str(error) and path.exists()
    # What a killed update left goes with the next one, and a folder of the user stays.
    for name in (".pack-abcd1234/old", ".pack-of_mine/old"):
        (folder / name).mkdir(parents=True)
    (folder / ".pack-abcd1234/.workbench-pack").touch()
    assert pack(folder).returncode == 0
    assert [path.name for path in folder.iterdir() if path.name.startswith(".")] == [".pack-of_mine"]

    # A stop in the clean-up leaves no files that a later run would not know.
    stopped = subprocess.run(["/usr/bin/python3", "-ISBc", STOP_CLEANING, PACK, folder], env={**os.environ, "HOME": str(folder)},
                             capture_output=True, text=True, check=False)
    assert stopped.returncode == 42 and len(list(folder.glob(".pack-*"))) == 2, stopped.stderr
    left, = (path for path in folder.glob(".pack-*") if path.name != ".pack-of_mine")
    left.rmdir()

    # A layout that cannot be read stays, and the message names it.
    layout, backup = folder / "layouts/workbench.json", folder / "layouts/workbench.json.bak"
    layout.write_text("{ // mine")
    failed = pack(folder)
    assert failed.returncode and str(layout) in failed.stderr and "Move it away" in failed.stderr
    assert layout.read_text() == "{ // mine"

    # A link with the name of the backup is no backup.
    layout.write_text(json.dumps(sheet()))
    backup.symlink_to(layout)
    mine = layout.read_bytes()
    assert pack(folder).returncode == 0 and layout.read_bytes() != mine
    assert backup.is_symlink() and (folder / "layouts/workbench.json.bak.1").read_bytes() == mine


def complete(folder):
    """Each picture that a mod names is in the package, and Herdr takes each mod."""
    packed = folder / "mods"
    for file in packed.rglob("*.js"):
        text = file.read_text()
        own = packed / file.relative_to(packed).parts[0]
        assert all((packed / name).is_file() for name in re.findall(r"mods/(workbench-[\w/-]+\.svg)", text)), file
        assert all((packed / f"workbench-spaces/icons/{name}.svg").is_file()
                   for name in re.findall(r"""spacesIcon\(["']([\w-]+)["']\)""", text)), file
        for name in re.findall(r"""["'](\.\.?/[^"'\s]+\.js)["']""", text):
            used = (file.parent / name).resolve()
            assert used.is_file() and used.is_relative_to(own.resolve()), (file, name)
    if not shutil.which("herdr-app"):
        print("skipped: Herdr Desktop is not here, so it did not check the mods")
        return
    env = {**os.environ, "HOME": str(folder), "HERDR_APP_HOME": str(folder)}
    with ThreadPoolExecutor(6) as pool:
        for done in pool.map(lambda mod: subprocess.run(["herdr-app", "check", mod], env=env, capture_output=True, text=True,
                                                        timeout=60, check=False), packed.glob("workbench-*")):
            assert done.returncode == 0, done.stdout + done.stderr


def own_folders(user):
    """The folders that the user gives stay for the next times. A wrong one changes nothing."""
    app, chosen, code = user / ".config/herdr-app", user / ".local/share/herdr-workbench/setup.json", user / 'my "code"'
    code.mkdir(parents=True)
    paths = app / "mods/workbench-spaces/shared/paths.js"
    assert pack(app).returncode == 0 and not chosen.exists()
    before = paths.read_bytes()
    assert "does not exist" in pack(app, "--projects", user / "gone").stderr and not chosen.exists()
    assert pack(app, "--projects", code, "--profile", code).returncode == 0 and chosen.stat().st_mode & 0o777 == 0o600
    assert json.loads(chosen.read_text()) == {"projects": str(code), "profile": str(code)} and paths.read_bytes() != before
    chosen.write_text(json.dumps({"projects": str(code), "off": {"flow": True}}))
    assert pack(app).returncode == 0 and pack(app, "--profile", user).returncode == 0
    assert json.loads(chosen.read_text()) == {"projects": str(code), "off": {"flow": True}, "profile": str(user)}
    assert json.dumps(str(code)) in paths.read_text()
    # After a stop in the middle, no session starts without its rules, and the next update goes on with the same folders.
    other = user / "other code"
    other.mkdir()
    (user / "link").symlink_to(other)
    sources = app / "mods/workbench-sources"
    (sources / "main.js").write_text((sources / "main.js").read_text() + "\n")
    mods.seal(sources)  # as from another version
    stopped = subprocess.run([sys.executable, "-ISBc", STOP, PACK, app, "--projects", user / "link"], env={**os.environ, "HOME": str(user)},
                             capture_output=True, text=True, check=False)
    assert stopped.returncode == 42 and not sources.exists(), stopped.stderr
    assert pack(app).returncode == 0 and sources.exists() and not list(app.glob(".pack-*"))
    assert json.dumps(str(other)) in paths.read_text(), "a link gives the folder that Git names"
    # Of two at once, all that reads the choice has that of the same one.
    with ThreadPoolExecutor(2) as pool:
        assert not any(done.returncode for done in pool.map(lambda path: pack(app, "--projects", path), (code, user)))
    assert json.dumps(json.loads(chosen.read_text())["projects"]) in paths.read_text()
    # An update waits for a setup that is made from the files of the last one.
    find = app / "mods/workbench-find"
    shutil.rmtree(find)
    with (chosen.parent / ".setup-lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with ThreadPoolExecutor(1) as pool:
            waits = pool.submit(pack, app)
            time.sleep(3)
            assert not waits.done() and not find.exists()
            fcntl.flock(lock, fcntl.LOCK_UN)
            assert waits.result().returncode == 0 and find.exists()
    for args in (("--share", "--projects", code, user / "share"), ("--projects", code, user / "other")):
        assert "Only a copy in .config/herdr-app" in pack(args[-1], *args[:-1]).stderr and not args[-1].exists()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        layouts(Path(temp))
        no_links(Path(temp).resolve())
        package = Path(temp) / "package"
        sharing(package)
        complete(package)
        home = Path(temp).resolve() / "home"
        assert pack(home).returncode == 0
        update(home)
        own_folders(Path(temp).resolve() / "user")
