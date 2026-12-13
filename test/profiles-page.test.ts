// Profile upkeep at the page-interface seam: the Profiles page reads and edits
// the profile file and approves the summary and search terms by an explicit
// action. A profile the model wrote or rewrote shows as approved until the
// owner edits it. Model replies are recorded Claude Haiku 5.5 fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { openDb } from "../src/engine/db.ts";
import { parseProfile, PROFILE_FILE } from "../src/engine/profile.ts";
import { approvedParts } from "../src/engine/projects/profile-upkeep.ts";
import { startServer } from "../src/server/server.ts";
import type { ProfileView } from "../web/api-types.ts";
import {
  addFixtureProject,
  approveProfile,
  FIXTURES,
  fixedClock,
  recordedCommands,
  recordedEmbedder,
  recordedFetcher,
  recordedModel,
  switchProject,
  tempSetup,
} from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const BOTH = { [SIMON]: "feeds/simonwillison-atom.xml", [HN]: "feeds/hn-rss.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");
const GIT_LOG = "git --no-optional-locks log --no-merges --format=%s -n 15";
const GH_ISSUES = "gh issue list --state open --limit 15 --json title";

async function withServer(setup: { dataDir: string }, fn: (base: string) => Promise<void>) {
  const server = await startServer({ dataDir: setup.dataDir, clock: DAY1, port: 0 });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const getProfile = async (base: string, id: string) => (await (await fetch(`${base}/api/profiles/${id}`)).json()) as ProfileView;
const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** A profile from before profiles were written by a model: it still has the retired private description section. */
const DRAFTED = `# kb-llm-web

<!-- Source Feed profile. Edit it in plain language; Source Feed never overwrites this file.
     Lines inside these comment marks are guidance and are ignored. -->

## Private description

<!-- Drafted on this Mac from the project's own files. It is never sent to any AI or search service. -->

A local-first knowledge base app.

## Approved summary

<!-- A few sentences on what this project is and needs. Explanations receive this text. -->

## Approved search terms

<!-- One term per line, starting with "- ". Only these words are sent to public search services. -->

## Owner notes

Kept as written.

## Things to avoid

<!-- One per line, starting with "- ". Items about these are pushed down. -->
`;

function draftedSetup() {
  const setup = tempSetup([{ url: SIMON }]);
  writeFileSync(join(setup.projectDir, PROFILE_FILE), DRAFTED);
  return setup;
}

test("the page shows the profile's four parts as the file has them, without a private description left in the file, and a direct edit to the file shows on the page", async () => {
  const setup = draftedSetup();
  await runDay({ dataDir: setup.dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  await withServer(setup, async (base) => {
    const first = await getProfile(base, "kb-llm-web");
    assert.equal(first.file, join(setup.projectDir, PROFILE_FILE));
    assert.deepEqual(first.parts, {
      approvedSummary: "",
      approvedSearchTerms: [],
      questions: [],
      avoid: [],
    });
    assert.deepEqual(first.approval.summary, { status: "empty", approvedAt: null });
    assert.deepEqual(Object.keys(first).sort(), ["approval", "file", "id", "name", "parts", "version"], "no redraft offer is part of the view");

    writeFileSync(join(setup.projectDir, PROFILE_FILE), DRAFTED.replace("## Things to avoid\n", "## Things to avoid\n\n- crypto\n"));
    const second = await getProfile(base, "kb-llm-web");
    assert.deepEqual(second.parts.avoid, ["crypto"]);
    assert.notEqual(second.version, first.version);
  });
});

test("an edit on the page changes only the edited parts of the file and keeps guidance and other sections", async () => {
  const setup = draftedSetup();
  await withServer(setup, async (base) => {
    const { version } = await getProfile(base, "kb-llm-web");
    const res = await post(base, "/api/profiles/kb-llm-web", {
      version,
      parts: { approvedSummary: "Notes app for my own research.", questions: ["How do others sync local-first data?"], avoid: ["crypto", " "] },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as ProfileView;
    assert.deepEqual(body.parts.questions, ["How do others sync local-first data?"]);

    const text = readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8");
    assert.equal(
      text,
      DRAFTED.replace(
        "Explanations receive this text. -->\n",
        "Explanations receive this text. -->\n\nNotes app for my own research.\n",
      )
        .replace("are pushed down. -->\n", "are pushed down. -->\n\n- crypto\n\n## Questions and interests\n\n- How do others sync local-first data?\n"),
    );
    assert.deepEqual(parseProfile(text).avoid, ["crypto"]);
    assert.match(text, /## Owner notes\n\nKept as written\./);
  });
});

test("an edit made from an old copy of the file is refused, so a file edit is never lost", async () => {
  const setup = draftedSetup();
  await withServer(setup, async (base) => {
    const { version } = await getProfile(base, "kb-llm-web");
    const edited = DRAFTED.replace("Kept as written.", "Edited in my editor.").replace("## Things to avoid\n", "## Things to avoid\n\n- crypto\n");
    writeFileSync(join(setup.projectDir, PROFILE_FILE), edited);

    const res = await post(base, "/api/profiles/kb-llm-web", { version, parts: { approvedSummary: "From the page." } });
    assert.equal(res.status, 409);
    const body = (await res.json()) as { profile: ProfileView };
    assert.deepEqual(body.profile.parts.avoid, ["crypto"]);
    assert.equal(readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8"), edited);
  });
});

test("the summary and search terms count as approved only after the owner approves them, and again after each change", async () => {
  const setup = draftedSetup();
  await withServer(setup, async (base) => {
    let view = await getProfile(base, "kb-llm-web");
    view = (await (await post(base, "/api/profiles/kb-llm-web", { version: view.version, parts: { approvedSummary: "A notes app.", approvedSearchTerms: ["local-first"] } })).json()) as ProfileView;
    assert.equal(view.approval.summary.status, "unapproved");
    assert.equal(view.approval.searchTerms.status, "unapproved");

    const approved = await post(base, "/api/profiles/kb-llm-web/approve", { version: view.version, part: "summary" });
    assert.equal(approved.status, 200);
    view = (await approved.json()) as ProfileView;
    assert.deepEqual(view.approval.summary, { status: "approved", approvedAt: "2026-11-29T08:00:00.000Z" });
    assert.equal(view.approval.searchTerms.status, "unapproved", "approving one part leaves the other alone");

    const db = openDb(setup.dataDir);
    try {
      const read = () => approvedParts(db, "kb-llm-web", parseProfile(readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8")));
      assert.deepEqual(read(), { summary: "A notes app.", searchTerms: [] });

      const file = readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8");
      writeFileSync(join(setup.projectDir, PROFILE_FILE), file.replace("A notes app.", "A notes app, edited."));
      assert.equal((await getProfile(base, "kb-llm-web")).approval.summary.status, "changed");
      assert.deepEqual(read(), { summary: null, searchTerms: [] }, "edited text is withheld until approved again");
    } finally {
      db.close();
    }

    const empty = await post(base, "/api/profiles/kb-llm-web/approve", { version: (await getProfile(base, "kb-llm-web")).version, part: "nonsense" });
    assert.equal(empty.status, 400);
  });
});

test("an approval from an old copy is refused, so the owner approves only what they saw", async () => {
  const setup = draftedSetup();
  writeFileSync(join(setup.projectDir, PROFILE_FILE), DRAFTED.replace("Explanations receive this text. -->\n", "Explanations receive this text. -->\n\nSeen.\n"));
  await withServer(setup, async (base) => {
    const { version } = await getProfile(base, "kb-llm-web");
    writeFileSync(join(setup.projectDir, PROFILE_FILE), DRAFTED.replace("Explanations receive this text. -->\n", "Explanations receive this text. -->\n\nNot seen.\n"));
    const res = await post(base, "/api/profiles/kb-llm-web/approve", { version, part: "summary" });
    assert.equal(res.status, 409);
    assert.equal((await getProfile(base, "kb-llm-web")).approval.summary.status, "unapproved");
  });
});

test("a question added on the page changes the next edition", async () => {
  const setup = tempSetup([{ url: SIMON }, { url: HN }], [{ id: "sqlite-explorer", profile: "sqlite-explorer.md" }]);
  await withServer(setup, async (base) => {
    const { version } = await getProfile(base, "sqlite-explorer");
    const res = await post(base, "/api/profiles/sqlite-explorer", { version, parts: { questions: ["What is new in PostgreSQL releases?"] } });
    assert.equal(res.status, 200);
  });
  await runDay({ dataDir: setup.dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  const titles = readEdition({ dataDir: setup.dataDir, clock: DAY1 }, "sqlite-explorer", "2026-11-29")!.entries.map((e) => e.title);
  assert.ok(titles.includes("PostgreSQL 19 Released"), titles.join(" | "));
});

const GIT = { git: "commands/source-feed-git-log.txt", gh: "commands/source-feed-gh-issues.json" };
const V1_GIT = { git: "commands/source-feed-v1-git-log.txt", gh: "commands/source-feed-v1-gh-issues-superseded.json" };
const runWith = (dataDir: string, clock: ReturnType<typeof fixedClock>, files: { git: string; gh: string }, replies: string[]) =>
  runDay({
    dataDir,
    clock,
    fetcher: recordedFetcher(BOTH),
    embedder: recordedEmbedder(),
    commands: recordedCommands({ [GIT_LOG]: files.git, [GH_ISSUES]: files.gh }),
    model: recordedModel(replies),
  });

test("a profile the model wrote loads approved from the start; an edit by the owner needs the owner's approval again", async () => {
  const setup = tempSetup([{ url: SIMON }], undefined, { paid: { profiles: true } });
  addFixtureProject(setup.projectsDir, "source-feed");
  switchProject(setup.dataDir, "source-feed", true);
  const report = await runWith(setup.dataDir, DAY1, GIT, ["profile-written"]);
  assert.deepEqual(report.profilesWritten, ["source-feed"]);

  await withServer(setup, async (base) => {
    let view = await getProfile(base, "source-feed");
    assert.match(view.parts.approvedSummary, /^Source Feed is a personal daily reading engine/);
    assert.equal(view.parts.approvedSearchTerms.length, 10);
    assert.equal(view.parts.questions.length, 7);
    assert.deepEqual(view.parts.avoid, [
      "Enterprise news aggregation platforms and their marketing material",
      "Generic social media trend analysis",
      "Cryptocurrency or NFT news",
      "Full-stack framework comparisons unrelated to local single-user apps",
      "Generic AI chatbot product announcements",
      "Sentiment analysis of public opinion",
      "Mobile app store ranking",
    ]);
    assert.deepEqual(view.approval, {
      summary: { status: "approved", approvedAt: "2026-11-29T08:00:00.000Z" },
      searchTerms: { status: "approved", approvedAt: "2026-11-29T08:00:00.000Z" },
    });

    const edit = await post(base, "/api/profiles/source-feed", { version: view.version, parts: { approvedSummary: "A daily feed for my projects." } });
    view = (await edit.json()) as ProfileView;
    assert.equal(view.approval.summary.status, "changed", "shown as Edited since approval");
    assert.equal(view.approval.searchTerms.status, "approved");
    const db = openDb(setup.dataDir);
    try {
      const read = () => approvedParts(db, "source-feed", parseProfile(readFileSync(join(setup.projectsDir, "source-feed", PROFILE_FILE), "utf8")));
      assert.equal(read().summary, null, "the edited summary is withheld until the owner approves it");
      view = (await (await post(base, "/api/profiles/source-feed/approve", { version: view.version, part: "summary" })).json()) as ProfileView;
      assert.equal(view.approval.summary.status, "approved");
      assert.equal(read().summary, "A daily feed for my projects.");
    } finally {
      db.close();
    }
  });
});

test("after a project changed a lot, the page shows the rewritten profile, approved at that run's time, with no offer to answer", async () => {
  const setup = tempSetup([{ url: SIMON }], undefined, { paid: { profiles: true } });
  switchProject(setup.dataDir, "kb-llm-web", false);
  const dir = join(setup.projectsDir, "source-feed");
  cpSync(join(FIXTURES, "projects", "source-feed-v1"), dir, { recursive: true });
  mkdirSync(join(dir, ".git")); // a project is a git repository
  writeFileSync(join(dir, PROFILE_FILE), readFileSync(join(FIXTURES, "profiles", "source-feed-v1.md"), "utf8"));
  switchProject(setup.dataDir, "source-feed", true);
  approveProfile(setup.dataDir, dir, "source-feed");
  await runWith(setup.dataDir, DAY1, V1_GIT, []);
  for (const f of ["README.md", "AGENTS.md", "package.json"]) rmSync(join(dir, f));
  cpSync(join(FIXTURES, "projects", "source-feed"), dir, { recursive: true });
  const report = await runWith(setup.dataDir, DAY2, GIT, ["profile-rewritten"]);
  assert.deepEqual(report.profilesRewritten, ["source-feed"]);

  await withServer(setup, async (base) => {
    const view = await getProfile(base, "source-feed");
    assert.match(view.parts.approvedSummary, /^Source Feed is a personal daily feed for the owner's software projects/);
    assert.deepEqual(view.parts.avoid, [
      "Cryptocurrency",
      "Generic news aggregation for general audiences",
      "Social media growth tactics",
      "Enterprise knowledge management suites",
    ]);
    assert.deepEqual(view.approval, {
      summary: { status: "approved", approvedAt: "2026-11-30T08:00:00.000Z" },
      searchTerms: { status: "approved", approvedAt: "2026-11-30T08:00:00.000Z" },
    });
    assert.ok(!("redraft" in view));
  });
});

test("the redraft route is gone, and the private description cannot be edited from the page", async () => {
  const setup = draftedSetup();
  await withServer(setup, async (base) => {
    assert.equal((await post(base, "/api/profiles/kb-llm-web/redraft", { answer: "accept" })).status, 405, "no route takes that post");
    const { version } = await getProfile(base, "kb-llm-web");
    const res = await post(base, "/api/profiles/kb-llm-web", { version, parts: { privateDescription: "New text." } });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Unknown part: privateDescription" });
    assert.equal(readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8"), DRAFTED, "the section left in the file is not touched");
  });
});

test("profile writes refuse another website, non-JSON bodies, unknown parts and unknown projects", async () => {
  const setup = draftedSetup();
  await withServer(setup, async (base) => {
    const { version } = await getProfile(base, "kb-llm-web");
    const body = { version, parts: { approvedSummary: "x" } };
    assert.equal((await post(base, "/api/profiles/kb-llm-web", body, { origin: "https://evil.example" })).status, 403);
    const form = await fetch(`${base}/api/profiles/kb-llm-web`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body) });
    assert.equal(form.status, 415);
    assert.equal((await post(base, "/api/profiles/kb-llm-web", { version, parts: { title: "x" } })).status, 400);
    assert.equal((await post(base, "/api/profiles/kb-llm-web", { version, parts: { approvedSummary: "## New section" } })).status, 400);
    assert.equal((await post(base, "/api/profiles/nope", body)).status, 404);
    assert.equal((await fetch(`${base}/api/profiles/nope`)).status, 404);
    assert.equal(readFileSync(join(setup.projectDir, PROFILE_FILE), "utf8"), DRAFTED);
  });
});
