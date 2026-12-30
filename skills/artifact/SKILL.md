---
name: artifact
description: "Make an artifact: a document with diagrams, tables, screenshots or video beside this session. Use on request, or when a structure or a comparison needs more than text. Not for an ordinary edit, status or diff. Main session only."
---

The user opens it with the Artifacts button. It continues the terminal: same font, size and colors, and one style that you cannot change. So your work is the content.
`python3 -I <this skill's folder>/scripts/artifact.py --help` gives the HTML, the diagrams and the two commands. Give the full path of the folder that has this file. The document stays on this computer.
Never include secrets or personal data, also not in a picture or a video.

# Write

Answer first: the result or the decision, then what the user needs to understand or check it. A page or two is enough for most work. Leave out what the terminal already said, your process and anything that only fills space.
Choose the form that is the quickest to read: a sentence for a fact, a table to compare, a diagram for parts and their order, code for code. No heading for one paragraph, and no diagram of a list. In a diagram, say on each arrow what goes along it if that is not clear, and check it against the code.
Show a changed screen with a screenshot, and a movement or a flow of many steps with a short video of less than 60 seconds. For before and after, use the same screen, size and test data. Capture the original before you edit, or run a copy of it outside the checkout.
Say only what you checked. Name what is open or uncertain.

# Save

1. Write the HTML file and its media in a temporary folder, never in the checkout.
2. Draw it with `look`, fix each problem that it names, and read each picture: a diagram without problems can still be wrong or hard to follow.
3. `save` it, and tell the user its title in one line. Do not repeat its content in the terminal.

When the work changes, edit the same file and save it again: the pane shows the new version in the same place. Use another file name only for another subject, and make at most one on your own for a request.
If the script says that it saved nothing, give the content in your answer.
To prove a requirement with evidence, use the claims of the `ship-check` skill.
