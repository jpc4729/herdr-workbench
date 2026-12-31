# Code conventions

- **Layout.** Start at the consumer. A mod lives in `herdr-app/mods/<name>/`, with the [roles below](#the-folders-of-a-mod), and a skill in `skills/<name>/`.
- **Names.** Use lowercase words with hyphens for commands, folders and scripts. Use underscores for Rust and importable Python modules so their names work in imports. Name files and values for things, functions for actions and predicates for questions. Use `camelCase` in JavaScript and `snake_case` in Rust, Python and shell. Use `PascalCase` for types and `UPPER_SNAKE_CASE` for constants. Include the unit in a duration or size when it would be unclear.
- **Inside a module.** Give the contract first if the name leaves a doubt, then imports, constants and types, the public operations and their helpers. Keep dependent declarations in execution order. Put script invocation last. Keep state and its cleanup together so the owner is clear.
- **Boundaries.** Import from the defining module. Use explicit relative paths with extensions in JavaScript, named exports and the narrowest useful visibility. Share a helper only between real callers. Mods share through `herdr-app/shared/<subject>/` because Herdr installs each mod separately. Keep common primitives at the root of `shared/`.
- **Inputs and failures.** Read configuration and apply defaults once at the owning boundary. Pass values to the code that uses them. Keep the cause of a failure until the caller can act on it. Use native errors or Rust `Result` internally. Format once at the command or view, using `shared/errors.js` in mods. Keep empty results distinct from failures.
- **Tests.** Mirror the subject below `tests/` or `workbench-cli/tests/`. Name a suite for the entry point or behavior it exercises. Put fixtures in the nearest `support/`. Use private temporary paths, exercise the public operation and check its effect. Wait for a condition with a deadline when timing matters.

## The folders of a mod

Every mod has the same places, and the job of a file decides its place. Ask these questions in this order. The first yes gives the place. When two parts of a file get different answers, split the file.

| | Question | Place | It may | It never |
| --- | --- | --- | --- | --- |
| 1 | Does Herdr open it? | `main.js`, `link.js` | Make the state, take keys and commands, and put the parts in the window | Starts a program or reads a file |
| 2 | Is it a program, not JavaScript? | `scripts/` | Do what JavaScript cannot do in Herdr | Is imported by JavaScript |
| 3 | Does it build what the window shows: elements, or a menu whose rows run commands? | `view/` | Keep a scroll position, a focus or an open menu, read what Herdr has in memory, and send a command with `run` | Waits, writes to `shared`, takes commands or imports `data/` |
| 4 | Does it start a program, or use a file, a watcher or the network itself? An `exec` that it gets counts. | `data/` | Keep answers, with a limit and a rule that ends them | Knows what the user chose, asks or notifies |
| 5 | Does it keep something that changes, or use Herdr in another way? | `state/` | Keep what the user chose and what runs, do what they ask, wait for `data/`, and clean up | Draws, or starts a program itself |
| 6 | None of these | `model.js` or `model/` | Decide: values in, values out. The text of a command and the reading of its output are here. | Imports Herdr |

`data/` returns values, or an error with its cause. It does not set the fields of its caller.

Imports go one way. `main.js` uses all places. `view/` uses `state/` and `model`. `state/` uses `data/` and `model`. `data/` uses `model`. Nothing imports `main.js`, not even for a type.

**Features.** A feature is a part that the user can name and that has two or more roles of its own, such as `history/`. It has the same role folders inside, but no `scripts/` and no other feature. What two features need goes in the role folders of the mod. A small mod has only the places that it needs.

**Scripts.** A file directly in `scripts/` is a program. A folder in `scripts/` holds its modules, and nothing starts them.

- Start Python with `python3 -ISB`. The program adds its own folder to `sys.path` in one line, and imports a module only on the path that needs it. The names of the modules hide none of the standard library.
- A program gets each data folder as an argument. Only a program that also starts without a window, such as `session.py`, finds its app from its own path, in one function. It never uses the environment or the current folder for that, because a terminal can inherit those of another Workbench.
- One script has one copy, in the mod that owns it. Other mods and the skills start it by path, with JSON between them. If it is missing, the feature hides.

**`shared/`** is grouped by subject, because its readers look for a subject. The questions still hold for each file: one file has one role, and only `ui/` draws. Values and keys are not in a file that also acts.

The reasons:

- **The first yes answers where a file is.** You do not need to know the mod.
- **What a mod starts, and how often, is in one folder.** Look in `data/` for a program that runs too much, and in `view/` for a slow draw.
- **Decisions are tested with plain values.** `model` needs no fake window.
- **State has an owner.** One file in `state/` says what is kept, who changes it and when it ends.

A mod is not complete alone: the installer adds what it uses from `shared/`, and some mods need Accounts. `tests/herdr-app/structure.mjs` checks these places. A mod with a `LICENSE` started as a copy of one of Herdr's own. It keeps the license and the header, and follows the same places.

## Where the host sets the rules

- Herdr discovers `mod.json`, the default view in `main.js` and Editor's `link.js`. Keep host method names, wire keys, storage keys and provider fields unchanged so existing data and callers work. Upstream mods with a license keep their attribution. Icon and logo filenames, generated theme data, screenshots and the role templates are flat lookup tables.
- Cargo keeps binary names in `src/bin/`. For `job.rs`, put child modules in `job/`. Private tests stay with the module or in its `tests.rs`. Each integration target starts at `tests/<target>/main.rs` so Cargo builds one executable for the suite.
- The installer flattens helpers into `bin/`. Direct launcher entry points stay at the root of `helpers/` so a source build can find them. Skills keep their required `SKILL.md`, `agents/`, `references/` and `scripts/` names. A script copied and run alone with `python3 -I`, such as `herd.py`, keeps its private helpers in the same file.
- Whole-mod tests use `main.mjs`. Cross-mod hosts live in `tests/herdr-app/support/hosts/`. Installer, package, layout, export and type checks cover several modules and live at their common boundary. The performance harness keeps timed events because the timing is the input.
- Published window references stay at the root of `docs/` so links from existing installations and companion repositories keep working. Setup details go in `setup/`, task guides in `guides/` and README pictures in `images/`.
