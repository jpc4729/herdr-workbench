"""Compare the same intervals of the two app processes and of each mod's log."""

from collections import Counter
from statistics import median


def events(run, first, last):
    mods = {mod.name: Counter() for mod in (run / "root/herdr-app/mods").glob("workbench-*")}
    windows = Counter()
    for line in (run / "events").read_text().splitlines():
        if " WBM " not in line:
            continue
        stamp, mod, kind, *detail = line.split(" WBM ")[1].split()
        row = mods.setdefault(mod, Counter())
        if first <= int(stamp) < last:
            if kind == "window":
                windows[detail[0]] += 1
            else:
                row[kind] += 1
    return mods, windows


def counts(name, row):
    calls = [row["exec"] + row["hc"], row["notify"], row["setShared"], row["render"]]
    return f"{name:30}" + "".join(f"{n:9d}" for n in calls)


def report(runs, first, samples, idle, active):
    print("Programs count direct exec and hc requests, including failed calls, excluding grandchildren.")
    print("Render counts host calls to each view. CPU and physical footprint are for the app process.")
    print("Mods share one process. CPU and memory per mod are unavailable. Unused mods have zero calls.")
    failed = False
    for name, begin, end in (("idle", 0, idle), ("printing", idle, idle + active)):
        if begin == end:
            continue
        title = f"{name} {end - begin}s"
        print(f"\n{title:30} programs   notify   shared   render    CPU s  MiB med  MiB end MiB peak")
        for side, run in enumerate(runs):
            mods, windows = events(run, first + begin * 1000, first + end * 1000)
            total = sum(mods.values(), Counter())
            cpu = samples[end][side][0] - samples[begin][side][0]
            memory = [samples[t][side][1] for t in range(begin + 1, end + 1)]
            label = ("Plain", "Workbench")[side]
            print(counts(label, total), f"{cpu:8.3f} {median(memory):8.2f} {memory[-1]:8.2f} {max(memory):8.2f}")
            for mod, row in sorted(mods.items()):
                print(counts("  " + mod, row))
            print("  active/visible samples", dict(windows))
            if len(memory) >= 120:
                growth = median(memory[-60:]) - median(memory[:60])
                print(f"  First to last minute, change in median footprint {growth:+.2f} MiB")
            if sum(windows.values()) < (end - begin) // 5 - 1 or set(windows) != {"false/true"}:
                print("  Invalid background comparison. Check focus, visibility and Git panel samples.")
                failed = True
            if not active and side and total:
                print("  Idle check failed. Workbench requested a program or redraw, or a view rendered.")
                failed = True
    return int(failed)
