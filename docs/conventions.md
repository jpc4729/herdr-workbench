# Code conventions

- **Layout.** A mod lives in `herdr-app/mods/<name>/`, with the [roles below](#the-folders-of-a-mod), and a skill in `skills/<name>/`.
- **Names.** Use lowercase words with hyphens for commands, folders and files, and underscores for a Python module, which an import needs. Name files and values for things, functions for actions and predicates for questions. Use `camelCase` in JavaScript, `snake_case` in Python and shell, `PascalCase` for types and `UPPER_SNAKE_CASE` for constants. Include the unit in a duration or size when it would be unclear.
- **Inside a module.** Give the contract first if the name leaves a doubt, then imports, constants and types, the public operations and their helpers. Keep dependent declarations in execution order. Put script invocation last.
- **Boundaries.** Import from the defining module. Use explicit relative paths with extensions in JavaScript, named exports and the narrowest useful visibility. Share a helper only between real callers.
- **Inputs and failures.** Read configuration and apply defaults once at the owning boundary. Pass values to the code that uses them. Keep the cause of a failure until the caller can act on it. Use native errors internally. Format once at the command or view, using `shared/errors.js` in mods. Keep empty results distinct from failures.
- **Tests.** Mirror the subject below `tests/`. Name a suite for the entry point or behavior it exercises. Put fixtures in the nearest `support/`. Use private temporary paths, exercise the public operation and check its effect.

## The folders of a mod

Every mod has the same places, and the job of a file decides its place, so you find it without knowing the mod. Ask these questions in this order. The first yes gives the place. When two jobs of a file get different answers, split the file. A private helper of a few lines stays with its only user.

| | Question | Place | It may | It never |
| --- | --- | --- | --- | --- |
| 1 | Does Herdr open it? | `main.js`, `link.js` | Make the state, take keys and commands, and put the parts in the window | Starts a program, reads a file, or keeps anything but the keyboard, what is open and a measured size |
| 2 | Is it a program, not JavaScript? | `scripts/` | Do what JavaScript cannot do in Herdr | Is imported by JavaScript |
| 3 | Does it build what the window shows: elements, or a menu whose rows run commands? | `view/` | Keep a scroll position, a focus or an open menu, read what Herdr has in memory, and send a command with `run` or a function of `shared/`. In a feature, one file makes the state and takes the keys, and the commands that `main.js` passes to it, as `main.js` does for the mod | Waits, writes to `shared`, sets a field of `state/`, takes other commands or imports `data/` |
| 4 | Does it start a program, or use a file, a watcher or the network itself? An `exec` that it gets counts. `shared` and `localStorage` do not: they are memory. | `data/` | Keep answers, with a limit and a rule that ends them | Knows what the user chose, asks or notifies |
| 5 | Does it keep something that changes, or use Herdr in another way? | `state/` | Keep what the user chose and what runs, do what they ask, wait for `data/`, and clean up | Draws, or starts a program itself. A command in a terminal that Herdr opens is no such start |
| 6 | None of these | `model.js` or `model/` | Decide: values in, values out. If the output of a command needs more than a split or a trim, its text and the reading are here together. A command that only answers yes or no stays in `data/` | Needs Herdr, also not through `shared/` |

`data/` returns values, or an error with its cause.

Only the file of a state class sets its fields. It gets a function for each thing that it must tell, never the view. Its `close()` ends only what Herdr does not: it stops a program, saves a draft or leaves what goes on without it. Herdr frees the handles and fields of a closed view, and ends its tasks, waits and timers.

Imports go one way. `main.js` uses all places. `view/` uses `state/` and `model`. `state/` uses `data/` and `model`. `data/` uses `model`. Nothing imports `main.js`, not even for a type.

**The same names.** A subject has the same file name in each role, such as `pull.js` in `data/`, `state/` and `view/`. In every mod, `rows` has the lines of a list, `menu` a menu, `parts` what the views draw with, `actions` what the user can do, `words` the texts, and `git` the calls of Git. The function `nothing`, in `view/` or `model`, says why nothing shows.

**Features.** A subject with two or more roles, of which one needs a second file, gets its own folder, such as `history/`. It has the same role folders inside, but no `scripts/`. It can use the `state/` and `model` of another feature, in one direction. What has no clear owner goes in the role folders of the mod. A mod has only the places that it needs.

**Scripts.** A file in `scripts/` is a program. A folder there holds its modules, which nothing starts, and its `__init__.py` names each one.

- Start Python with `/usr/bin/python3 -ISB`, because another `python3` on the PATH can be a slow shim. The program adds its own folder to `sys.path`, calls `use_bytecode()` and imports a module only on the path that needs it. The names of the modules hide none of the standard library.
- `scripts/workbench/` of the Accounts mod owns the place of Workbench, the checks of private files and the accounts. A program of another mod finds that folder from its own path, as `connections.py` does, and says so if it is missing. It never uses the environment or the current folder for that, because a terminal can inherit those of another Workbench.
- One script has one copy, in the mod that owns it. Each mod starts it with `runScript` of `shared/scripts.js`, with JSON between them. A skill can import its modules. If it is missing, the feature hides.

**`shared/`** has what two or more mods need, because Herdr installs each mod separately. It is grouped by subject, because its readers look for a subject, with the common primitives at its root. The questions still hold: one file has one role. The subjects import each other in one direction: `ui/`, `window/`, `git/`, `sessions/`, then the others.

The reasons:

- **What a mod starts is in `data/`.** How often is with the timer that asks. Look for a slow draw in `view/`.
- **Decisions are tested with plain values.** `model` needs no fake window.
- **State has an owner.** One file in `state/` says what is kept, who changes it and when it ends.

`tests/herdr-app/structure.mjs` checks the folders, the imports and the calls. You check the names and what a file keeps. A mod with a `LICENSE` started as a copy of one of Herdr's own, so it keeps the license and the header.

## Where the host sets the rules

- Herdr discovers `mod.json`, the default view in `main.js` and Editor's `link.js`. Keep host method names, wire keys, storage keys and provider fields unchanged so existing data and callers work. Icons, logos, generated theme data, screenshots and role templates stay in flat folders.
- Skills keep their required `SKILL.md`, `agents/`, `references/` and `scripts/` names. Their programs follow the rule for scripts, without `use_bytecode()`.
- Whole-mod tests use `main.mjs`. Cross-mod hosts live in `tests/herdr-app/support/hosts/`. The performance harness keeps timed events because the timing is the input.
- Published window references stay at the root of `docs/` so that links from other repositories keep working.
