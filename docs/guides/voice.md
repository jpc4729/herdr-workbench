# Talk to an agent

Voice writes what you say into the input box of Claude Code, Codex, Antigravity, Grok or any other program in a terminal. It needs macOS 27 or later.

1. Choose “Hold ⌃Space to talk…” in the command palette (`Cmd Shift P`). You do this once. Workbench asks, then adds the key to `keys.json` by the [same rules](tabs.md#use-the-keys-of-vs-code) as for other keys, and keeps the earlier file in `keys.json.before-voice`.
2. Click in the terminal of the agent. Hold `Ctrl Space` and talk. A card at the bottom of the window shows your words while you say them.
3. Release the key. Your words go into the input box. Read them, then press Enter yourself.

If `Ctrl Space` changes your keyboard language, turn that off in System Settings > Keyboard > Keyboard Shortcuts > Input Sources, or give `workbench-notes.voice` another key in `keys.json`. The key must be Space with Control, Option or Shift, because the card waits for the release of Space.

The first time, macOS asks if Herdr can use the microphone, and Workbench needs some seconds to build the program that listens. For this it needs the developer tools of Xcode for macOS 27. It builds the program again after an update of macOS or of that program. If the build fails, update these tools, and see with `xcode-select -p` that macOS uses the new ones. Until the card says “Listening”, it does not hear you.

- A short press of `Ctrl Space` keeps the card open without the hold. So does a click on the microphone in the rail, or “Voice: Talk to the agent” in the command palette. Press Enter or `Ctrl Space`, or click “Paste” or the microphone, to paste. Space alone also does this while the card has the keyboard.
- Escape or “Cancel” closes the card and drops the words. Tab goes to the buttons of the card.
- The card shows the terminal that gets the words after an arrow, such as “→ Fix the login”.
- If you click in a terminal while the card listens, click “Paste” or “Cancel”, or press `Ctrl Space`. If you go to another app while you hold the key, the recording ends and pastes.
- A recording ends after 5 minutes, or when there is no microphone any more. It then pastes what it has and says why it ended.
- If something fails, the card stays open with the reason and with your words so far. Enter or “Copy your words” puts them on the clipboard, and Escape or “Drop words” drops them. If the card has no words yet, “Talk again” starts again. If it heard no words, a message says so.
- If you see “Voice still listens”, the microphone can still be on. Press Enter or Escape again. If the recording ends by itself after that, nothing is pasted, and the card shows your words.
- If macOS has more than one of your languages, the card has a button with the language, such as “English”. Choose another one there before you talk: Voice starts again in it and keeps that choice. After the first word, the button is off, so no words are lost. The list comes from System Settings > General > Language & Region. macOS downloads the model of a language the first time.

The words go to the terminal that you used last before you talked, also if you go to another one meanwhile. If Herdr shows that this agent needs you, such as for a permission, Voice does not paste, because the text could choose an answer. The card says so while you talk. Not each tool tells Herdr this, so look at the terminal first. If Voice does not paste, your words stay on the clipboard, also if the terminal closed or did not take the keyboard, and a message says why. If another program changes the clipboard just before the paste, Voice pastes nothing and the card keeps your words.

## Why not Space alone

Claude Code can use Space alone because it reads each key itself. In Herdr, a key belongs either to the terminal or to a command. With Space as a command, each space that you type in a terminal would go through Voice first.

## Privacy

macOS turns the sound into text on your Mac. No sound and no text goes to a server, and Voice needs no account and no quota. It saves no sound. While you talk, your words are in a temporary file that only your user can read. It is deleted when the card closes, or [after a crash](../setup/storage.md) the next time that you talk, at least an hour later. To paste, it puts the text on the clipboard for a moment and then gives back what was there, also a picture. Programs that keep a history of the clipboard can see the text. It is marked as temporary, which most of them respect, and as only for this Mac, so your other devices do not get it. A password that a password manager put there comes back for this Mac only. Only if you copy your words from a card with a problem, they are an ordinary copy.
