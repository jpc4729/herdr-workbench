// The logo of a service, a server or a tool. Each file is a square SVG of 16 px, because Herdr draws a picture of another size less sharp.
import { image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shortName } from "./model.js";

/** @import { Color } from "gpui-kit" */

const LOGO = 16;
const FOLDER = "mods/workbench-connections";

// A logo, the domains that only its service uses (so not those of its customers, such as railway.app), and other words for it in the name of a program.
/** @type {[id: string, domains?: string, words?: string][]} */
const BRANDS = [
  ["airtable", "airtable.com"], ["antigravity", "antigravity.google"], ["asana", "asana.com"], ["atlassian", "atlassian.com atlassian.net", "jira confluence"],
  ["aws", "aws.amazon.com api.aws", "awslabs"], ["azure", "dev.azure.com management.azure.com"], ["brave", "brave.com", "bravesearch"], ["canva", "canva.com canva.dev"], ["chrome", "", "googlechrome"],
  ["claude", "anthropic.com claude.com claude.ai", "anthropic"], ["claude-code"], ["clerk", "clerk.com clerk.dev"], ["clickup", "clickup.com"], ["cloudflare", "cloudflare.com", "wrangler"],
  ["codex", "", "codexapp launchcodexapp noderepl cuarepl"], ["context7", "context7.com"], ["convex", "convex.dev"], ["cursor", "cursor.com cursor.sh"], ["datadog", "datadoghq.com datadoghq.eu"],
  ["digitalocean", "digitalocean.com"], ["docker", "docker.com"], ["dropbox", "dropbox.com dropboxapi.com"], ["elasticsearch", "elastic.co", "elastic"], ["elevenlabs", "elevenlabs.io"],
  ["exa", "exa.ai"], ["expo", "expo.dev"], ["figma", "figma.com"], ["firecrawl", "firecrawl.dev"], ["gemini", "gemini.google.com"], ["git"], ["github", "github.com githubcopilot.com"],
  ["gitlab", "gitlab.com"], ["gmail", "gmailmcp.googleapis.com"], ["google", "googleapis.com"], ["googlecalendar", "calendarmcp.googleapis.com"],
  ["googlecloud", "cloud.google.com run.googleapis.com", "gcloud"], ["googledocs", "", "gdocs"], ["googledrive", "drivemcp.googleapis.com", "gdrive"], ["googlesheets", "", "gsheets"], ["googleslides"], ["grafana", "grafana.com grafana.net"], ["grok", "x.ai", "xai"],
  ["hubspot", "hubspot.com hubapi.com"], ["huggingface", "huggingface.co hf.co"], ["intercom", "intercom.com intercom.io"], ["kubernetes", "", "k8s kubectl"], ["linear", "linear.app"],
  ["microsoft", "microsoft.com"], ["mintlify", "mintlify.com"], ["miro", "miro.com"], ["mongodb", "mongodb.com", "mongo"], ["mysql"], ["n8n", "n8n.io n8n.cloud"], ["neon", "neon.tech neon.com"],
  ["netlify", "netlify.com"], ["nextdotjs", "nextjs.org", "next nextjs"], ["notion", "notion.com notion.so", "notionhq"], ["obsidian", "obsidian.md"], ["openai", "openai.com"], ["paper", "paper.design"],
  ["paypal", "paypal.com"], ["perplexity", "perplexity.ai"], ["planetscale", "planetscale.com psdb.cloud"], ["playwright", "playwright.dev"], ["postgresql", "", "postgres pg"], ["posthog", "posthog.com"],
  ["prisma", "prisma.io"], ["pubmed"], ["puppeteer"], ["qdrant", "qdrant.io qdrant.tech"], ["railway", "railway.com mcp.railway.app"], ["raycast", "raycast.com"], ["redis", "redis.io redis.com"],
  ["render", "render.com"], ["resend", "resend.com"], ["salesforce", "salesforce.com"], ["sanity", "sanity.io"], ["sentry", "sentry.dev sentry.io", "getsentry"], ["shadcn", "shadcn.com"],
  ["shopify", "shopify.com shopify.dev"], ["slack", "slack.com"], ["sqlite"], ["square", "squareup.com"], ["stripe", "stripe.com"], ["supabase", "supabase.com"], ["tavily", "tavily.com"],
  ["terraform", "terraform.io", "hashicorp"], ["todoist", "todoist.com todoist.net"], ["tradingview", "tradingview.com"], ["trello", "trello.com"], ["twilio", "twilio.com"], ["upstash", "upstash.com"],
  ["vercel", "vercel.com"], ["webflow", "webflow.com"], ["wix", "wix.com"], ["zapier", "zapier.com"],
];
// These logos are black or white, so they get the color of the text.
const PLAIN = new Set(("aws clerk cursor elasticsearch elevenlabs expo github grok miro netlify nextdotjs openai planetscale posthog prisma pubmed railway render resend "
  + "sanity sentry shadcn sqlite square tradingview vercel wix").split(" "));
// These have several servers that are not the same service, such as two databases, so only the address or the name tells which are.
const SEVERAL = new Set("atlassian aws azure claude cloudflare codex elasticsearch google googlecloud microsoft mongodb mysql postgresql redis sqlite".split(" "));
// These are too dark for a dark panel, so they get a light tile.
const DARK = new Set(["datadog", "exa"]);
// A name that is more than the first letter in upper case.
const TITLES = new Map(Object.entries({
  clickup: "ClickUp", digitalocean: "DigitalOcean", elevenlabs: "ElevenLabs", github: "GitHub", gitlab: "GitLab", googlecalendar: "Google Calendar", googledocs: "Google Docs", googledrive: "Google Drive",
  googlesheets: "Google Sheets", googleslides: "Google Slides", hubspot: "HubSpot", huggingface: "Hugging Face", mongodb: "MongoDB", mysql: "MySQL", n8n: "n8n", nextdotjs: "Next.js", openai: "OpenAI",
  paypal: "PayPal", planetscale: "PlanetScale", postgresql: "PostgreSQL", posthog: "PostHog", pubmed: "PubMed", shadcn: "shadcn/ui", sqlite: "SQLite", tradingview: "TradingView",
}));
const TOOLS = new Map([["claude", "claude-code"], ["codex", "codex"], ["agy", "antigravity"], ["grok", "grok"]]);
const IDS = new Set(BRANDS.map(([id]) => id));
const DOMAINS = new Map(BRANDS.flatMap(([id, domains = ""]) => domains.split(" ").filter(Boolean).map((domain) => /** @type {const} */ ([domain, id]))));
const WORDS = new Map(BRANDS.flatMap(([id, , words = ""]) => [id, ...words.split(" ").filter(Boolean)].map((word) => /** @type {const} */ ([word, id]))));
// These say nothing about the service.
const FILLER = new Set(("mcp server servers modelcontextprotocol plugin desktop developer devtools dev app apps tool tools api cli sdk ai docs documentation http sse stdio "
  + "remote local official latest beta js py my work personal prod production staging").split(" "));
// A program that starts others. Its own logo would be wrong.
const STARTERS = new Set("node deno python python3 docker podman bash sh zsh npx bunx pnpx pnpm yarn bun npm uvx uv pipx go cargo java ruby".split(" "));

/** @param {string} text of a name or a package */
function byWords(text) {
  const said = text.toLowerCase().split(/[^a-z0-9]+/), words = said.filter((word) => word && !FILLER.has(word) && !/^\d+$/.test(word));
  const ids = words.map((word) => WORDS.get(word));
  return WORDS.get(said.join("")) ?? WORDS.get(words.join("")) ?? (ids.every(Boolean) ? ids.at(-1) ?? "" : "");
}

/** @param {string} host */
function byHost(host) {
  for (let domain = host; domain.includes("."); domain = domain.slice(domain.indexOf(".") + 1)) {
    const id = DOMAINS.get(domain);
    if (id) return id;
  }
  return "";
}

/** The host of a server on the internet, or "". @param {{ remote: boolean, target: string }} server */
function hostOf({ remote, target }) {
  const host = remote ? target.split("/")[0].replace(/:\d+$/, "").toLowerCase() : "";
  // The helper has the same pattern.
  return /^(?=.{4,250}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) && !/\.(local|localhost|internal|test|lan)$/.test(host) ? host : "";
}

/**
 * The logo of a server, or "". For an address, only the address counts: any server can have the name of
 * a known service. A local program has no address, so its package counts, and then its name.
 * @param {{ name: string, remote: boolean, target: string, icon?: string }} server
 */
export function brandOf({ name, remote, target, icon }) {
  const host = hostOf({ remote, target });
  // claude.ai gives the names of its connectors.
  if (host === "claude.ai") return byWords(name.replace(/^claude\.ai /, "")) || (icon ? "" : "claude");
  if (host) return byHost(host);
  if (remote && !/^(localhost|127(\.\d{1,3}){3}|\[::1\]|::1)(:\d+)?$/.test(target.split("/")[0])) return "";
  const [program = "", ...rest] = remote ? [] : target.split(" ");
  return byWords(rest.join(" ") || (STARTERS.has(program) ? "" : program)) || byWords(name);
}

/**
 * What makes servers of different accounts the same service: the brand, else the name with the address or the package.
 * One host can have many services, and any server can have a known name, so neither is enough. `title` is the name of the brand, if the brand decides.
 * @param {{ name: string, remote: boolean, target: string, icon?: string }} server @returns {{ key: string, brand: string, title: string }}
 */
export function serviceOf(server) {
  const brand = brandOf(server), { name, remote, target } = server;
  if (brand && !SEVERAL.has(brand)) return { key: brand, brand, title: TITLES.get(brand) ?? brand[0].toUpperCase() + brand.slice(1) };
  const address = target.split("/")[0].toLowerCase().replace(/:443$/, ""), [program, ...rest] = target.split(" ");
  const from = !remote ? (rest.join(" ") || program).replace(/(?<=.)@[^@/]*$/, "") : address === "claude.ai" ? "" : address;
  return { key: `${shortName(name).toLowerCase()}@${from}`, brand, title: "" };
}

/** The logo of the tool of an account. @param {string} tool */
export const toolBrand = (tool) => TOOLS.get(tool) ?? "";

/**
 * The hosts whose icon a check can ask for: the server is on, and the panel has no logo for it.
 * @param {{ name: string, remote: boolean, target: string, icon?: string, site?: string, on: boolean }[]} servers
 */
export function hostsWithoutLogo(servers) {
  const plain = servers.filter((server) => server.on && !server.icon && (server.site || !brandOf(server)));
  return [...new Set(plain.map((server) => server.site || hostOf(server)).filter(Boolean))].slice(0, 20);
}

/** `icon` is a saved picture for a service without a logo here. Without both, this is a plug. @param {string} brand @param {Record<string, Color>} t @param {string} [icon] */
export function logo(brand, t, icon = "") {
  /** @param {string} path */
  const onLight = (path) => h_flex().size(LOGO).flex_none().items_center().justify_center().rounded(3).bg("#FFFFFF").child(image(path).size(LOGO - 2).rounded(2));
  // Many websites have a dark icon for a light tab.
  if (!IDS.has(brand)) return icon ? onLight(icon) : svg(`${FOLDER}/plug.svg`).size(LOGO).flex_none().text_color(t.muted);
  const path = `${FOLDER}/logos/${brand}.svg`;
  if (DARK.has(brand)) return onLight(path);
  return PLAIN.has(brand) ? svg(path).size(LOGO).flex_none().text_color(t.foreground) : image(path).size(LOGO).flex_none();
}
