// Records a real focused search as test fixtures: one Claude Sonnet 5.5
// query-writing reply for the scratch project whose profile is test/fixtures/profiles/scratch-reader.md,
// then one Parallel search (cheapest tier) per written query, then a top-up reply
// for one new open issue (#68). It makes paid requests (under two US cents in all): run it only with the owner's approval.
// Keys are read from the secrets file and never printed.
//   node scripts/record-focused-search.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildQueryRequest,
  buildSearchRequest,
  buildTopUpRequest,
  MAX_SPECIFIC,
  readQueryReply,
  readSearchReply,
  SEARCHES_PER_DAY,
  topUpLimits,
} from "../src/engine/focused-search-prompt.ts";
import { buildBrief } from "../src/engine/projects/brief.ts";
import { openDb } from "../src/engine/db.ts";
import { parseProfile } from "../src/engine/profile.ts";
import { approve, storeProfile } from "../src/engine/projects/profile-upkeep.ts";
import { GH_ISSUES_ARGS, GIT_LOG_ARGS } from "../src/engine/projects/project-material.ts";
import type { CommandRunner } from "../src/engine/projects/command-runner.ts";
import { createAnthropicClient } from "../src/engine/model/anthropic-client.ts";
import { createParallelClient } from "../src/engine/search/parallel-client.ts";
import { DEFAULT_SECRETS_FILE, readSecrets } from "../src/engine/secrets.ts";
import { costOfReply, costOfSearch } from "../src/engine/paid/prices.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FIXTURES = join(ROOT, "test/fixtures");

// The scratch project's git log and issue list, from the command fixtures.
const commands: CommandRunner = {
  async run(command, args) {
    const line = [command, ...args].join(" ");
    if (line === ["git", ...GIT_LOG_ARGS].join(" ")) return readFileSync(join(FIXTURES, "commands/scratch-reader-git-log.txt"), "utf8");
    if (line === ["gh", ...GH_ISSUES_ARGS].join(" ")) return readFileSync(join(FIXTURES, "commands/scratch-reader-gh-issues-sample.json"), "utf8");
    throw new Error(`No recording for ${line}`);
  },
};

const secrets = readSecrets(DEFAULT_SECRETS_FILE);
const anthropicKey = secrets.get("ANTHROPIC_API_KEY");
const parallelKey = secrets.get("PARALLEL_API_KEY");
if (!anthropicKey || !parallelKey) throw new Error("ANTHROPIC_API_KEY and PARALLEL_API_KEY must both be in the secrets file");

// The brief reads the summary and search terms through their approvals (#73).
// The scratch profile exists only for this check, so a throwaway database
// approves its summary and search terms as the owner would on the page.
const project = { id: "scratch-reader", name: "scratch-reader", path: join(FIXTURES, "profiles") };
const profileText = readFileSync(join(FIXTURES, "profiles/scratch-reader.md"), "utf8");
const dataDir = mkdtempSync(join(tmpdir(), "source-feed-record-"));
const db = openDb(dataDir);
let brief;
try {
  const now = new Date();
  storeProfile(db, project, profileText, now);
  for (const part of ["summary", "searchTerms"] as const) approve(db, project.id, parseProfile(profileText), part, now);
  brief = await buildBrief(db, project, profileText, commands);
} finally {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
}
const limits = { specific: MAX_SPECIFIC, broad: SEARCHES_PER_DAY };
const request = buildQueryRequest(brief, limits);
const reply = await createAnthropicClient(anthropicKey).send(request);
const modelCost = costOfReply(request.model, reply);
const record = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify({ recordedAt: new Date().toISOString(), ...(value as object) }, null, 2)}\n`);
record(join(FIXTURES, "model/queries-written.json"), { request, reply });
const outcome = readQueryReply(reply, limits);
console.log(`queries-written: ${outcome.status}, ${outcome.queries.length} queries, cost ${modelCost === null ? "unknown" : `$${modelCost.toFixed(6)}`}`);
for (const q of outcome.queries) console.log(`  ${q.kind}: ${q.query}  (answers: ${q.answers})`);

mkdirSync(join(FIXTURES, "search"), { recursive: true });
const search = createParallelClient(parallelKey);
let searchCost = 0;
for (const [i, q] of outcome.queries.entries()) {
  const searchRequest = buildSearchRequest(q);
  const searchReply = await search.search(searchRequest);
  const cost = costOfSearch(searchRequest.mode, searchReply);
  searchCost += cost ?? 0;
  record(join(FIXTURES, `search/scratch-reader-${i + 1}.json`), { request: searchRequest, reply: searchReply });
  console.log(`search ${i + 1}: ${readSearchReply(searchReply).length} results, cost ${cost === null ? "unknown" : `$${cost.toFixed(4)}`}`);
}

// A real refusal with a key that is not valid. Not billed.
const badRequest = buildSearchRequest(outcome.queries[0] ?? { query: "RSS reader", objective: "RSS reader" });
try {
  await createParallelClient("not-a-valid-key").search(badRequest);
  console.log("search with a bad key unexpectedly succeeded");
} catch (err) {
  record(join(FIXTURES, "search/unauthorised.json"), { request: badRequest, error: (err as Error).message });
  console.log(`unauthorised: ${(err as Error).message.slice(0, 80)}`);
}
// A top-up (#68): the same brief plus one new open issue, asking only for queries covering it.
const change = { newIssues: ["Feed fetch hangs on slow servers"], newQuestions: [], editedParts: [] };
const topUpLimitsUsed = topUpLimits(change, SEARCHES_PER_DAY);
const topUpRequest = buildTopUpRequest({ ...brief, openIssues: [...change.newIssues, ...brief.openIssues] }, change, topUpLimitsUsed);
const topUpReply = await createAnthropicClient(anthropicKey).send(topUpRequest);
const topUpCost = costOfReply(topUpRequest.model, topUpReply);
record(join(FIXTURES, "model/queries-top-up.json"), { request: topUpRequest, reply: topUpReply });
const topUp = readQueryReply(topUpReply, topUpLimitsUsed);
console.log(`queries-top-up: ${topUp.status}, ${topUp.queries.length} queries, cost ${topUpCost === null ? "unknown" : `$${topUpCost.toFixed(6)}`}`);
console.log(`Total: model $${((modelCost ?? 0) + (topUpCost ?? 0)).toFixed(6)} + search $${searchCost.toFixed(4)}`);
