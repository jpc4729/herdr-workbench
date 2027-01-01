---
name: dev-sandbox
description: "Run the project with its own ports and test data, beside other sessions. Use when you must run an app that opens a port or uses a database. Not when tests or reading the code are enough."
argument-hint: "[part or change to run]"
---

Start only the parts that the task needs: a change to an API needs no frontend. CPU and RAM are very scarce, and the dev server of a frontend alone can take 2 GB.
Other worktrees and sessions can run this project now. Never use, change or stop what they run. Only exception: if your brief gives you the address of a test sandbox, you can use it and change its test data. Never stop or restart it. For a try that needs that, start your own.

# Find

1. Find the start commands: the recipe from `/usr/bin/python3 -ISB <the folder beside this skill's folder>/verify-recipe/scripts/recipe.py show`, with the full path and run from the project's folder, then a skill of the repo, its docs, scripts and compose file. They often name default ports and a shared dev database. Keep the commands and replace those.
2. List what a second copy would share: ports, databases, caches, queues, container and volume names, `*.localhost` names, and build folders if another session runs this same checkout.
3. List the variables that the parts read. Show only the names in a real `.env`, never the values.
4. Look for what a new worktree lacks: packages, and code that a build step generates.

# Isolate

- **Folder:** `scratch dev-sandbox` prints a new one. Put data, logs and process IDs there.
- **Ports:** never use a default port, also if it is free now. Just before each start, get a free one: `python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'`. If the start says that it is taken, get another. Listen on `127.0.0.1`, if needed with a preload file in the folder, and point each part at the ports of this sandbox.
- **Data:** use the first that the project supports: a file or embedded database, a server program that is installed here in the version of the project, with its data in the folder, then one container for each service. A new database in a server that others use is not isolated.
- **Containers:** use an image that is already here, with `docker run -d --rm --name <name of the folder>-<service> --memory <limit> -p 127.0.0.1::<port>`, and no named volume. `docker compose -p` does not change a `container_name`, a fixed port or an external volume.
- **Credentials:** start each command, also migrations and seeds, with `env -i` and only the variables that it needs, with local or dummy values. Set `HOME` to the folder to hide cloud logins, and use the real path of a tool, in the version of the project, if a version manager starts it. Many tools still load `.env` by themselves: turn that off with a flag, such as `bun --no-env-file`, or set each name in it to a local or dummy value.
- **Test data:** use the migrations and dev seeds of the repo, never a copy of production. Before you run them, check that the database address is the one of this sandbox. If a safety check refuses that address, never edit or trick it: add only the rows that you need through the app's own code, and report it.

# Run

1. Start each server with its log in the folder and in its own process group, so that its children stop with it: `bash -c 'set -m; nohup <command> > <folder>/api.log 2>&1 < /dev/null & echo $! > <folder>/api.pid'`. Keep `bash -c`, because `set -m` fails in zsh. Prefer one process without watch mode, unless you will edit.
2. Wait for a real answer of each part, not for a time: a query over the port of the database before the migrations, then a health address that reads the database. Check with `lsof -nP -iTCP:<port> -sTCP:LISTEN` that your process gives it.
3. Use a separate browser session for each sandbox, because all ports of `localhost` share cookies.

# Stop

Stop it after the last check in a row, also after an error. If the user wants to use it, give the address and how to stop it instead.
If a `reviewer` runs next, give it the address and do not use it meanwhile. Restart it after an edit.

1. For each saved ID, check with `ps` that it is still your process, then `kill -- -<ID>`. `docker stop` only your containers, by name. Never use `pkill`, `killall`, `docker compose down` or `prune`.
2. Check that your ports are free and your containers are gone. Then delete the folder by its full path, and from the checkout only files that you know this run made. Leave and name the rest.
