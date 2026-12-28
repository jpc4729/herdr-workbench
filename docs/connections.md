# Connections

Connections shows each MCP server once, with the accounts that have it. It also shows the servers of the repository in the focused terminal, and the services that the repository uses through a CLI. Choose Connections in the rail at the right edge of the window, or “Connections” in the command palette (`Cmd Shift P`).

## The list

- **What needs you** comes first: a service that needs a sign-in or does not connect, with its next step.
- **The table** has one line for each service and one column for each account. The servers of the repository are at the top, with the name of their file. Point at a line to read the state of each account. Click the logo of an account to see only its services.
- **Only in one account:** if three or more services are only in one account, they show as tiles below the table.
- **Used here through a CLI:** Vercel, Sentry, Cloudflare, Supabase and Railway, if the repository has their file, with the linked project and the account of the CLI. Workbench changes nothing here.

| Mark | What it says                                                                   |
| ---- | ------------------------------------------------------------------------------ |
| ●    | On. Workbench does not know if it connects.                                    |
| ✓    | On, and the last check connected                                               |
| ○    | Off, or the tool does not load it yet                                          |
| !    | Needs you                                                                      |
| 2    | The account has it two times, such as from a plugin and from claude.ai         |
| –    | Not added to this account                                                      |
| ?    | Workbench cannot read the file of this account. The reason is above the table. |

Click a service to open its page. It shows each account with its state, its switch and its sign-in. Click an account there to see the file that defines the server, the last check and the other changes. “Good to know” says which changes are not possible, and why. “Not added” starts the form for another account with the name and the address filled in. Press `Esc` to go back.

One service can have a different name in each tool, so Workbench joins the servers of one brand. It keeps them apart if one account or the repository has two of them with different names, such as two projects, or if the brand has several services, such as Google or Cloudflare. Without a known brand, it joins only servers with the same name and the same host or package. The page shows the name of each server that differs from the name of the service.

The list has the plugins of an account too and, for Claude Code, the connectors of claude.ai that it used. The servers of a repository come from `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml`, `.grok/config.toml` and `.agents/mcp_config.json`. For Claude Code, they also come from `.mcp.json` in the folders above it.

Choose the search button, or start to type, to filter the list by a name, an account, an address or a state. In a narrow panel, each line shows only how many accounts have the service on.

## Logos

Each server, service and account shows the logo of its brand. For a server on the internet, only the address counts, so a server that calls itself “sentry” gets no Sentry logo from another address. For a local program, the package counts, and then the name. A connector of claude.ai without its own logo has the one of Claude. A plug means that Workbench does not know the service.

A [check](#checks) also looks for the icon of an unknown service on its website, such as `acme.com` for `mcp.acme.com`, if the server is on. A connector of claude.ai has no address here, so for Superwall and Clinical Trials its name decides: the check asks `superwall.com` or `clinicaltrials.gov`. Workbench sends no sign-in and no other part of the address. It keeps the icon in `herdr-app/data/workbench-connections/` of its folder. Delete a file there to get it again with the next check.

To add a logo, put a square SVG with `width="16"` and `height="16"` in `herdr-app/mods/repo-connections/logos/`, name it in `brands.js` and `herdr-app/package.sh`, and add its source to `LICENSES.md`.

## Checks

The list comes from the files of each tool. To make it, Workbench starts no server and contacts none. It can say that a sign-in is saved, but not that it still works. A server of a repository shows as on only if the tool loads it: Claude Code after you approve the server, Codex and Grok after you trust the folder.

“Check all” runs the check of each tool, in the folder of the terminal, only when you press it. Check on the page of a service does it only for its accounts, but the tool still checks all servers of an account. The accounts of one tool wait for each other, because they can share a sign-in. It also gets missing [icons](#logos). `claude mcp list` and `grok mcp doctor` connect to the servers, and can start a server that is a local program. `codex mcp list` only asks each address about the sign-in. A result shows for 10 minutes, or until the files of the account change. The page of a service keeps the time and the result of the last check until you close the panel. The tools give only names, so if an account has two servers with one name, neither shows a result.

For the services, the panel runs `whoami` or a similar command of each CLI in your home folder, at most every 10 minutes for a repository. In a folder without Git, it looks only at the files of that folder, not at the folders in it.

## Changes

| Tool        | Add                              | Remove | On and off | Sign in | Sign out |
| ----------- | -------------------------------- | ------ | ---------- | ------- | -------- |
| Claude Code | Account, repository, `.mcp.json` | Yes    | `/mcp`     | Yes     | Yes      |
| Codex       | Account                          | Yes    | Yes        | Yes     | Yes      |
| Antigravity | Account                          | Yes    | Yes        | `/mcp`  | `/mcp`   |
| Grok        | Account, `.grok/config.toml`     | Yes    | Yes        | `/mcps` | No       |

`/mcp` and `/mcps` are screens in a session of the tool. It has no command for this that another program can use.

- Workbench runs the `mcp` commands of the tool for the account. Codex has none that turns a server on or off, so Workbench uses the `config/value/write` method of `codex app-server`. After each change, Workbench reads the file again and tells you if nothing changed.
- If a command fails, the panel shows the command but not the message of the tool, which can quote a key from the file. Run the command yourself to read it.
- On macOS, Codex saves a sign-in by the name and address of the server, without the account. So a sign-in or sign-out counts for all your Codex accounts, and the panel says so before a sign-out.
- The tools sign in and out by name only. If an account can load two servers with one name and different addresses, Workbench does not start a sign-in or a sign-out, because the tool would choose the server.
- A sign-in opens a terminal, and the tool opens your browser. Codex also adds an address in a terminal, because it can start the sign-in at once.
- No tool has a command that changes a server in `.cursor/mcp.json`, `.codex/config.toml` or `.agents/mcp_config.json`. Open the file. Grok can turn off the ones that it loads from `.cursor/mcp.json` and `.mcp.json`.
- A change counts for new sessions. A session that runs can keep what it loaded.

## Servers from chezmoi

If [chezmoi](https://www.chezmoi.io) manages the file of a server, the panel opens the source and does not offer a change that the next apply would undo. You can still sign in and out.

A source can also own only some keys of a file that a tool rewrites. List these files in `overlays/managed.json` of the source, with `target` relative to your home. A `*` in it stands for a part of one name. The panel then treats each server that is in the `source` file as managed. You can still turn it on or off if the source does not set `enabled` or `disabled`, because an apply keeps that key.

```json
{
  "managedApps": [
    { "source": "overlays/codex.toml", "target": ".codex/config.toml" }
  ]
}
```

Add `"follows": ".tool/config.toml"` if an apply also copies on and off from the servers of another file. The panel then sends you to that file.

If Workbench cannot read what chezmoi manages, such as after an error in a template, it changes no server.

## Privacy

The panel shows the host and the plain parts of an address, and the program of a command, with the package if a runner such as `npx` starts it. It leaves out all other arguments, headers, tokens and values of variables. Workbench writes none of them in a log.

The form that adds a server refuses text that looks like a key, but it cannot know each one. Do not type a key there, because other programs on this computer can see the arguments of a command. Add the server first, then put the key in its file. In a terminal that the panel opens, you see all that the tool itself prints.

## Limits

- Only accounts that can start a session show. Sign in to the others in Accounts.
- The panel leaves out the plugins and the hosted connectors of Grok, and servers and rules that an administrator set.
- If two files define a server with one name, a tool loads one of them. The panel counts both.
- On macOS, Claude Code keeps its sign-ins in one Keychain entry that Workbench does not read. Until a check, the panel only knows if Claude Code asked for a sign-in.
- `grok mcp doctor` does not see the sign-ins of the background service of Grok, so it can say that a server needs a sign-in that a session has.
- It shows only this computer.
