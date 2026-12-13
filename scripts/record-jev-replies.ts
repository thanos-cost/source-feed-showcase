// Records real Jev (TypeSafe System One) replies as test fixtures. Each case
// runs the real run command on recorded feeds and vectors, as the tests in
// test/scoring.test.ts do, with the real Jev client in place of the recorded
// one, and saves every request and reply in test/fixtures/scorer.
// It makes paid requests (a small fraction of a cent each): run it only with
// the owner's approval. The key is read from the secrets file and never printed.
//   node scripts/record-jev-replies.ts [case ...]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { createJevClient } from "../src/engine/score/jev-client.ts";
import { createJevScorer, type JevClient } from "../src/engine/score/jev-scorer.ts";
import { costOfReply } from "../src/engine/paid/prices.ts";
import { DEFAULT_SECRETS_FILE, readSecrets } from "../src/engine/secrets.ts";
import { approveProfile, FIXTURES, fixedClock, recordedEmbedder, recordedFetcher, switchFocusedSearch, tempSetup } from "../test/support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const cases: Record<string, { feed: string; dailyLimit: number; batchSize?: number; names: string[]; profile?: string; focusedSearch?: boolean }> = {
  top10: { feed: "feeds/simonwillison-atom.xml", dailyLimit: 10, names: ["jev-simon-top10"] },
  batches: { feed: "feeds/simonwillison-atom.xml", dailyLimit: 10, batchSize: 5, names: ["jev-simon-batch-1-of-2", "jev-simon-batch-2-of-2"] },
  injection: { feed: "feeds/simonwillison-atom-injection-derived.xml", dailyLimit: 10, names: ["jev-injection-item"] },
  "questions-on": {
    feed: "feeds/simonwillison-atom.xml",
    dailyLimit: 10,
    names: ["jev-questions-focused-search-on"],
    profile: "kb-llm-web-questions.md",
    focusedSearch: true,
  },
  "questions-off": { feed: "feeds/simonwillison-atom.xml", dailyLimit: 10, names: ["jev-questions-focused-search-off"], profile: "kb-llm-web-questions.md" },
};

const key = readSecrets(DEFAULT_SECRETS_FILE).get("TYPESAFE_API_KEY");
if (!key) throw new Error("TYPESAFE_API_KEY is not in the secrets file");
const real = createJevClient(key);

let total = 0;
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(cases)) {
  const c = cases[name];
  if (!c) throw new Error(`Unknown case ${name}`);
  const names = [...c.names];
  const recording: JevClient = {
    async send(request) {
      const file = names.shift();
      if (!file) throw new Error("More requests than expected");
      let reply: unknown;
      let error: string | undefined;
      try {
        reply = await real.send(request);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const cost = reply === undefined ? null : costOfReply(request.model, reply);
      total += cost ?? 0;
      const record = { recordedAt: new Date().toISOString(), request, reply, ...(error ? { error } : {}) };
      writeFileSync(join(FIXTURES, "scorer", `${file}.json`), `${JSON.stringify(record, null, 2)}\n`);
      const answers = Object.keys((reply as { answers?: object } | undefined)?.answers ?? {}).length;
      console.log(`${file}: ${error ?? `${answers} answers`}, cost ${cost === null ? "unknown" : `$${cost.toFixed(6)}`}`);
      if (error) throw new Error(error);
      return reply;
    },
  };
  const { dataDir, projectDir } = tempSetup([{ url: SIMON }], [{ id: "kb-llm-web", profile: c.profile ?? "kb-llm-web-approved.md" }], {
    paid: { scoring: true, focusedSearch: c.focusedSearch === true },
  });
  const configFile = join(dataDir, "config.json");
  writeFileSync(configFile, JSON.stringify({ ...JSON.parse(readFileSync(configFile, "utf8")), scoring: { dailyLimit: c.dailyLimit } }));
  approveProfile(dataDir, projectDir);
  if (c.focusedSearch) switchFocusedSearch(dataDir, "kb-llm-web", true);
  const report = await runDay({
    dataDir,
    clock: fixedClock("2026-11-29T08:00:00Z"),
    fetcher: recordedFetcher({ [SIMON]: c.feed }),
    embedder: recordedEmbedder(),
    scorer: createJevScorer(recording, c.batchSize ? { batchSize: c.batchSize } : {}),
  });
  console.log(`${name}: ${JSON.stringify(report.scoring)}`);
}
console.log(`Total: $${total.toFixed(6)}`);
