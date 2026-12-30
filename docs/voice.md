# Talk to an agent

Voice writes what you say into the input box of Claude Code, Codex, Antigravity, Grok or any other program in a terminal. It needs macOS 27 or later.

1. Choose “Hold ⌃Space to talk…” in the command palette (`Cmd Shift P`). You do this once. Workbench asks, then adds the key to `keys.json` by the [same rules](tabs.md#use-the-keys-of-vs-code) as for other keys, and keeps the earlier file in `keys.json.before-voice`.
2. Click in the terminal of the agent. Hold `Ctrl Space` and talk. A card at the bottom of the window shows your words while you say them.
3. Release the key. Your words go into the input box. Read them, then press Enter yourself.

The first time, macOS asks if Herdr can use the microphone, and Workbench needs some seconds to build the program that listens. For this it needs the developer tools of Xcode for macOS 27.

- A short press of `Ctrl Space` keeps the card open without the hold. So does a click on the microphone in the rail, or “Talk to the agent” in the command palette. Press Enter or `Ctrl Space`, or click the microphone, to paste.
- Escape closes the card and drops the words.
- If you click in a terminal while the card listens, click the card before you press Enter or Escape, or press `Ctrl Space`. If you go to another app while you hold the key, the recording ends and pastes.
- A recording ends after 5 minutes and then pastes what it has.
- If macOS has more than one of your languages, the card has a button such as “EN”. It starts again in your next language, and Voice keeps that choice. The list comes from System Settings > General > Language & Region. macOS downloads the model of a language the first time.

The words go to the terminal that you used last before you talked, also if you go to another one meanwhile. If Herdr shows that this agent needs you, such as for a permission, Voice does not paste, because the text could choose an answer. Not each tool tells Herdr this, so look at the terminal first. Your words then stay on the clipboard and a message says so.

## Why not Space alone

Claude Code can use Space alone because it reads each key itself. In Herdr, a key belongs either to the terminal or to a command. With Space as a command, each space that you type in a terminal would go through Voice first.

If `Ctrl Space` changes your keyboard language, turn that off in System Settings > Keyboard > Keyboard Shortcuts > Input Sources, or give `workbench-notes.voice` another key in `keys.json`. The key must contain Space, because the card waits for the release of Space.

## Privacy

macOS turns the sound into text on your Mac. No sound and no text goes to a server, and Voice needs no account and no quota. It saves no sound. To paste, it puts the text on the clipboard for a moment and then gives back what was there, also a picture. Programs that keep a history of the clipboard can see the text. It is marked as temporary, which most of them respect.
