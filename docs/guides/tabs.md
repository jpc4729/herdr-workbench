# Tabs, search and keys

Most of these actions are also in the command palette (`Cmd Shift P`), under “Tab:”, “File:” and “Keys:”.

## Tabs

A tab shows a gray note when its name is not enough: the folder of a file or terminal with the same name as another, the position of a terminal that shares its folder too, or “preview” for a file that the [next one replaces](../files.md#open-a-file). Rename a tab to give it a name of your own. A tab that opened with a file, a diff or a note loses that name when you close it and a terminal stays. Point at a tab for its whole name, its folder and its state, such as “Needs you”.

A dot stands for edits that are not on disk. It is red after a save that failed. The name of a file that was deleted on disk is struck out.

If the row has no room for all tabs, a number at its end says how many more there are. Click it for their list.

Right-click a tab for its menu, or choose “Tab: Show menu of this tab”.

- Close the tab, the others, those to the right, the files without unsaved edits, or all tabs. A middle-click also closes a tab.
- Pin a tab to keep it at the left. The actions that close many tabs skip it. It has no ×, and “Close” in its menu is off until you unpin it.
- Show a file in all spaces, or only in this one. See [Keep a file in all spaces](#keep-a-file-in-all-spaces).
- `Cmd`-click tabs to mark several, or `Shift`-click for a range. The menu then acts on all of them.
- Rename the tab. The file in it keeps its name.
- Open a new terminal, or reopen the closed tab.
- Copy the path, or show the file in Finder. For a terminal, this is its folder.
- Split the tab, or join it with the tab beside it. “Move to its own tab” in the menu of a terminal takes a pane out of a split.

“Tab: New tab…” opens the menu of the `+` button, which starts a terminal, an agent or a worktree.

To use the row with the keyboard, press `Cmd Option ↑` in the pane below it. `←`, `→`, `Home` and `End` go over the tabs, `Enter` shows one, `Shift F10` opens its menu, `Tab` goes on to the buttons, and `Escape` goes back to the pane.

Workbench asks before a close that stops a program in a shell, or an agent that works, waits or has not reported its state. The close of one tab with an idle agent does not ask. “Resume a session…” can [reopen it](../sessions.md#start-or-resume) if it is Claude Code, Codex or Antigravity. Unsaved edits of a file always [stay](../files.md#edit-and-save).

This holds for the menus, a click on ×, also the one at the top of a pane, and a middle-click. These also leave a pinned tab open. As shipped, `Cmd W` and `Cmd Shift W` are Herdr’s own keys, which close without this question. `Cmd W` closes a pinned tab too, and so does `Cmd Shift W` if the tab has one pane. To get the question there too, choose “Keys: Ask before ⌘W stops work…” in the command palette, or [use all the keys of VS Code](#use-the-keys-of-vs-code).

This command asks, then sets only these two keys and `Cmd Shift T`, which reopens a closed tab. It follows the [same rules](#use-the-keys-of-vs-code) for `keys.json` and for your own keys, and keeps the earlier file in `keys.json.before-ask`. While `Cmd W` is still Herdr’s own key and the tab that shows is pinned or has work that would stop, a notice offers this. It shows at most three times in all, and not again after you open the question.

With these keys on, close Settings or the command palette with Escape and not with `Cmd W`, which goes to the tab behind them.

These always close without the question of Workbench: “Close tab” and “Close pane” in the command palette and in the menu bar of macOS, and the keys in other layouts.

After a close, the tab that you used before shows. “Reopen closed tab” brings back the last file, a terminal in the same folder, or the agent session. A session needs some seconds until it is saved, and one on another machine does not come back from here. A program that ran in the terminal does not start again.

“Focus mode: Hide or show sidebar and panel” hides both, and shows them again.

Each space remembers its open panels. If the Git button beside the tabs is hidden, choose “Workbench: Show the Git button” in the command palette.

## Keep a file in all spaces

Right-click the tab of a file and choose “Show in all spaces”, or choose “Tab: Show file in all spaces, or only here” in the command palette. The file then stands in the row of tabs of each space, after its other tabs, also after a restart. The icon of Spaces marks it.

Click it in another space to open it there. You stay in that space, and the panels stay with its session. The file has one tab, which comes to you from the space where it was, with its cursor, its pin, its Markdown preview and your unsaved edits. Only `Cmd Z` does not go back to edits from before. “Go to file, tab or text” and the Explorer also bring it to you.

- Its × closes it in all spaces. If its tab is the only one of another space, it stays open there, so that the space does not close. The actions that close many tabs leave it open, also beside a terminal.
- If you close its space, the file stays in the others.
- “Show only in this space” in its menu makes it an ordinary tab again. In another space, this is “Show only in its space”.
- If the file was deleted on disk, its text could not be saved or its machine does not answer, a click goes to the space with its tab, because only that tab has the text.
- If it is the only tab of its space when it leaves, that space gets a new terminal, so that it stays open.
- `Ctrl Tab` and the other keys that go through the tabs skip it until it is in your space. Terminals, agents and diffs stay in their space.

## Use a narrow window

The tab that shows keeps at least 320 px. If the sidebar and a panel leave it less, the panel gets narrower, and then the one of the two that you opened first closes. It comes back when the window is wide enough again, unless you opened or closed one of them since.

## Find a file, a tab or text

Choose “Go to file, tab or text” in the bar at the left edge or in the command palette, and type a part of the name. The list has the files of the repository of your terminal, and the open tabs and agents of all spaces. Before you type, it shows the open tabs, the last used first. It leaves out what Git ignores.

| Type            | To find                                  |
| --------------- | ---------------------------------------- |
| `tabs main`     | Names with both words, in any order      |
| `main.ts:12:5`  | The file, at line 12 and column 5        |
| `%connect(`     | This text in the files, not as a pattern |

Text with only small letters also finds capitals. Enter opens the file as a [preview](../files.md#open-a-file), and `Cmd Enter` opens it beside the terminal. A text search shows up to 500 lines, and up to 100 of one file.

The list ends after 6 MB of names, which is about 100,000 files, and then says so. In a very long line, the cursor can stand a little after the text that you looked for.

The search needs `rg`, on the machine of the terminal. It does not search your home folder or the folders above it.

## Use the keys of VS Code

Choose “Keys: Use VS Code keys…” in the command palette. Workbench asks, then adds these keys to `~/.config/herdr-app/keys.json`. They hold while the layout of Workbench shows.

| Key                                             | Action                                         |
| ----------------------------------------------- | ---------------------------------------------- |
| `Cmd P`, `Cmd Shift F`                          | Go to file, find text in files                 |
| `Cmd W`, `Cmd Shift W`                          | Close the tab, close the pane                  |
| `Cmd Option T`, `Cmd K` `U`, `Cmd K` `W`        | Close the others, the saved files, all tabs    |
| `Cmd Shift T`                                   | Reopen the closed tab                          |
| `Cmd K` `Enter`, `Cmd K` `Shift Enter`          | Keep the preview open, pin the tab             |
| `Ctrl Tab`, `Ctrl Shift Tab`                    | Go through the tabs in the order of last use   |
| `Cmd K` `←`, `Cmd K` `→`                        | Go back, go forward                            |
| `Cmd K` `Cmd Shift ←`, `Cmd K` `Cmd Shift →`    | Move the tab                                   |
| `Cmd \`, `Cmd K` `Z`                            | Split right, focus mode                        |
| `Cmd Option S`                                  | Save all files                                 |
| `Cmd Shift E`, `Ctrl Shift G`                   | Show the Explorer, show Git                    |

Back and forward are not `Ctrl -` and `Ctrl Shift -`, because these undo in a shell and in agents.

A key that you changed stays as it is, and the question names it. So does a key of two steps that a new key would hide. After this, `keys.json` is yours: a new version of Herdr does not add its new default keys to it. The earlier file stays in `keys.json.before-vscode`, with a number at the end if that name is taken. To go back, copy it over `keys.json`.

## Show the text of a terminal after a restart

If a restart of the Mac ends a session, Herdr can show its last screen above the new one. This is off. To turn it on, put this line at the top of `~/.config/herdr-core/config.toml`, above the first `[` line:

```toml
restore_screen = true
```

Herdr then saves the screens on disk, and a screen can show a password or a key. An agent that reads the terminal also gets this text. Remove the line to turn it off.
