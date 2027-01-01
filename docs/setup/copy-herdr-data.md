# Copy the data of the old window

An earlier version of Workbench had a window of its own, with its data in `~/.local/share/herdr-workbench`. This copies that data to the normal Herdr. The normal app home is `~/.config/herdr-app`. The commands need a checkout of this repo and Python 3.9 or later. Copy before you pack the layout or open it, because a newer file in the normal Herdr stays.

## End the sessions of the old window

The old window has a Herdr Core of its own. Its terminals, spaces, tabs, machines and options stay there. The new window cannot show a session that still runs there, and does not resume it. End each session in the old window and close that window. Then stop its Core from a terminal outside Herdr. `root` is the folder of the old version, which has a file `.workbench-root`:

```sh
root="$HOME/.local/share/herdr-workbench"
[ -f "$root/.workbench-root" ] || root="$HOME/Library/Application Support/herdr-workbench"
XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state" hc server stop
```

After the copy, “Resume a session…” in the new window continues a session. Copy the options that you want from `$root/config/herdr-core/config.toml` to `~/.config/herdr-core/config.toml`, but not the `socket` line. If the folder of a tool is only in `$root/config`, because you used that tool first in the old window, move it to `~/.config` to keep its login.

## If the old data is in another folder

On macOS the old folder can be `~/Library/Application Support/herdr-workbench`. With `XDG_DATA_HOME` or `WORKBENCH_ROOT` it can be another one, so set `root` above to that one. After the Core stopped, move the folder in the same terminal. Its `projects` folder goes back to the old place, because a saved session, a worktree and the account of a project keep the path of their checkout. These lines do nothing if the new folder is already there:

```sh
old="$root"; new="$HOME/.local/share/herdr-workbench"
[ ! -e "$new" ] && mkdir -p "${new%/*}" && mv "$old" "$new" &&
  if [ -d "$new/projects" ]; then mkdir "$old" && mv "$new/projects" "$old/projects"; fi
```

If that moved a `projects` folder back, add `--projects "$old/projects"` in step 3. Log in again in Accounts, because Claude Code ties its login to the place of the folder.

## Check the copy first

Try the steps on a copy of your home. Give the folder that contains `.local` and `.config`. Save your edits first. Leave the destination window closed. Do not change the files during the copy.

1. Run `scripts/copy-herdr-data --dry-run HOME`. Without a flag you get the same list. This makes no folders or files.
2. Review the list. Use `scripts/copy-herdr-data --apply HOME` to make the copies. Check each item marked `Skipped`, `Left out` or `Kept (the newer one here has other content)`. A link, a file that changed during the copy or a file with unsafe permissions can stop a copy. The command gives a failure status for these items.
3. Run `scripts/pack-layout HOME/.config/herdr-app`. This uses the selected projects folder from `HOME/.local/share/herdr-workbench/setup.json` for the mods. For a package to share, use a new folder and `--share`. Never share a copy of your app home.
4. Open Herdr and [choose the layout](../install.md#install-on-macos). Check the notes, pins, keys, panels and saved results before you stop using the old window. Keep both copies, because `~/.local/share/herdr-workbench` still has your accounts, their history and your plans.

## What the command copies

The source is `HOME/.local/share/herdr-workbench/herdr-app`. Files keep their names and times. The command leaves all source files in place.

- Markdown files directly in `notes/`, JSON themes, `layouts/workbench.json` and its saved clicks in `layouts/.state/workbench.json`.
- Files in `data/workbench-*`, including sticky notes and editor drafts. Save open drafts before you copy. An open editor can still refer to the old note path, but a note that shows in all spaces opens from the new one. If the old data was in a folder of your own choice, open such a note again from Notes.
- Workbench entries of `shared.json` and the Workbench layout options of `settings.json`. The options of the whole window, such as the theme, zoom, sounds, `telemetry` and `updates`, do not come. For `keys.json` the command copies the keys to an empty destination. If the destination has keys, it can add the missing `layout:workbench` section.

A note, theme, layout or file of a mod in the destination with the same time or a later time stays unchanged. The three settings files only get what they do not have. Check these files for choices that you want from the old window. An older file goes in `.before-workbench` in the app home before a change, and gets a number at the end if that name is taken. The command keeps existing settings. A second run with the same files changes nothing, and one after a stop goes on. A stopped run can leave a hidden `.workbench-copy-*` file, which is a private copy of one of these files.

The normal window reads accounts, project choices, pins, search, plans and session history from the same data folder as before. Checks, artifacts and recipes stay in `herdr-app/data` in that folder. The command does not open accounts or change a login. It leaves other layouts, mods, backups, programs and `AGENTS.local.md` alone.
