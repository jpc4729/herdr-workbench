# Notes and Stickies

Notes are Markdown files. Stickies are short texts that stay over the terminal. Both are on this Mac only and outside Git.

## Notes

Choose Notes in the rail at the right edge of the window, or “Notes: New or recent…” in the command palette (`Cmd Shift P`). A list opens with “New note” first. Press Enter to open a new note in its own tab, and type.

- The first character creates the file in `~/.config/herdr-app/notes`, with the date and time as its name. A new note has no file until you type.
- Preview, or `Cmd Shift V`, shows the Markdown as it reads.
- Notes save by themselves about half a second after a change, also while you type. A note that is marked read-only waits for Save.
- The tab shows the first line of the note, unless you rename the tab.
- Long lines wrap, and Markdown has colors.

To open an earlier note, choose it in the same list. Below “New note” are the Markdown files in `~/.config/herdr-app/notes`, newest first, with a search field above. A new note that could not save, as on a full disk, comes before them and says “not saved”. You can also open, move or delete the files with any other program.

Rest the pointer on a note to see its full title and the name of its file. On macOS, the note under the pointer and the chosen one have a button that moves the note to the Trash. From the keyboard, choose the note with the arrow keys, press Tab, then Enter. Workbench asks first and closes the tab of the note. A tab with unsaved edits stays open.

If another program changes a note while you edit it, the tab offers the same choice as [other files](files.md#edit-and-save). Choose “Discard my edits” or “Overwrite…”. If you delete or rename the file while its tab is open, the next edit in that tab creates a file with the old name again.

## Stickies

Choose Stickies in the rail, or “Stickies: Show or hide” in the command palette, to show or hide the stack at the top right of the terminal. It has the same cards in every space, folder and tab.

- Click `+` and type. Or choose “Stickies: New sticky” in the command palette, which also shows the stack.
- Rest the pointer on a card and click the trash button to delete it. Undo brings it back with its text, color and place.
- Drag a free side of the stack, or the corner between them, to make it wider or higher. By default these are the left side and the bottom. In a higher stack, a long card shows more of its text. Double-click a side or the corner to go back to the automatic size. From the keyboard, press Tab until the corner has the focus, then use the arrow keys, or Enter for the automatic size. All windows use the same size, and a small window shows as much as fits.

Edits save as you type. If you see “Not saved” or “Not deleted”, click “Try again” before you quit. If two windows change the same card, Stickies keeps both texts, one of them as a separate card.
