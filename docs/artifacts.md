# Artifacts

An artifact is a document that the agent wrote for you: text, tables, diagrams, screenshots and video. It opens at the right of its Claude Code or Codex session and continues the terminal, with the same font, size and colors.

Choose Artifacts, the first button in the rail at the right edge of the window, or “Artifacts: Show or hide” in the command palette (`Cmd Shift P`). The button opens and closes the pane. The pane never opens by itself and takes the keyboard only when you open it.

## Get one

Ask in the session, such as “make an artifact of the new flow”. The agent can also make one when a document helps more than text in the terminal. It uses the [`artifact` skill](../skills/artifact/SKILL.md), which each session that you start from Workbench loads. To change an artifact, ask for that in the session too.

When the agent saves the document again, the pane shows the new version in the same place. A session can have more than one: the others are at the bottom of the pane.

## Read it

- Click a picture to open it in its app, and a link to open it in your browser.
- Click a video to play it in the pane, and click again to stop it. It plays without sound, and only while the Herdr window is active. While it plays, “Open in its app” in its corner opens it with sound. A video of more than 60 seconds always opens there.
- `↑`, `↓`, `Page Up`, `Page Down`, `Home` and `End` scroll. `←` and `→` go to another artifact, and Escape goes back to the terminal.
- The “…” button after the title, or a right-click on the page, opens the menu of the artifact.
- The page is a picture, so you cannot select its text. “Copy the text” (`Cmd C`) copies all of it. “Open in the browser” (`Cmd O`) opens the page itself, where you can search and print.

Each tab has one such pane. It follows the last terminal that you used in its tab. After a restart, it starts with the terminal that you opened it for. If you change its width, the zoom, the font or the theme, it draws the page again.

## Limits

- Artifacts need macOS, because its WebKit draws the page.
- They show only for a Claude Code or Codex session on this computer.
- A document has at most 512 KB of text and 40 media files. A picture can have 25 MB, a diagram as svg 256 KB, a video (mp4 or mov) 150 MB and all files together 500 MB.
- While a video plays, the window uses more processor time and up to about 120 MB for its frames.
- There is one style, and no scripts. A page loads nothing from the network.

## Saved data and privacy

Each artifact is a folder in `<root>/herdr-app/data/artifacts/`, outside Git. It holds the page, copies of its media, the drawings for the pane, and the paths, branch, commit and session ID. Only your account can read it, and nothing leaves your computer. To know the session, the pane also uses [the database of Checks](checks.md#saved-data-and-privacy).

When the app is in `~/.config/herdr-app`, it keeps private display copies in `~/.config/herdr-app/workbench-previews/`. If a page fails to load, use “Try again”. Herdr checks the copies against the originals and replaces damaged copies. The links of the previous page stay hidden. The next save or picture load removes copies with no original and those unused for 90 days. You can also move this cache to the Trash with Herdr closed.

A new save replaces the earlier version. Each save also removes artifacts that are older than 90 days, and the oldest ones over 200 artifacts or 500 MB. To remove one sooner, move its folder to the Trash.
