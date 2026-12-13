// Seam 1, the run command: which profiles a focused-search find is a candidate for.
// An item that only focused search brought in belongs to the profiles whose own
// searches found it. Items from followed sources are shared by every profile,
// and so is an item that came from both a followed source and a search.
// Two projects: scratch-reader with focused search on (real recorded searches),
// kb-llm-web with it off. kb-llm-web's edition is large enough to hold every
// candidate, so it lists exactly what that profile could be shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { GH_ISSUES_ARGS, GIT_LOG_ARGS } from "../src/engine/projects/project-material.ts";
import {
  approveProfile,
  fixedClock,
  freeSearchFetcher,
  recordedCommands,
  recordedEmbedder,
  recordedModel,
  recordedSearch,
  setProfileSettings,
  switchFocusedSearch,
  tempSetup,
} from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
/** The Simon recording with one entry linking to a page the scratch project's first search also finds. */
const SIMON_WITH_SEARCH_LINK = "feeds/simonwillison-atom-search-link-derived.xml";
const SHARED_LINK = "https://blog.newsblur.com/2026/03/18/story-clustering";
const ALL_SEARCHES = ["scratch-reader-1", "scratch-reader-2", "scratch-reader-3", "scratch-reader-4", "scratch-reader-5"];
/** The largest edition size; more than the followed feed holds. */
const EVERYTHING = { editionSize: 50 };
const noWait = async () => {};
const commands = () =>
  recordedCommands({
    [["git", ...GIT_LOG_ARGS].join(" ")]: "commands/scratch-reader-git-log.txt",
    [["gh", ...GH_ISSUES_ARGS].join(" ")]: "commands/scratch-reader-gh-issues-sample.json",
  });

function setup() {
  const s = tempSetup(
    [{ url: SIMON }],
    [
      { id: "scratch-reader", profile: "scratch-reader.md" },
      { id: "kb-llm-web", profile: "kb-llm-web-short.md" },
    ],
    { paid: { focusedSearch: true } },
  );
  switchFocusedSearch(s.dataDir, "scratch-reader", true);
  approveProfile(s.dataDir, s.projectDir, "scratch-reader");
  setProfileSettings(s.dataDir, "scratch-reader", EVERYTHING);
  setProfileSettings(s.dataDir, "kb-llm-web", EVERYTHING);
  return s;
}

async function run(dataDir: string, iso: string, feed: string, searching = true) {
  await runDay({
    wait: noWait,
    dataDir,
    clock: fixedClock(iso),
    fetcher: freeSearchFetcher({ [SIMON]: feed }, { anyDate: true }),
    embedder: recordedEmbedder(),
    commands: commands(),
    ...(searching ? { model: recordedModel(["queries-written"]), search: recordedSearch(ALL_SEARCHES) } : {}),
  });
}

const edition = (dataDir: string, profile: string, date: string) =>
  readEdition({ dataDir, clock: fixedClock(`${date}T08:00:00Z`) }, profile, date)!;

test("an item only focused search found is a candidate for the profile whose search found it, and for no other profile", async () => {
  const { dataDir } = setup();

  await run(dataDir, "2026-11-29T08:00:00Z", "feeds/simonwillison-atom.xml");

  const scratch = edition(dataDir, "scratch-reader", "2026-11-29").entries;
  const kb = edition(dataDir, "kb-llm-web", "2026-11-29").entries;
  const found = scratch.filter((e) => e.foundBy !== null);
  assert.ok(found.length > 0, "the scratch project's searches found items");
  const kbUrls = new Set(kb.map((e) => e.url));
  assert.deepEqual(found.filter((e) => kbUrls.has(e.url)).map((e) => e.title), [], "no search find reaches the other project");
  assert.ok(kb.length > 0 && kb.every((e) => e.source.includes("Simon Willison")), "the other project still gets the followed feed");
  assert.equal(kb[0]!.why.poolSize, kb.length, "its candidates are the followed feed's items only");
});

test("an item from a followed source that a search also found is shared by every profile", async () => {
  const { dataDir } = setup();

  await run(dataDir, "2026-11-29T08:00:00Z", SIMON_WITH_SEARCH_LINK);

  // scratch-reader-1, the first recorded search, returns this link.
  const kb = edition(dataDir, "kb-llm-web", "2026-11-29").entries;
  assert.ok(kb.some((e) => e.url === SHARED_LINK), "the project without focused search can be shown it");
  assert.equal(kb[0]!.why.poolSize, kb.length, "and no search-only find");
});

test("an item a search found first becomes shared once a followed source brings it in too", async () => {
  const { dataDir } = setup();
  await run(dataDir, "2026-11-29T08:00:00Z", "feeds/simonwillison-atom.xml");
  assert.ok(!edition(dataDir, "kb-llm-web", "2026-11-29").entries.some((e) => e.url === SHARED_LINK));

  // The next day the followed feed links to the same page. Focused search is switched off, so nothing is searched again.
  const config = join(dataDir, "config.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), paid: {} }));
  await run(dataDir, "2026-11-30T08:00:00Z", SIMON_WITH_SEARCH_LINK, false);

  const kb = edition(dataDir, "kb-llm-web", "2026-11-30").entries;
  assert.deepEqual(
    kb.filter((e) => e.url === SHARED_LINK).length,
    1,
    "the other project's next edition can show it",
  );
});
