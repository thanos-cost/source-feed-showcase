// Records real vectors from the local embedding model for every text the tests
// embed: each item in test/fixtures/feeds/, each search result in test/fixtures/search/
// and test/fixtures/free-search/,
// and each profile in test/fixtures/profiles/ with its questions and things to avoid.
// Output: test/fixtures/embeddings/bge-small-en-v1.5.json, read by recordedEmbedder().
// Usage: node scripts/record-embeddings.ts [--models DIR] [--only feeds,search,free-search,profiles]
// Vectors already in the file are kept as they are and only missing texts are
// added, because model builds on different Macs differ slightly and re-recording
// would shift other tests' golden editions. --only limits which fixtures are read.
// Downloads the free model weights on first use (the only network access).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseFeed } from "../src/engine/feeds/parse-feed.ts";
import { embeddingText, QUERY_PREFIX } from "../src/engine/rank.ts";
import { parseProfile, rankingText } from "../src/engine/profile.ts";
import { readSearchReply } from "../src/engine/focused-search-prompt.ts";
import { readFreeResults, type FreeService } from "../src/engine/search/free-search.ts";
import { createLocalEmbedder, installLocalModel, LOCAL_MODEL } from "../src/engine/embed/local-embedder.ts";

const FIXTURES = new URL("../test/fixtures/", import.meta.url).pathname;
const { values } = parseArgs({ options: { models: { type: "string" }, only: { type: "string" } } });
const only = new Set((values.only ?? "feeds,search,free-search,profiles").split(","));
const OUT = join(FIXTURES, "embeddings", "bge-small-en-v1.5.json");
const existing = JSON.parse(readFileSync(OUT, "utf8")) as { vectors: Record<string, number[]> };
const modelDir = values.models ?? join(homedir(), "Library", "Application Support", "source-feed", "models");

const texts = new Set<string>();
for (const file of only.has("feeds") ? readdirSync(join(FIXTURES, "feeds")).sort() : []) {
  try {
    for (const e of parseFeed(readFileSync(join(FIXTURES, "feeds", file), "utf8")).entries) {
      texts.add(embeddingText({ title: e.title, summary: e.summary ?? null }));
    }
  } catch {
    // malformed fixtures never reach Rank
  }
}
for (const file of only.has("search") ? readdirSync(join(FIXTURES, "search")).sort() : []) {
  const recording = JSON.parse(readFileSync(join(FIXTURES, "search", file), "utf8")) as { reply?: unknown };
  if (recording.reply === undefined) continue; // a recorded error
  for (const r of readSearchReply(recording.reply)) texts.add(embeddingText({ title: r.title, summary: r.excerpt }));
}
if (only.has("free-search")) {
  const index = JSON.parse(readFileSync(join(FIXTURES, "free-search", "index.json"), "utf8")) as { urls: Record<string, string> };
  for (const [url, file] of Object.entries(index.urls)) {
    const service = /^free-search\/(arxiv|github|hn)-/.exec(file)![1] as FreeService;
    for (const r of readFreeResults(service, readFileSync(join(FIXTURES, file), "utf8"), url)) texts.add(embeddingText({ title: r.title, summary: r.excerpt }));
  }
}
for (const file of only.has("profiles") ? readdirSync(join(FIXTURES, "profiles")).sort() : []) {
  const text = readFileSync(join(FIXTURES, "profiles", file), "utf8");
  texts.add(rankingText(text));
  const profile = parseProfile(text);
  for (const q of [...profile.questions, ...profile.avoid]) texts.add(QUERY_PREFIX + q);
}

// Vectors already recorded are kept as they are: the model's output shifts in
// the last digits with batch size, and golden editions depend on those digits.
const list = [...texts].filter((t) => !(t in existing.vectors));
await installLocalModel({ modelDir });
const vectors = list.length ? await createLocalEmbedder({ modelDir }).embed(list) : [];
const out: Record<string, number[]> = { ...existing.vectors };
list.forEach((t, i) => (out[t] = Array.from(vectors[i]!, (x) => Math.round(x * 1e6) / 1e6)));
writeFileSync(OUT, JSON.stringify({ model: LOCAL_MODEL, recordedAt: new Date().toISOString().slice(0, 10), vectors: out }) + "\n");
console.log(`Recorded ${list.length} new vectors from ${LOCAL_MODEL}; ${Object.keys(out).length} in all`);
