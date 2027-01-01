"""Only display copies go to the normal Herdr home. Inputs stay private and immutable."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

MODS = Path(__file__).resolve().parents[5] / "herdr-app/mods"
ID = f"{time.time_ns() // 1_000_000}-1234567890abcdef"


def check(home):
    app = home / ".config/herdr-app"
    root = home / ".local/share/herdr-workbench"
    (root / "herdr-app").mkdir(parents=True)
    for mod in ("accounts", "artifacts"):
        shutil.copytree(MODS / mod / "scripts", app / f"mods/workbench-{mod}/scripts", ignore=shutil.ignore_patterns("__pycache__"))
    scripts = app / "mods/workbench-artifacts/scripts"

    def call(kind, *names, key=ID, fail=False):
        result = subprocess.run([sys.executable, "-ISB", scripts / "preview.py", kind, key, *names], env={"HOME": str(home)}, check=False)
        assert (result.returncode != 0) == fail

    for kind, name in (("checks", "1.png"), ("artifacts", "view-1234567890abcdef-1.png"), ("artifacts", "clip-1.gif")):
        source = root / "herdr-app/data" / kind / ID
        source.mkdir(exist_ok=True, parents=True)
        picture = source / name
        picture.write_bytes(b"picture")
        original = picture.stat()
        call(kind, name)
        call(kind, name)
        display = app / "workbench-previews" / f"{kind}-{ID}-{name}"
        assert display.read_bytes() == picture.read_bytes() and not picture.samefile(display)
        assert display.stat().st_mode & 0o777 == 0o600
        assert picture.stat().st_mtime_ns == original.st_mtime_ns
    # Generated private copies can be damaged. Even the right length does not prove their content.
    sizes = []
    for length in (0, 500_000_001, len(b"picture")):
        with display.open("wb") as file:
            file.truncate(length)
        call("artifacts", "clip-1.gif")
        size = display.stat().st_size
        sizes.append((size, display.read_bytes() if size <= len(b"picture") else None))
    assert sizes == [(len(b"picture"), b"picture")] * 3, sizes
    display.write_bytes(b"broken")
    call("artifacts", "clip-1.gif", "clip-9.gif", fail=True)
    assert display.read_bytes() == b"broken", "a bad batch must not publish repairs"
    display.unlink()
    display.symlink_to(picture)
    call("artifacts", "clip-1.gif", fail=True)
    assert display.is_symlink()
    display.unlink()
    unrelated = home / "private"
    unrelated.write_bytes(b"private")
    unrelated.chmod(0o600)
    os.link(unrelated, display)
    call("artifacts", "clip-1.gif", fail=True)
    assert display.samefile(unrelated) and unrelated.read_bytes() == b"private"
    display.unlink()
    call("artifacts", "clip-1.gif")
    call("checks", "../set.json", fail=True)
    call("artifacts", "set.json", fail=True)
    (source / "clip-2.gif").symlink_to(picture)
    call("artifacts", "clip-2.gif", fail=True)
    copies = app / "workbench-previews"
    # A report can outlive the retention period until the next save. Loading its next proof keeps the first one.
    old = int(time.time()) - 91 * 86400
    key = f"{old * 1000}-1234567890abcdef"
    report = root / "herdr-app/data/checks" / key
    report.mkdir()
    for name in ("1.png", "2.png"):
        (report / name).write_bytes(b"still here")
        call("checks", name, key=key)
    first = copies / f"checks-{key}-1.png"
    assert first.exists()
    os.utime(first, (old, old))
    call("checks", "2.png", key=key)
    assert not first.exists() and (report / "1.png").exists()
    (source / "clip-3.gif").write_bytes(b"three")
    interrupted = copies / f".pending-artifacts-{ID}-clip-3.gif"
    interrupted.write_bytes(b"unfinished")
    interrupted.chmod(0o600)
    call("artifacts", "clip-3.gif", "clip-2.gif", fail=True)
    assert not interrupted.exists()
    assert not (copies / f"artifacts-{ID}-clip-3.gif").exists()
    os.link(unrelated, source / "clip-4.gif")
    call("artifacts", "clip-4.gif", fail=True)
    assert not (copies / f"artifacts-{ID}-clip-4.gif").exists()
    saved = root / "herdr-app/data/checks" / ID
    saved.rename(home / "replaced")
    (copies / "other").write_bytes(b"untouched")
    call("artifacts", "clip-1.gif")
    assert not (copies / f"checks-{ID}-1.png").exists()
    assert display.read_bytes() == b"picture"
    assert (copies / "other").read_bytes() == b"untouched"
    (home / "replaced").rename(saved)
    (app / "workbench-previews").rename(app / "old")
    (app / "workbench-previews").symlink_to(source)
    call("checks", "1.png", fail=True)
    assert picture.read_bytes() == b"picture"

    # A broken optional display folder must not turn a successful save into a failure.
    app.rename(app.with_name("old-app-home"))
    app.symlink_to(app.name)
    os.environ["HOME"] = str(home)
    # The app home is broken now, so the program needs another place.
    shutil.copytree(app.parent / "old-app-home/mods", root / "herdr-app/mods", symlinks=True)
    sys.path.append(str(root / "herdr-app/mods/workbench-artifacts/scripts"))
    from saved_sets import store
    with store.work_folder(saved.parent) as stage:
        target = store.publish(saved.parent, Path(stage), "test", {}, re.compile(r"set\.json"), None)
        assert (target / "set.json").is_file()


with tempfile.TemporaryDirectory() as temp:
    check(Path(temp).resolve())
