// Records real briefing replies (Claude Haiku 5.5, and one Claude Sonnet 5.5
// rewrite) as test fixtures, reading the recorded pages in test/fixtures/pages
// instead of the live web. It makes paid requests (about a cent in all): run it
// only with the owner's approval. The key is read from the secrets file and
// never printed.
//   node scripts/record-briefing-replies.ts [name ...]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gatherReading } from "../src/engine/briefings/gather.ts";
import { buildBriefingRequest, readBriefingReply, type BriefingInput } from "../src/engine/briefings/briefing-prompt.ts";
import { createAnthropicClient } from "../src/engine/model/anthropic-client.ts";
import { DEFAULT_SECRETS_FILE, readSecrets } from "../src/engine/secrets.ts";
import { costOfReply } from "../src/engine/paid/prices.ts";
import type { Fetcher } from "../src/engine/net/fetcher.ts";
import { BRIEFING_PAGES, PEAT, DATASETTE_MCP } from "../test/support/briefing-pages.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = join(ROOT, "test/fixtures/model");
export const PROJECT =
  "A native Swift app for macOS and iPhone that keeps a personal knowledge base as plain files and uses language models to write wiki pages from the sources a person saves.";

const pages: Fetcher = {
  async fetchText(url) {
    const file = BRIEFING_PAGES[url];
    if (!file) throw new Error(`No recording for ${url}`);
    return readFileSync(join(ROOT, "test/fixtures", file), "utf8");
  },
};

async function input(item: BriefingInput["item"]): Promise<BriefingInput> {
  const read = await gatherReading(pages, item);
  if ("error" in read) throw new Error(read.error);
  return { projectSummary: PROJECT, item, reading: read.reading };
}

const key = readSecrets(DEFAULT_SECRETS_FILE).get("ANTHROPIC_API_KEY");
if (!key) throw new Error("ANTHROPIC_API_KEY is not in the secrets file");
const client = createAnthropicClient(key);

const cases: Record<string, () => Promise<BriefingInput>> = {
  "briefing-peat": () => input(PEAT),
  "briefing-datasette-mcp": () => input(DATASETTE_MCP),
  "briefing-rewrite-peat": async () => {
    const first = JSON.parse(readFileSync(join(OUT, "briefing-peat.json"), "utf8")).reply;
    const outcome = readBriefingReply(first);
    if (outcome.status !== "written") throw new Error("record briefing-peat first");
    return { ...(await input(PEAT)), draft: outcome.sections };
  },
};

let total = 0;
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(cases);
for (const name of names) {
  const make = cases[name];
  if (!make) throw new Error(`Unknown case ${name}`);
  const request = buildBriefingRequest(await make());
  const reply = await client.send(request);
  const cost = costOfReply(request.model, reply);
  total += cost ?? 0;
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify({ recordedAt: new Date().toISOString(), request, reply }, null, 2)}\n`);
  const outcome = readBriefingReply(reply);
  console.log(`${name}: ${outcome.status}${outcome.status === "written" ? "" : ` (${outcome.reason})`}, cost ${cost === null ? "unknown" : `$${cost.toFixed(6)}`}`);
}
console.log(`Total: $${total.toFixed(6)}`);
