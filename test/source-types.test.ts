// More followed source types (#64). Seam 1, the run command: each source type is
// collected from a real recorded response into the one shared pool, the same
// item from two sources is merged, and published rate limits are respected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { brokenEmbedder, fixedClock, recordedFetcher, tempSetup } from "./support/world.ts";

// These tests are about collecting, not ranking: with no local model the editions are newest first.
const embedder = brokenEmbedder();
const clock = fixedClock("2026-11-29T08:00:00Z");

const ARXIV_QUERY =
  "https://export.arxiv.org/api/query?search_query=abs:%22retrieval%20augmented%20generation%22&sortBy=submittedDate&sortOrder=descending&max_results=10";
const ARXIV_LAYOUTRECALL = "https://export.arxiv.org/api/query?id_list=2611.33885";
const ARXIV_LM_COMPRESSION = "https://export.arxiv.org/api/query?id_list=2309.10668";
const ARXIV_CS_IR = "https://rss.arxiv.org/rss/cs.IR";
const HF_DAILY = "https://huggingface.co/api/daily_papers";
const HN_FRONT = "https://hn.algolia.com/api/v1/search?tags=front_page";
const GITHUB_RELEASES = "https://github.com/huggingface/transformers.js/releases.atom";
const YOUTUBE = "https://www.youtube.com/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ";
const PODCAST = "https://changelog.com/practicalai/feed";

const RECORDINGS: Record<string, string> = {
  [ARXIV_QUERY]: "sources/arxiv-api-rag-query.xml",
  [ARXIV_LAYOUTRECALL]: "sources/arxiv-api-id-2611.33885.xml",
  [ARXIV_LM_COMPRESSION]: "sources/arxiv-api-id-2309.10668.xml",
  [ARXIV_CS_IR]: "sources/arxiv-rss-cs-ir-weekend-empty.xml",
  [HF_DAILY]: "sources/hf-daily-papers.json",
  [HN_FRONT]: "sources/hn-algolia-front-page.json",
  [GITHUB_RELEASES]: "sources/github-releases-transformers-js.atom",
  [YOUTUBE]: "sources/youtube-karpathy.xml",
  [PODCAST]: "sources/practicalai-podcast-rss-first-10-items.xml",
};

async function collectOnly(urls: string[], routes = RECORDINGS) {
  const { dataDir } = tempSetup(urls.map((url) => ({ url })));
  const waits: number[] = [];
  const report = await runDay({ dataDir, clock, fetcher: recordedFetcher(routes), embedder, wait: async (ms) => void waits.push(ms) });
  const edition = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29");
  return { report, entries: edition?.entries ?? [], waits };
}

const EXPECTED_NEWEST: { name: string; url: string; newItems: number; first: { title: string; url: string; type: string; source: string; age: string } }[] = [
  {
    name: "an arXiv search",
    url: ARXIV_QUERY,
    newItems: 10,
    first: {
      title: "MINE: A Training-Free Defense against Indirect Prompt Injection via Mutual Information and Embedding Variance",
      url: "https://arxiv.org/abs/2611.34188v1",
      type: "paper",
      source: 'arXiv: abs:"retrieval augmented generation"',
      age: "3d",
    },
  },
  {
    name: "Hugging Face daily papers",
    url: HF_DAILY,
    newItems: 50,
    first: {
      title: "LayoutRecall: Preserving Appearance in Multi-Round 3D Layout-Controlled Image Editing",
      url: "https://huggingface.co/papers/2611.33885",
      type: "paper",
      source: "Hugging Face daily papers",
      age: "4d",
    },
  },
  {
    name: "the Hacker News front page",
    url: HN_FRONT,
    newItems: 20,
    first: {
      title: "PocketBase has moved off GitHub",
      url: "https://github.com/pocketbase/pocketbase/issues/7872",
      type: "discussion",
      source: "Hacker News front page",
      age: "9h",
    },
  },
  {
    name: "GitHub releases",
    url: GITHUB_RELEASES,
    newItems: 10,
    first: {
      title: "huggingface/transformers.js 4.3.2",
      url: "https://github.com/huggingface/transformers.js/releases/tag/4.3.2",
      type: "release",
      source: "Release notes from transformers.js",
      age: "32d",
    },
  },
  {
    name: "a YouTube channel feed",
    url: YOUTUBE,
    newItems: 15,
    first: {
      title: "How I use LLMs",
      url: "https://www.youtube.com/watch?v=EWvNQjAaOHw",
      type: "video",
      source: "Andrej Karpathy",
      age: "21mo",
    },
  },
  {
    name: "a podcast feed",
    url: PODCAST,
    newItems: 10,
    first: {
      title: "Humans in a Post-Human World",
      url: "https://share.transistor.fm/s/45701c1a",
      type: "podcast",
      source: "Practical AI",
      age: "2d",
    },
  },
];

for (const expected of EXPECTED_NEWEST) {
  test(`items from ${expected.name} are collected from a recorded response and show their type`, async () => {
    const { report, entries } = await collectOnly([expected.url]);

    assert.deepEqual(report.failedSources, []);
    assert.equal(report.newItems, expected.newItems);
    assert.equal(entries.length, 5);
    const { title, url, type, source, age } = entries[0]!;
    assert.deepEqual({ title, url, type, source, age }, expected.first);
    for (const entry of entries) assert.equal(entry.type, expected.first.type);
  });
}

test("all source types share one pool, so one edition can mix them", async () => {
  const { report, entries } = await collectOnly([GITHUB_RELEASES, YOUTUBE, PODCAST, ARXIV_QUERY]);

  assert.deepEqual(report.failedSources, []);
  assert.equal(report.newItems, 10 + 15 + 10 + 10);
  assert.deepEqual(
    entries.map((e) => [e.type, e.title]),
    [
      ["podcast", "Humans in a Post-Human World"],
      ["paper", "MINE: A Training-Free Defense against Indirect Prompt Injection via Mutual Information and Embedding Variance"],
      ["paper", "Privacy-Aware Adaptive Client Selection for Federated Retrieval-Augmented Generation"],
      // The variety limit (#61) allows two papers in five, and place five is the exploration pick.
      ["podcast", "Building Human-Centered AI"],
      ["video", "The spelled-out intro to neural networks and backpropagation: building micrograd"],
    ],
  );
});

test("an arXiv category on a day with no announcements is healthy and adds nothing", async () => {
  const { report } = await collectOnly([ARXIV_CS_IR]);

  assert.deepEqual(report.failedSources, []);
  assert.equal(report.newItems, 0);
});

test("the same paper from Hugging Face and from arXiv is merged by its canonical link", async () => {
  const { report, entries } = await collectOnly([HF_DAILY, ARXIV_LAYOUTRECALL]);

  assert.deepEqual(report.failedSources, []);
  assert.equal(report.newItems, 50, "the arXiv copy of LayoutRecall adds no second item");
  assert.equal(entries.filter((e) => e.title.startsWith("LayoutRecall")).length, 1);
});

test("the same work under two different links is merged by its normalised title", async () => {
  // Hacker News links the ICLR proceedings PDF as "Language Modeling Is Compression [pdf]";
  // arXiv has the same paper at its own address as "Language Modeling Is Compression".
  const { report } = await collectOnly([HN_FRONT, ARXIV_LM_COMPRESSION]);

  assert.deepEqual(report.failedSources, []);
  assert.equal(report.newItems, 20, "the arXiv copy adds no second item");
});

test("published rate limits are respected: arXiv one request per 3 s, Hacker News search 10,000 per hour, Hugging Face 500 per 5 min", async () => {
  const { report, waits } = await collectOnly([ARXIV_QUERY, HN_FRONT, ARXIV_LAYOUTRECALL, HF_DAILY, `${HN_FRONT}&page=1`, `${HF_DAILY}?date=2026-11-27`, YOUTUBE], {
    ...RECORDINGS,
    [`${HN_FRONT}&page=1`]: "sources/hn-algolia-front-page.json",
    [`${HF_DAILY}?date=2026-11-27`]: "sources/hf-daily-papers.json",
  });

  assert.deepEqual(report.failedSources, []);
  // The clock stands still in this test, so each second request to a service waits the full interval.
  assert.deepEqual(waits, [3000, 360, 600]);
});

test("a malformed response from a JSON source is skipped and the run still makes an edition", async () => {
  const { report, entries } = await collectOnly([HF_DAILY, HN_FRONT, GITHUB_RELEASES], {
    ...RECORDINGS,
    [HF_DAILY]: "sources/hf-daily-papers-truncated.json",
    [HN_FRONT]: "feeds/example-com-html-page.html",
  });

  assert.deepEqual(report.failedSources.map((f) => f.url), [HF_DAILY, HN_FRONT]);
  assert.equal(entries.length, 5);
});
