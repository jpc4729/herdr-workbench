"""Only the data of each window needs a copy. Try both commands on a made-up home."""

import fcntl
import json
import os
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
COPY = REPO / "scripts/copy-herdr-data"
PACK = REPO / "scripts/pack-layout"
APP = ".config/herdr-app"
ROOT = ".local/share/herdr-workbench"
EARLY = 1700000000
LATE = EARLY + 60
# The program itself, because a shim of a version manager needs the real home.
NODE = subprocess.run(["node", "-p", "process.execPath"], capture_output=True, text=True, check=True).stdout.strip()


def put(path, data, when=LATE):
    path.parent.mkdir(mode=0o700, exist_ok=True, parents=True)
    path.write_bytes(data if isinstance(data, bytes) else json.dumps(data).encode())
    path.chmod(0o600)
    os.utime(path, (when, when))


def snapshot(folder):
    return {path: (path.stat().st_ino, path.stat().st_mtime_ns, path.read_bytes() if path.is_file() else None)
            for path in (folder, *folder.rglob("*"))}


def run(command, home, *args, ok=True):
    result = subprocess.run([command, *args], env={"HOME": str(home), "PATH": os.environ["PATH"]}, cwd=home,
                            capture_output=True, text=True, timeout=45)
    assert (result.returncode == 0) == ok, (result.stdout, result.stderr)
    return result.stdout


def copy_data(home):
    root = home / ROOT
    old, app = root / "herdr-app", home / APP
    projects = home / 'some "projects"'
    put(root / "setup.json", {"projects": str(projects), "profile": "/private/profile"})
    for name in ("pins", "accounts/fake/.ready", "project-accounts.json", "state/plans/test/project/try.md",
                 "cache/workbench-search/index", "herdr-app/data/artifacts/one/index.html", "herdr-app/data/checks/one/set.json",
                 "herdr-app/data/verify-recipes/one.md"):
        put(root / name, b"kept")
    layout = json.loads((REPO / "herdr-app/layouts/workbench.json").read_bytes())
    layout["children"][0]["hidden"] = True
    each = {
        "layouts/workbench.json": layout,
        "layouts/.state/workbench.json": {"size": 273, "hidden": ["files"]},
        "notes/a note.md": b"private note", "themes/mine.json": {"color": "blue"},
        "keys.json": {"layout:workbench": {"ctrl-space": "workbench-notes.voice"}},
        "shared.json": {"workbench-notes.stickies": True},
        "data/workbench-notes/store.json": {"list": "cards"},
        "data/workbench-notes/store-aaaaaaaaaaaaaaaa.json": {"card": "first"},
        "data/workbench-editor/store.json": {"draft": "unsaved"},
        "data/workbench-connections/icon.png": b"image",
    }
    for name, data in each.items():
        put(old / name, data)
    put(old / "settings.json", {"layouts": {"workbench": {"font": 14}}, "unrelated": True})
    for name in ("data/another-mod/store.json", "layouts/main.json", "mods/workbench-notes/main.js", "run.sock"):
        put(old / name, b"ignored")
    before = snapshot(root)
    preview = run(COPY, home, home)
    assert "Would copy" in preview and "Kept" in preview and "private note" not in preview
    assert not app.exists() and before == snapshot(root)
    done = run(COPY, home, "--apply", home)
    assert done == preview.replace("Would copy", "Copied")
    assert {str(p.relative_to(app)) for p in app.rglob("*") if p.is_file()} == set(each) | {"settings.json"}
    for name, data in each.items():
        file = app / name
        assert file.stat().st_mode & 0o777 == 0o600
        assert file.stat().st_mtime_ns == (old / name).stat().st_mtime_ns
        assert (file.read_bytes() if isinstance(data, bytes) else json.loads(file.read_bytes())) == data
    assert json.loads((app / "settings.json").read_bytes()) == {"layouts": {"workbench": {"font": 14}}}
    saved = snapshot(app)
    assert "Copied" not in run(COPY, home, "--apply", home)
    assert saved == snapshot(app) and before == snapshot(root)

    run(PACK, home, app)
    assert json.loads((app / "layouts/workbench.json").read_bytes()) == layout
    paths = app / "mods/workbench-spaces/shared/paths.js"
    assert "/private/profile" not in paths.read_text()
    run(NODE, home, "--input-type=module", "-e", """
import assert from "node:assert/strict";
const [file, app, old, projects] = process.argv.slice(1);
const paths = await import(file);
assert.equal(paths.dataHome(app), old);
assert.equal(paths.projects(app), projects + "/");
assert.equal(paths.srcRepo(projects + "/test/project/main", app), "test/project");
assert.equal(paths.workbenchRoot(app) + "/herdr-app", old);
""",
        paths.as_uri(), app, old, projects)
    assert before == snapshot(root)
    shared = home / "share" / APP
    put(home / "share" / ROOT / "setup.json", {"projects": str(projects)})
    run(PACK, home, "--share", shared)
    assert 'const PROJECTS = "";' in (shared / paths.relative_to(app)).read_text()


MAC_OLD = "Library/Application Support/herdr-workbench/herdr-app"


def both(home):
    old, app = home / ROOT / "herdr-app", home / APP
    put(old / "notes/same.md", b"old", EARLY)
    put(app / "notes/same.md", b"latest")
    put(old / "layouts/.state/workbench.json", {"size": 202})
    put(app / "layouts/.state/workbench.json", {"size": 103}, EARLY)
    put(old / "shared.json", {"workbench-a": 1, "workbench-b": {f"plan.md · {old}/notes/plan.md": "Plan", f"{home}/{MAC_OLD}/notes/b.md": "b", f"c.md · build:{old}/notes/c.md": str(old), f"{old}/notes/left.txt": "d", f"/backup{old}/notes/e.md": "e"}, "unrelated": 0})
    put(app / "shared.json", {"workbench-a": 3, "other": 4})  # A later time does not matter here.
    put(old / "keys.json", {"global": {"cmd-x": "old"}, "layout:workbench": {"ctrl-space": "workbench-notes.voice"}})
    put(app / "keys.json", {"global": {"cmd-x": "mine"}}, EARLY)
    put(old / "settings.json", {"layouts": {"workbench": {"font": 13}}})
    put(app / "settings.json", {"layouts": {"other": {"font": 15}}}, EARLY)
    before = snapshot(home)
    preview = run(COPY, home, "--dry-run", home)
    assert "with backup" in preview and before == snapshot(home)
    run(COPY, home, "--apply", home)
    assert (app / "notes/same.md").read_bytes() == b"latest"
    assert json.loads((app / "shared.json").read_bytes()) == {"workbench-a": 3, "workbench-b": {f"plan.md · {app}/notes/plan.md": "Plan", f"{app}/notes/b.md": "b", f"c.md · build:{old}/notes/c.md": str(old), f"{old}/notes/left.txt": "d", f"/backup{old}/notes/e.md": "e"}, "other": 4}
    assert json.loads((app / "keys.json").read_bytes()) == {"global": {"cmd-x": "mine"}, "layout:workbench": {"ctrl-space": "workbench-notes.voice"}}
    assert json.loads((app / "settings.json").read_bytes())["layouts"] == {"workbench": {"font": 13}, "other": {"font": 15}}
    assert json.loads((app / "layouts/.state/workbench.json").read_bytes()) == {"size": 202}
    for name in ("layouts/.state/workbench.json", "keys.json", "settings.json", "shared.json"):
        assert (app / ".before-workbench" / name).read_bytes() == before[app / name][2]
    copied = snapshot(home)
    run(COPY, home, "--apply", home)
    assert copied == snapshot(home)
    # An update of the mods writes there too, so one waits for the other.
    lock = os.open(app, os.O_RDONLY)
    fcntl.flock(lock, fcntl.LOCK_EX)
    with ThreadPoolExecutor(1) as pool:
        waits = pool.submit(run, COPY, home, "--apply", home)
        run(COPY, home, home)
        time.sleep(1)
        assert not waits.done()
        os.close(lock)
        waits.result()

    # A copy that was killed left its own file, or a backup and no new text. The next one goes on.
    put(old / "notes/new.md", b"new")
    put(app / "notes/new.md", b"new")
    os.link(app / "notes/new.md", app / "notes/.workbench-copy-x1")
    put(app / "notes/.workbench-copy-mine", b"of the user")
    put(old / f"notes/{'n' * 240}.md", b"long")
    put(old / "notes/late.md", b"late")
    for name in ("notes/late.md", ".before-workbench/notes/late.md"):
        put(app / name, b"early", EARLY)
    put(old / "notes/kept.md", b"late")
    put(app / "notes/kept.md", b"early", EARLY)
    put(app / ".before-workbench/notes/kept.md", b"of the user")
    preview = run(COPY, home, home)
    done = run(COPY, home, "--apply", home)
    assert done == preview.replace("Would copy", "Copied")
    assert "Skipped" not in done and "Copied (with backup) 'notes/kept.md'" in done
    assert [(app / f"notes/{name}.md").read_bytes() for name in ("new", "late", "kept")] == [b"new", b"late", b"late"]
    assert [(app / f".before-workbench/notes/kept.md{end}").read_bytes() for end in ("", ".1")] == [b"of the user", b"early"]
    for day in range(1, 5):  # The user goes back to the old window, and copies again.
        put(old / "notes/late.md", f"day {day}".encode(), LATE + day)
        run(COPY, home, "--apply", home)
        assert (app / "notes/late.md").read_bytes() == f"day {day}".encode()
    assert [path.name for path in (app / "notes").glob(".*")] == [".workbench-copy-mine"]
    # What stays behind has its line.
    put(app / "notes/late.md", b"from the new window", LATE + 9)
    put(old / "notes/list.txt", b"no Markdown", LATE)
    done = run(COPY, home, home)
    assert "Kept (the newer one here has other content) 'notes/late.md'" in done and "Kept (same content) 'notes/new.md'" in done
    assert "Left out 'notes/list.txt'" in done


def unsafe(home):
    old, app = home / ROOT / "herdr-app", home / APP
    put(home / "outside", b"private")
    put(old / "notes/link.md", b"note")
    put(app / "notes/other.md", b"safe")
    (app / "notes/link.md").symlink_to(home / "outside")
    (old / "notes/source.md").symlink_to(home / "outside")
    os.link(home / "outside", old / "notes/hard.md")
    os.mkfifo(old / "notes/pipe.md")
    put(old / "shared.json", {"workbench-a": 1})
    put(app / "shared.json", b"invalid", EARLY)
    put(old / "keys.json", {"layout:workbench": {"ctrl-space": "workbench-notes.voice"}})
    put(app / "keys.json", b'{"global":{"x":1,"x":2}}', EARLY)
    skipped = run(COPY, home, "--apply", home, ok=False)
    assert skipped.count("Skipped") == 6 and "private" not in skipped
    assert (app / "shared.json").read_bytes() == b"invalid"
    assert (app / "keys.json").read_bytes() == b'{"global":{"x":1,"x":2}}'
    assert (home / "outside").read_bytes() == b"private" and (app / "notes/link.md").is_symlink()
    assert not (app / "notes/source.md").exists()
    put(old / "themes/new.json", {})
    (app / "themes").symlink_to(home)
    run(COPY, home, "--apply", home, ok=False)
    assert not (home / "new.json").exists()
    put(home / ROOT / "setup.json", {"projects": "relative"})
    run(PACK, home, app, ok=False)
    assert not (app / "mods").exists()


with tempfile.TemporaryDirectory() as tmp:
    for check in (copy_data, both, unsafe):
        folder = Path(tmp).resolve() / f"{check.__name__} home"
        folder.mkdir(mode=0o700)
        check(folder)
