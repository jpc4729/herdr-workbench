"""One throwaway app and Core per layout, with identical terminals and no real accounts."""

import json
import shutil
import tempfile
import time
from pathlib import Path

import herdr_run as app
from trace import instrument


def stage(stack, folder):
    if folder is None:
        app.RUNS.mkdir(mode=0o700, parents=True, exist_ok=True)
        folder = Path(tempfile.mkdtemp(prefix="", dir=app.RUNS))
        stack.callback(folder.rmdir)
    else:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    # The Core socket path on macOS must fit in 103 bytes.
    app.RUNS = folder.absolute()
    app.SESSION = "p"
    plain, workbench = app.RUNS / "run-p", app.RUNS / "run-w"
    for run in (workbench, plain):
        run.mkdir(mode=0o700)
        (run / ".preview").touch()
        stack.callback(app.stop, run)
    app.prepare(workbench, [], False, [1150, 760])
    shutil.copytree(workbench, plain, dirs_exist_ok=True)
    # Plain Herdr installs its own mods on first launch.
    shutil.rmtree(plain / "root/herdr-app/mods")
    for mod in (workbench / "root/herdr-app/mods").glob("workbench-*"):
        instrument(mod)
    print("Staged", app.RUNS, flush=True)
    return plain, workbench


def wait(ready, reason):
    until = time.monotonic() + app.START_SECONDS
    while not ready():
        if time.monotonic() > until:
            raise app.Failed(reason)
        time.sleep(.2)


def status(run):
    state = json.loads(app.call(run, "herdr-app", "status").stdout)
    if state["errors"]:
        raise app.Failed(str(state["errors"]))
    return state


def open_window(run, plain):
    home = run / "root/herdr-app"
    # Keep both partially visible without taking focus.
    window = home / "window.json"
    bounds = json.loads(window.read_text())
    bounds["bounds"][0] = 20 if plain else 200
    window.write_text(json.dumps(bounds))
    log = run / "events"
    log.touch()
    app.call(run, "open", "-n", "-g", "-a", app.APP, "--stdout", log)

    def ready(*args):
        return not app.call(run, "herdr-app", *args, check=False).returncode

    wait(lambda: ready("status"), "app did not start")
    owned = ",".join(map(str, app.owned(run)))
    rows = app.call(run, "ps", "-o", "pid=,comm=", "-p", owned).stdout.splitlines()
    pid, = [int(row.split()[0]) for row in rows if row.rstrip().endswith("/Herdr")]
    if plain:
        for name in ("changes", "files", "sheet-pane", "sheet-tabs", "sheet-side"):
            instrument(home / "mods" / name)
    else:
        layouts = home / "layouts"
        built = app.call(run, "jq", "-se", "-f", app.SOURCE / "layouts/workbench.jq", layouts / "main.json")
        (layouts / "workbench.json").write_text(built.stdout)
        wait(lambda: ready("do", "layout.switch", '{"name":"workbench"}'), "cannot switch layout")
    return pid


def sessions(run, seconds):
    # An unborn branch without a remote. No Git writes or logins.
    work = run / "work"
    for name in ("objects", "refs/heads"):
        (work / ".git" / name).mkdir(parents=True)
    (work / ".git/HEAD").write_text("ref: refs/heads/main\n")
    script = shutil.copy(Path(__file__).with_name("terminal.py"), run)
    for job in range(6):
        args = {"name": f"test-{job}", "folder": str(work), "argv": ["/usr/bin/python3", "-I", str(script), str(job), str(seconds)]}
        app.call(run, "herdr-app", "do", "tab.new" if job else "space.new", json.dumps(args))
    wait(lambda: len(list(run.glob("ready-*"))) == 6, "six test terminals did not start")
    app.call(run, "herdr-app", "do", "layout.select", "--stack", "panel-body", "--child", "changes")
    app.call(run, "herdr-app", "do", "layout.show", "--id", "panel")
