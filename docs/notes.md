# Notes and Stickies

Notes are Markdown files. Stickies are short texts that stay over the terminal. Both are on this Mac only and outside Git.

## Notes

Choose Notes in the rail at the right edge of the window, or “Notes” in the command palette (`Cmd Shift P`). A list opens with “New note” first. Press Enter to open a new note in its own tab, and type.

- The first character creates the file in `<root>/herdr-app/notes`, with the date and time as its name. A note with no text makes no file.
- Notes save by themselves about half a second after you stop typing. A note that is marked read-only waits for Save.
- The tab shows the first line of the note, unless you rename the tab.
- Long lines wrap, and Markdown has colors.

To open an earlier note, choose it in the same list. Below “New note” are the Markdown files in `<root>/herdr-app/notes`, newest first, with a search field above. A new note that could not save, as on a full disk, comes before them and says “not saved”. You can also open, move or delete the files with any other program.

If another program changes a note while you edit it, the tab offers the same choice as [other files](files.md#edit-and-save). Choose Reload or Overwrite. If you delete or rename the file while its tab is open, the next edit in that tab creates a file with the old name again.

## Stickies

Choose Stickies in the rail to show or hide the stack at the top right of the terminal. It has the same cards in every space, folder and tab.

- Click `+` and type.
- Click `×` to delete a card. Undo brings it back with its text, color and place.

Edits save as you type. If you see “Not saved”, click Retry before you quit. If two windows change the same card, Stickies keeps both texts, one of them as a separate card.

## Notes and stickies from earlier versions

The first start after the update copies your earlier text and leaves the originals unchanged.

1. It copies the whole data folder to `<root>/herdr-app/notes-backup/`. If that fails, it copies nothing else and tells you.
2. Each earlier note with text, also a repository, worktree or draft note, becomes a file in `<root>/herdr-app/notes`. It never overwrites a file.
3. The stickies of all earlier stacks go into the one stack. The title becomes the first line.

If you delete a copied note or sticky, it does not come back. The originals stay in `<root>/herdr-app/data/workbench-notes/`.
