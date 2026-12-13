// Records real responses from the free search endpoints (arXiv, GitHub
// repository search, Hacker News) for the queries in the recorded query-writing
// reply (test/fixtures/model/queries-written.json) and the derived top-up reply
// (queries-top-up-derived.json), as focused search sends them. URLs already in
// index.json are kept as recorded, so earlier recordings and their vectors stay.
// Free and keyless; it goes through the guarded fetcher and keeps each service's pace.
// Each query is recorded with no date limit; the broad ones also with
// `since` = SINCE, as a later day's run asks for results newer than the last run.
// Output: test/fixtures/free-search/<service>-<n>[-since].<ext> and index.json (URL to file).
//   node scripts/record-free-searches.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGuardedFetcher } from "../src/engine/net/guarded-fetcher.ts";
import { FREE_SERVICES, freeSearchUrl, PACED_AS, readFreeResults } from "../src/engine/search/free-search.ts";
import { readQueryReply } from "../src/engine/focused-search-prompt.ts";
import { MIN_INTERVAL_MS } from "../src/engine/feeds/source-kinds.ts";
import { RESULTS_PER_SEARCH } from "../src/engine/focused-search-prompt.ts";

const SINCE = new Date("2026-11-28T08:00:00Z");
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = join(ROOT, "test/fixtures/free-search");
mkdirSync(OUT, { recursive: true });

const queries = ["queries-written", "queries-top-up-derived"].flatMap(
  (name) => readQueryReply(JSON.parse(readFileSync(join(ROOT, `test/fixtures/model/${name}.json`), "utf8")).reply, { specific: 3, broad: 4 }).queries,
);
const fetcher = createGuardedFetcher();
const indexFile = join(OUT, "index.json");
const index: Record<string, string> = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")).urls : {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const service of FREE_SERVICES) {
  let n = 0;
  for (const q of queries) {
    n++;
    for (const since of q.kind === "broad" ? [null, SINCE] : [null]) {
      const url = freeSearchUrl(service, q.query, { results: RESULTS_PER_SEARCH, since });
      if (index[url]) continue;
      const body = await fetcher.fetchText(url);
      const file = `${service}-${n}${since ? "-since" : ""}.${service === "arxiv" ? "xml" : "json"}`;
      writeFileSync(join(OUT, file), body);
      index[url] = `free-search/${file}`;
      console.log(`${file}: ${readFreeResults(service, body, url).length} results`);
      await sleep(MIN_INTERVAL_MS[PACED_AS[service]] + 500);
    }
  }
}
writeFileSync(indexFile, JSON.stringify({ recordedAt: new Date().toISOString().slice(0, 10), since: SINCE.toISOString(), urls: index }, null, 2) + "\n");
