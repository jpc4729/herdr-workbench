# Explorer

Choose the Explorer in the [bar at the left edge](sessions.md#use-the-bar), or “Sidebar: Show Explorer” in the command palette (`Cmd Shift P`). It lists the projects of Spaces in the same order, and then all other repositories in your [projects folder](setup/projects.md), also those without a session. Each one has its branch after its name, and its number of changed files at the right. A repository without a session can show the name of its folder in place of the branch. Click a project to open its files.

The project of the focused terminal opens by itself. When you go to another project, it closes again, unless you opened or closed something in it. A project shows the checkout of that terminal. To see another one, point at the row and click the branch, or choose it under “Show checkout” in the menu of the row. This changes only what the Explorer shows, and no branch in Git.

In a small window, the sidebar and an open panel leave little room for the terminal. Click the icon of the Explorer again to close the sidebar, or choose “Focus mode: Hide or show sidebar and panel” in the command palette to hide both. A tab keeps [at least 320 px](guides/tabs.md#use-a-narrow-window).

While the window is active, open projects and Git refresh when a file or Git reference changes. Workbench checks remote folders and folders without a working watch every 10 seconds. These refreshes are at least two seconds apart, or more in a repository that Git scans slowly. The color and the number of a closed project on this computer refresh every minute, and so does the list of repositories. All of this stops while the Explorer or the panel is closed. One that you open again can take about two seconds to catch up. A new folder, a commit in Git and a return to the window can refresh sooner.

When you switch checkouts, the Explorer remembers expanded folders in the last eight checkouts that left the list.

A file tab has no folder of its own. While you are in one, or in an Insights tab, the Explorer, Git, Checks, Artifacts and Sharpen stay with the last terminal you used in that space. After a restart, they use the terminal whose folder is nearest to the file, until you focus a terminal. The [Artifacts](artifacts.md) pane stands for the terminal beside it. Files in `~/.config/herdr-app/notes` are [notes](notes.md), which save by themselves.

## Open a file

Click a file in the Explorer to see it in a preview tab. The tab says “preview” after the name. The next preview takes its place, so your tabs stay few. A double-click or an edit keeps the tab open, and so does “Keep open” in the menu of the tab. `Option`-click opens the file beside the terminal. To find a file by name, use [“Go to file, tab or text”](guides/tabs.md#find-a-file-a-tab-or-text). For any other file on this Mac, choose “Open file…” in the `+` menu of the tab bar or in the command palette (`Cmd Shift P`).

The file opens in its own tab beside your terminals. If it is already open, Herdr shows its tab, also when that tab is in another space. A file that you [keep in all spaces](guides/tabs.md#keep-a-file-in-all-spaces) comes to your space instead. Tabs of files with the same name also show the folder.

In a terminal, `Cmd`-click the path of a file, such as `src/main.ts` or `src/main.ts:12:5`, to open it in a tab, at that line. This works for each UTF-8 text file up to 1 MiB on this Mac, also `.html`. Images and other files open as they do without Workbench.

## Work with the list

Point at a row and click `…`, right-click it, or press `Shift F10`, for its menu. `Shift F10` opens it below the row that has the keyboard, with the name of that row at the top. The row of a project has a menu too, such as to make a file in its folder. An empty project on this Mac also shows “New file…”.

- Create a file or folder, or rename one. The dialog says in which folder, such as “In shop-api/src”. The name of a new one can have folders, such as `api/users.ts`. Workbench never replaces a file that is there. If a name does not work, the dialog says why below the field and stays open. After a rename, the open files show under their new name, each in a tab of its own with the place and the pin of the old one. If you type in the old tab during the rename, it stays open.
- Move to Trash asks first, and says so if there are unsaved edits.
- “Open beside” opens the file beside the terminal. You can also start a terminal in the folder, copy the path or show it in Finder.

Files on another machine offer only the actions that change nothing.

Drag a file or folder into a terminal to type its path. Start to type, or click “Filter files” at the top, to filter the rows of the open projects and folders. If none of them has your words, “Go to file…” looks for the same words in all files of the project. “Close all folders” is at the top too, and also closes the projects. A folder that has only one folder shares its row with it, as in `src/main/java`.

“Show open file in Explorer” at the top or in the command palette, or “Show in Explorer” in the menu of a tab goes to the row of the shown file.

## See which agent changes a file

“Changing now” is at the top of the Explorer while an agent changes files. It has the files that a working Claude Code or Codex session on this computer edited in the last five minutes, each with its project and its age. Point at a row to see the session, and click it for a preview. If there are more than three, “and 2 more files” shows the rest. In the tree, such a file has the logo of the tool.

If two sessions edit the same file, it comes first and says “2 sessions”. Stop one of them, or give it a worktree of its own, before one writes over the work of the other.

The list has the edits that the record of a session names. It does not have a file that only a command changed, such as a formatter. Claude Code often edits with commands, so many of its edits do not show here. Workbench reads these records every 10 seconds, and only while the Explorer is on screen. It reads them as Checks does and [saves the same](checks.md#saved-data-and-privacy).

## Edit and save

Press `Cmd S` or choose Save. A dot on the tab marks unsaved edits, and it is red after a save that failed. `Cmd Option S` saves all open files. What you must know of the file, such as a change on disk, is above its text.

The switch “Auto save” in the bar below the text saves the edits of all files one second after you stop typing. It is off until you choose it. It does not write over newer text on disk, a read-only file or a file that was deleted.

`Ctrl G` goes to a line. For Markdown, Preview or `Cmd Shift V` shows the text as it reads. The command palette has “Save”, “Go to line…” and “Preview Markdown” too, for the file that shows. A file that you open again shows the place where you left it.

- Unsaved edits stay when you close the tab or quit Herdr, and return when you open the file again. Choose “Discard my edits” to load the text on disk. Herdr keeps them as plain text in `~/.config/herdr-app/data/workbench-editor/` until you save or discard them.
- If another program changes the file, a tab without edits loads the new text. A tab with edits offers “Discard my edits”, which loads the text on disk, and “Overwrite…”, which asks first and then replaces it with yours. `Cmd Z` brings back the edits that you discarded.
- If another program deletes the file, its text stays in the tab. Save creates the file again.
- A save also replaces a file that is marked read-only. Herdr warns you when you start to edit one.

### Limits

- Herdr opens and saves UTF-8 text up to 1 MiB.
- Files on another machine are read-only.
- A file that the editor cannot show, such as an image, offers “Reveal in Finder” and “Copy path”.
- A text over 20,000 characters has no syntax colors, because coloring a long text makes typing slow.

## The look of VS Code

The window has the shapes, sizes and colors of VS Code, with its themes Dark 2026 and Light 2026. Choose “dark-2026” or “light-2026” in Settings > Look. For the font of the system, add `"ui_font": ".SystemUIFont"` to `~/.config/herdr-app/settings.json`. A color that you set yourself, such as the accent, stays. The file icons are the defaults of VS Code.

The text of an open file has the size of the terminal, which Herdr sets in Settings > Look. For the 12 px that VS Code has on macOS, add `"font": "Menlo", "font_size": 12` to `~/.config/herdr-app/settings.json`. This changes the terminals and diffs too. To change only open files, choose “Editor text” in Settings > Look. The zoom of the window applies to it too. Long lines wrap in Markdown and not in other files.

In an open file, as in VS Code, the file's name picks the language, such as TypeScript, Python or Rust. If the name says nothing, the first line can pick it, such as `#!/bin/bash`. The colors are those of VS Code's themes Dark 2026 and Light 2026. Herdr colors fewer kinds of words than VS Code, so you can see these differences.

- Quotes, the marks of comments, HTML tags and some names have the color of plain text. JSON and YAML keys have the color of strings.
- Herdr has no grammar for TypeScript, TOML, Swift, Dart, SCSS and Dockerfiles. They use the closest one, so some words stay plain. In TypeScript and React files, an apostrophe or a backtick inside text or a regular expression can color what follows it as a string.
- Languages without a close grammar, such as PowerShell, have no syntax colors.
- Herdr cannot highlight the current line or the same words, and has no minimap.
- An open file keeps its colors when you switch between a dark and a light theme. Close it and open it again.

| Letter | State                                                 |
| ------ | ----------------------------------------------------- |
| M      | Modified                                              |
| A      | Added                                                 |
| U      | Untracked, in the same green as Added                 |
| D      | Deleted. The name is struck through and does not open |
| !      | Conflicted, in the same red as Deleted                |

The Git panel uses the same letters and colors. If `git status` fails, both say so. In the Explorer, the project then has a row “Git status failed”. A folder whose repository Git cannot open at all, for example because of a broken `.git/config`, looks like one without a repository. In the Explorer, names that Git ignores are gray.

A folder shows the letter of its most important change, and the name of a project has its color. Conflicts take priority over modifications, then added or untracked files. As in VS Code, a deleted file does not color its folder.

A folder shows up to 500 entries, and a project up to 5,000. A folder with more than 500 does not show its deleted files.

## Use the keyboard

Press `Cmd Option ←` in the pane beside the sidebar to go to the list, and `Cmd Option →` to go back. In the list, use these keys.

| Key                                       | Action                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| `↑`, `↓`, Page Up, Page Down, Home or End | Move in the list                                         |
| `→`                                       | Open the project or folder, then go to its first row     |
| `←`                                       | Close it, or go to the folder or project that holds the row |
| Enter                                     | Open the file and keep its tab, or open or close the folder |
| Space                                     | Open the file as a preview, or open or close the folder  |
| `Cmd Enter`                               | Open the file beside the terminal                        |
| `Shift F10`                               | Open the menu of the row                                 |
| Any letter                                | Filter the rows. Escape clears the filter                |
