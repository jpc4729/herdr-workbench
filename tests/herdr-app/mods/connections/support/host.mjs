// Servers and accounts as connections.py lists them.
export const server = (name, more = {}) => ({ name, remote: true, target: `${name}.test/mcp`, copyable: true, source: `/home/me/.x/${name}`, shown: "~/.x/config", where: "All repositories", managed: "", link: 1, on: true, note: "", scope: "user", auth: "unknown", why: {}, ...more });
export const small = (id, servers, more = {}) => ({ id, tool: id.split("-")[0], name: { claude: "Claude Code", codex: "Codex", agy: "Antigravity", grok: "Grok" }[id.split("-")[0]], shown: `~/.${id}`, servers, error: "", add: "", ...more });
// The ID of a server has no position, so an open question stays with its server.
export const sid = (account, name, scope = "user") => `server-${account}-${scope}-/home/me/.x/${name}-${name}`;
