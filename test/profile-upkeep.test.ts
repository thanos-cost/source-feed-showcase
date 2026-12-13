// Profile upkeep at the run-command seam: the owner's questions and things to
// avoid change the ranking, and a profile whose project has changed a lot is
// written again by the model, with the text it replaced kept in the database.
// The rewrite reply is a recorded Claude Haiku 5.5 fixture (profile-rewritten).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { openDb } from "../src/engine/db.ts";
import { parseProfile, PROFILE_FILE } from "../src/engine/profile.ts";
import { approvedParts, isProfileWriteStopped } from "../src/engine/projects/profile-upkeep.ts";
import type { ModelClient } from "../src/engine/model/model-client.ts";
import { approveProfile, brokenEmbedder, FIXTURES, fixedClock, recordedCommands, recordedEmbedder, recordedFetcher, recordedModel, switchProject, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const BOTH = { [SIMON]: "feeds/simonwillison-atom.xml", [HN]: "feeds/hn-rss.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");
const GIT_LOG = "git --no-optional-locks log --no-merges --format=%s -n 15";
const GH_ISSUES = "gh issue list --state open --limit 15 --json title";

async function editionFor(profile: string) {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }], [{ id: "sqlite-explorer", profile }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  return readEdition({ dataDir, clock: DAY1 }, "sqlite-explorer", "2026-11-29")!.entries;
}

test("a question in the profile lifts the items that answer it into the edition", async () => {
  const plain = (await editionFor("sqlite-explorer.md")).map((e) => e.title);
  const asked = await editionFor("sqlite-explorer-questions.md");

  assert.ok(!plain.includes("PostgreSQL 19 Released"));
  const postgres = asked.find((e) => e.title === "PostgreSQL 19 Released");
  assert.ok(postgres, `expected the Postgres release in ${asked.map((e) => e.title).join(" | ")}`);
  assert.ok(postgres.why.question! > postgres.why.closeness!);
  assert.ok(postgres.why.score! > postgres.why.closeness!, "the score is lifted above plain closeness");
  assert.equal(postgres.why.avoid, undefined);
});

test("a thing to avoid pushes the items about it out of the edition", async () => {
  const plain = (await editionFor("sqlite-explorer.md")).map((e) => e.title);
  const avoiding = await editionFor("sqlite-explorer-avoid.md");

  assert.ok(plain.some((t) => t.startsWith("datasette-charts")));
  // The exploration slot (#61) may still pick one from outside the top on purpose.
  assert.deepEqual(avoiding.filter((e) => !e.why.exploration && e.title.startsWith("datasette-charts")), []);
  for (const e of avoiding.filter((e) => e.title.startsWith("datasette-charts"))) assert.ok(e.why.score! < e.why.closeness!);
  assert.equal(avoiding.length, 5, "the edition is still full; nothing is gated");
  assert.equal(avoiding[0]!.title, "sqlite3_rsync: Database Remote-Copy Tool For SQLite");
});

test("without questions or things to avoid the score is plain closeness", async () => {
  const entries = await editionFor("sqlite-explorer.md");
  for (const e of entries) {
    assert.equal(e.why.score, e.why.closeness);
    assert.equal(e.why.question, undefined);
  }
});

test("a profile that still has a private description section is ranked without it", async () => {
  const { dataDir, projectDir } = tempSetup([{ url: SIMON }], [{ id: "kb-llm-web", profile: "kb-llm-web-approved.md" }]);
  assert.match(readFileSync(join(projectDir, PROFILE_FILE), "utf8"), /## Private description\n\nA native Swift app for macOS: a local-first knowledge base/);
  const embedder = recordedEmbedder();

  const report = await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder });

  assert.equal(report.rankingError, undefined);
  const profileText = embedder.calls.find((t) => t.startsWith("# kb-llm-web"))!;
  assert.match(profileText, /## Approved summary\n\nA native Swift app for macOS that keeps a personal knowledge base/);
  assert.match(profileText, /- citation accuracy$/, "the ranking text ends with the search terms");
  assert.doesNotMatch(profileText, /Private description|with no server/);
  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  assert.ok(entries.every((e) => typeof e.why.closeness === "number"));
  assert.match(readFileSync(join(projectDir, PROFILE_FILE), "utf8"), /## Private description/, "the section stays in the file");
});

const fixture = (path: string) => readFileSync(join(FIXTURES, path), "utf8");
const V1_PROFILE = fixture("profiles/source-feed-v1.md");
const REWRITTEN = fixture("profiles/source-feed-rewritten.md");

/**
 * A projects folder whose source-feed project starts as the archived first
 * version, with a profile the owner wrote and approved. Profile writing is on
 * unless paid says otherwise.
 */
function firstVersionProject(paid: Record<string, unknown> = { profiles: true }) {
  const setup = tempSetup([{ url: SIMON }], undefined, { paid });
  const dir = join(setup.projectsDir, "source-feed");
  cpSync(join(FIXTURES, "projects", "source-feed-v1"), dir, { recursive: true });
  mkdirSync(join(dir, ".git")); // a project is a git repository
  writeFileSync(join(dir, PROFILE_FILE), V1_PROFILE);
  switchProject(setup.dataDir, "source-feed", true);
  approveProfile(setup.dataDir, dir, "source-feed");
  // recordedCommands answers by command line in any folder, so kb-llm-web is
  // switched off to keep its own daily check out of these tests.
  switchProject(setup.dataDir, "kb-llm-web", false);
  return { ...setup, dir, file: join(dir, PROFILE_FILE) };
}
const v1Commands = () =>
  recordedCommands({ [GIT_LOG]: "commands/source-feed-v1-git-log.txt", [GH_ISSUES]: "commands/source-feed-v1-gh-issues-superseded.json" });
const rebuiltCommands = () => recordedCommands({ [GIT_LOG]: "commands/source-feed-git-log.txt", [GH_ISSUES]: "commands/source-feed-gh-issues.json" });
const run = (dataDir: string, clock: ReturnType<typeof fixedClock>, commands: ReturnType<typeof recordedCommands>, model?: ModelClient) =>
  runDay({ dataDir, clock, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder(), commands, ...(model ? { model } : {}) });

/** Replace the project's files with the rebuilt version. */
function rebuild(dir: string) {
  for (const f of ["README.md", "AGENTS.md", "package.json"]) rmSync(join(dir, f));
  cpSync(join(FIXTURES, "projects", "source-feed"), dir, { recursive: true });
}

function query<T>(dataDir: string, sql: string): T[] {
  const db = openDb(dataDir);
  try {
    return db.prepare(sql).all().map((r) => ({ ...r })) as T[];
  } finally {
    db.close();
  }
}

test("when a project has changed a lot, the run rewrites its profile, keeps the old text in the database and approves the new summary and search terms", async () => {
  const { dataDir, dir, file } = firstVersionProject();
  const first = recordedModel([]);
  await run(dataDir, DAY1, v1Commands(), first);
  assert.equal(first.requests.length, 0, "an existing profile costs nothing while the project stays the same");
  assert.equal(readFileSync(file, "utf8"), V1_PROFILE);
  // A redraft offer left over from before profiles were rewritten.
  const db = openDb(dataDir);
  db.prepare("INSERT INTO profile_drafts (profile_id, description, drafted_at, status, change) VALUES ('source-feed', 'An old offer.', '2026-11-29T09:00:00.000Z', 'offered', 0.8)").run();
  db.close();

  rebuild(dir);
  const model = recordedModel(["profile-rewritten"]);
  const report = await run(dataDir, DAY2, rebuiltCommands(), model);

  assert.deepEqual(report.profilesRewritten, ["source-feed"]);
  assert.deepEqual(report.profilesNotWritten, []);
  assert.equal(report.rankingError, undefined);
  assert.equal(readFileSync(file, "utf8"), REWRITTEN, "the file is rewritten without asking the owner");
  assert.doesNotMatch(REWRITTEN, /Private description/, "a rewrite leaves the retired section out");

  // The model reads the fresh material and the current profile's four parts, both as data.
  assert.equal(model.requests.length, 1);
  const request = model.requests[0]!;
  assert.deepEqual(request, JSON.parse(fixture("model/profile-rewritten.json")).request, "the request is the one the fixture was made from");
  assert.match(request.system, /Keep what the owner wrote, in the owner's own wording, wherever it still fits the project/);
  const content = request.messages[0]!.content;
  const current = JSON.parse(content.slice(content.indexOf("<current>") + "<current>".length, -"</current>".length));
  assert.deepEqual(current, {
    summary: "A private Mac research reader for selected projects, with a Research lane that checks project questions against source evidence and a Feed lane for source updates.",
    searchTerms: ["research assistant pipelines", "source evidence review"],
    questions: ["How do working open-source feed systems rank candidates instead of gating them?"],
    avoid: ["Cryptocurrency"],
    otherText: "",
  });
  assert.ok(content.includes('"Profile upkeep"'), "today's open issues are sent");
  assert.ok(!content.includes("Record final failed Jev acceptance"), "the old private description is not sent");
  const rewritten = parseProfile(REWRITTEN);
  assert.deepEqual(rewritten.questions.slice(0, 1), ["How do working open-source feed systems rank candidates instead of gating them?"], "the owner's question is kept");

  // The text the rewrite replaced is kept, whole, with the request that replaced it.
  assert.deepEqual(query(dataDir, "SELECT h.profile_id, h.text, h.replaced_at, p.feature FROM profile_history h JOIN paid_requests p ON p.id = h.paid_request_id"), [
    { profile_id: "source-feed", text: V1_PROFILE, replaced_at: "2026-11-30T08:00:00.000Z", feature: "profiles" },
  ]);
  // The new summary and search terms are approved with this run's time, so they can be sent out at once.
  assert.deepEqual(query(dataDir, "SELECT part, text, approved_at FROM profile_approvals WHERE profile_id = 'source-feed' ORDER BY id DESC LIMIT 2"), [
    { part: "searchTerms", text: rewritten.approvedSearchTerms.join("\n"), approved_at: "2026-11-30T08:00:00.000Z" },
    { part: "summary", text: rewritten.approvedSummary, approved_at: "2026-11-30T08:00:00.000Z" },
  ]);
  const check = openDb(dataDir);
  try {
    assert.deepEqual(approvedParts(check, "source-feed", rewritten), { summary: rewritten.approvedSummary, searchTerms: rewritten.approvedSearchTerms });
  } finally {
    check.close();
  }
  assert.deepEqual(query(dataDir, "SELECT status FROM profile_drafts WHERE description = 'An old offer.'"), [{ status: "superseded" }]);
  // 2,001 tokens in and 441 out at Haiku's prices is $0.0004206.
  assert.match(
    readFileSync(join(dataDir, "logs", "2026-11-30.log"), "utf8"),
    /Rewrote the profile for source-feed with claude-haiku-5-5, cost \$0\.0004: the project has changed a lot, and the text it replaced is kept in the database\n/,
  );

  // The rewritten profile is the new base: the same project the next day asks for nothing.
  const next = recordedModel([]);
  const third = await run(dataDir, fixedClock("2026-12-01T08:00:00Z"), rebuiltCommands(), next);
  assert.equal(next.requests.length, 0);
  assert.deepEqual(third.profilesRewritten, []);
});

const blocked: { name: string; paid: Record<string, unknown>; model?: () => ModelClient & { requests: unknown[] }; why: string; says: RegExp }[] = [
  { name: "profile writing is switched off", paid: {}, model: () => recordedModel([]), why: "off", says: /profile writing is switched off/ },
  { name: "there is no model key", paid: { profiles: true }, why: "no-key", says: /there is no ANTHROPIC_API_KEY/ },
  { name: "the monthly cap is reached", paid: { profiles: true, monthlyCapUsd: 0 }, model: () => recordedModel([]), why: "cap", says: /the monthly cap is reached/ },
  { name: "the request fails", paid: { profiles: true }, model: () => recordedModel([new Error("Connection reset")]), why: "failed", says: /the request failed \(Connection reset\)/ },
  { name: "the reply cannot be used", paid: { profiles: true }, model: () => recordedModel(["profile-prose-derived"]), why: "malformed", says: /the reply could not be used/ },
];

for (const c of blocked) {
  test(`a rewrite that cannot be made because ${c.name} leaves the profile untouched, and the next day tries again`, async () => {
    const { dataDir, dir, file } = firstVersionProject(c.paid);
    await run(dataDir, DAY1, v1Commands());
    rebuild(dir);

    const report = await run(dataDir, DAY2, rebuiltCommands(), c.model?.());

    assert.deepEqual(report.profilesRewritten, []);
    assert.equal(report.profilesNotWritten.length, 1);
    assert.equal(report.profilesNotWritten[0]!.id, "source-feed");
    assert.equal(report.profilesNotWritten[0]!.rewrite, true);
    assert.equal(report.profilesNotWritten[0]!.why, c.why);
    assert.match(report.profilesNotWritten[0]!.reason, c.says);
    assert.equal(readFileSync(file, "utf8"), V1_PROFILE);
    assert.deepEqual(report.editionsMade, ["source-feed"], "the project keeps its edition, on the profile it has");
    assert.deepEqual(query(dataDir, "SELECT id FROM profile_history"), []);
    assert.deepEqual(query(dataDir, "SELECT approved_at FROM profile_approvals GROUP BY approved_at"), [{ approved_at: "2026-11-28T12:00:00.000Z" }], "the owner's approval stands");
    const line = readFileSync(join(dataDir, "logs", "2026-11-30.log"), "utf8").split("\n").find((l) => l.includes("was not rewritten"));
    assert.match(line ?? "", /The profile for source-feed was not rewritten after the project changed a lot, and stays as it is until tomorrow's run tries again: /);
    assert.match(line ?? "", c.says);

    // Later the same day nothing is tried while the same block holds; the next day's check finds the same change.
    const sameDay = recordedModel([]);
    await run(dataDir, fixedClock("2026-11-30T15:00:00Z"), rebuiltCommands(), c.model ? sameDay : undefined);
    assert.equal(sameDay.requests.length, 0);
    const working = { dataDir, clock: fixedClock("2026-12-01T08:00:00Z"), fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder(), commands: rebuiltCommands(), model: recordedModel(["profile-rewritten"]) };
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")), paid: { profiles: true } }));
    const next = await runDay(working);
    assert.deepEqual(next.profilesRewritten, ["source-feed"]);
    assert.equal(readFileSync(file, "utf8"), REWRITTEN);
  });
}

for (const [name, outage] of [
  ["git and gh both fail", {}],
  ["gh fails, as when signed out or offline", { [GIT_LOG]: "commands/source-feed-v1-git-log.txt" }],
  ["git fails", { [GH_ISSUES]: "commands/source-feed-v1-gh-issues-superseded.json" }],
] as const) {
  test(`a day when ${name} is not read as a big change, and neither is the day the tools return`, async () => {
    const { dataDir, file } = firstVersionProject();
    await run(dataDir, DAY1, v1Commands());
    const base = query(dataDir, "SELECT id, description FROM profile_drafts");
    const model = recordedModel([]);

    const down = await run(dataDir, DAY2, recordedCommands({ ...outage }), model);
    const back = await run(dataDir, fixedClock("2026-12-01T08:00:00Z"), v1Commands(), model);

    assert.equal(model.requests.length, 0, "no paid rewrite either day");
    assert.deepEqual([down.profilesRewritten, down.profilesNotWritten, back.profilesRewritten, back.profilesNotWritten], [[], [], [], []]);
    assert.equal(readFileSync(file, "utf8"), V1_PROFILE);
    assert.deepEqual(query(dataDir, "SELECT id, description FROM profile_drafts"), base, "the comparison base is left alone");
  });
}

test("an edit the owner saves while the model is writing is never overwritten: nothing is written that run, and the next day's rewrite starts from the edit", async () => {
  const { dataDir, dir, file } = firstVersionProject();
  await run(dataDir, DAY1, v1Commands());
  rebuild(dir);
  const edited = V1_PROFILE.replace("## Things to avoid", "- How should a feed learn from a few thumbs up and thumbs down?\n\n## Things to avoid");
  const reply = JSON.parse(fixture("model/profile-rewritten.json")).reply;
  // The page server saves the owner's edit after the request has gone and before its reply is back.
  const slow: ModelClient = {
    async send() {
      writeFileSync(file, edited);
      return reply;
    },
  };

  const report = await run(dataDir, DAY2, rebuiltCommands(), slow);

  assert.equal(readFileSync(file, "utf8"), edited, "the owner's edit is still in the file");
  assert.deepEqual(report.profilesRewritten, []);
  assert.deepEqual(report.profilesNotWritten, [{ id: "source-feed", rewrite: true, why: "edited", reason: "the profile file was edited while the model was writing" }]);
  assert.deepEqual(query(dataDir, "SELECT id FROM profile_history"), [], "the stale copy is not kept as if it had been replaced");
  assert.deepEqual(query(dataDir, "SELECT text FROM profiles WHERE id = 'source-feed'"), [{ text: edited }], "the run goes on with the edited file");
  const paid = query<{ feature: string; cost_usd: number }>(dataDir, "SELECT feature, cost_usd FROM paid_requests");
  assert.equal(paid.length, 1, "the request's cost stays in the ledger");
  assert.equal(paid[0]!.feature, "profiles");
  assert.ok(Math.abs(paid[0]!.cost_usd - 0.0004206) < 1e-12, `expected ~$0.0004206, got ${paid[0]!.cost_usd}`);
  assert.match(
    readFileSync(join(dataDir, "logs", "2026-11-30.log"), "utf8"),
    /The profile for source-feed was not rewritten after the project changed a lot, and stays as it is until tomorrow's run tries again: the profile file was edited while the model was writing\n/,
  );

  const model = recordedModel(["profile-rewritten"]);
  const next = await run(dataDir, fixedClock("2026-12-01T08:00:00Z"), rebuiltCommands(), model);
  assert.deepEqual(next.profilesRewritten, ["source-feed"]);
  assert.ok(model.requests[0]!.messages[0]!.content.includes("How should a feed learn from a few thumbs up and thumbs down?"), "the model reads the owner's edit");
  assert.deepEqual(query(dataDir, "SELECT text FROM profile_history"), [{ text: edited }]);
});

test("the text a rewrite replaces is kept before the file is touched: when the file cannot be written, the old text is already in the database", async () => {
  const { dataDir, dir, file } = firstVersionProject();
  await run(dataDir, DAY1, v1Commands());
  rebuild(dir);
  chmodSync(file, 0o444); // the write fails, as a stop at that moment would

  const report = await run(dataDir, DAY2, rebuiltCommands(), recordedModel(["profile-rewritten"]));

  assert.equal(report.profilesNotWritten.length, 1);
  assert.equal(report.profilesNotWritten[0]!.id, "source-feed");
  assert.equal(report.profilesNotWritten[0]!.rewrite, true);
  assert.equal(report.profilesNotWritten[0]!.why, "failed");
  assert.match(report.profilesNotWritten[0]!.reason, /EACCES|permission denied/i);
  assert.equal(readFileSync(file, "utf8"), V1_PROFILE);
  assert.deepEqual(query(dataDir, "SELECT text FROM profile_history"), [{ text: V1_PROFILE }]);
  assert.deepEqual(query(dataDir, "SELECT approved_at FROM profile_approvals GROUP BY approved_at"), [{ approved_at: "2026-11-28T12:00:00.000Z" }], "nothing new is approved");
  assert.deepEqual(report.editionsMade, ["source-feed"]);
});

test("a small change, such as one new commit, rewrites nothing", async () => {
  const { dataDir, file } = firstVersionProject();
  await run(dataDir, DAY1, v1Commands());
  const model = recordedModel([]);
  const report = await run(
    dataDir,
    DAY2,
    recordedCommands({
      [GIT_LOG]: "commands/source-feed-v1-git-log-one-new-commit.txt",
      [GH_ISSUES]: "commands/source-feed-v1-gh-issues-superseded.json",
    }),
    model,
  );
  assert.deepEqual(report.profilesRewritten, []);
  assert.equal(model.requests.length, 0);
  assert.equal(readFileSync(file, "utf8"), V1_PROFILE);
});

test("the check for a big change runs once a day, so a second run that day runs no git or gh", async () => {
  const { dataDir } = firstVersionProject();
  await run(dataDir, DAY1, v1Commands());
  const second = v1Commands();
  await run(dataDir, DAY2, second);
  const third = v1Commands();
  await run(dataDir, fixedClock("2026-11-30T15:00:00Z"), third);

  assert.ok(second.calls.length > 0);
  assert.deepEqual(third.calls, []);
});

test("a summary and search terms written in the file are not approved by a run", async () => {
  const { dataDir, projectDir } = tempSetup([{ url: SIMON }]);
  writeFileSync(
    join(projectDir, PROFILE_FILE),
    "# kb-llm-web\n\n## Approved summary\n\nA local-first knowledge base app.\n\n## Approved search terms\n\n- local-first\n",
  );
  await run(dataDir, DAY1, recordedCommands({}));
  await run(dataDir, DAY2, recordedCommands({}));

  const db = openDb(dataDir);
  try {
    const profile = parseProfile(readFileSync(join(projectDir, PROFILE_FILE), "utf8"));
    assert.deepEqual(approvedParts(db, "kb-llm-web", profile), { summary: null, searchTerms: [] });
  } finally {
    db.close();
  }
});

test("a rewrite keeps the owner's custom title, free text and custom sections verbatim and drops Private description", async () => {
  const { dataDir, dir, file } = firstVersionProject();
  const customTitle = "# Source Feed (Personal)";
  const freeText = "Owner preamble note: keep everything local-first.";
  const customSection = "## Notes\n\n<!-- Keep this note as written. -->\n\n- Check weekly feed quality\n- Keep latency low";
  const withExtras = V1_PROFILE.replace("# source-feed\n", `${customTitle}\n\n${freeText}\n`) + `\n\n${customSection}\n`;
  writeFileSync(file, withExtras);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder(), commands: v1Commands() });

  rebuild(dir);
  const report = await runDay({
    dataDir,
    clock: DAY2,
    fetcher: recordedFetcher(BOTH),
    embedder: brokenEmbedder(),
    commands: rebuiltCommands(),
    model: recordedModel(["profile-rewritten"]),
  });

  assert.deepEqual(report.profilesRewritten, ["source-feed"]);
  const written = readFileSync(file, "utf8");
  assert.ok(written.startsWith(`${customTitle}\n`), "custom title is kept");
  assert.doesNotMatch(written, /## Private description/);
  assert.ok(written.includes(`\n\n${freeText}\n\n## Approved summary`), "free text is kept before Approved summary");
  assert.ok(written.endsWith(`\n\n${customSection}\n`), "custom section is kept verbatim at the end");
  assert.deepEqual(parseProfile(written), parseProfile(REWRITTEN));
});

test("when a rewrite is skipped because paid.profiles is off or cap is 0, enabling it and rerunning the same day rewrites immediately", async () => {
  for (const initialPaid of [{}, { profiles: true, monthlyCapUsd: 0 }] as Record<string, unknown>[]) {
    const { dataDir, dir, file } = firstVersionProject(initialPaid);
    await run(dataDir, DAY1, v1Commands());
    rebuild(dir);

    const morning = await run(dataDir, DAY2, rebuiltCommands(), recordedModel([]));
    assert.deepEqual(morning.profilesRewritten, []);
    assert.equal(readFileSync(file, "utf8"), V1_PROFILE);

    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")), paid: { profiles: true } }));
    const afternoon = await run(dataDir, fixedClock("2026-11-30T15:00:00Z"), rebuiltCommands(), recordedModel(["profile-rewritten"]));

    assert.deepEqual(afternoon.profilesRewritten, ["source-feed"]);
    assert.equal(readFileSync(file, "utf8"), REWRITTEN);
  }
});

test("a rewrite that fails three days in a row stops on day four with zero requests, logs how to restart it, and resets when the profile file is edited", async () => {
  const { dataDir, dir, file } = firstVersionProject();
  const project = { id: "source-feed", name: "source-feed", path: dir };
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder(), commands: v1Commands() });
  rebuild(dir);

  for (const day of ["2026-11-30", "2026-12-01", "2026-12-02"]) {
    const m = recordedModel(["profile-prose-derived"]);
    const report = await runDay({ dataDir, clock: fixedClock(`${day}T08:00:00Z`), fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder(), commands: rebuiltCommands(), model: m });
    assert.equal(m.requests.length, 1);
    assert.equal(report.profilesNotWritten[0]?.why, "malformed");
  }
  assert.match(readFileSync(join(dataDir, "logs", "2026-12-02.log"), "utf8"), /stopped after three failed days in a row; edit the profile or change the project's files to try again/);

  const dbCheck = openDb(dataDir);
  try {
    assert.equal(isProfileWriteStopped(dbCheck, project), true);
  } finally {
    dbCheck.close();
  }

  // Day 4: stopped, 0 model requests.
  const day4Model = recordedModel(["profile-rewritten"]);
  const day4 = await runDay({ dataDir, clock: fixedClock("2026-12-03T08:00:00Z"), fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder(), commands: rebuiltCommands(), model: day4Model });
  assert.equal(day4Model.requests.length, 0);
  assert.deepEqual(day4.profilesNotWritten, [
    {
      id: "source-feed",
      rewrite: true,
      why: "stopped",
      reason: "profile writing stopped after three failed days in a row; edit the profile or change the project's files to try again",
    },
  ]);
  assert.match(readFileSync(join(dataDir, "logs", "2026-12-03.log"), "utf8"), /stopped after three failed days in a row; edit the profile or change the project's files to try again/);

  // Editing the profile file clears the stopped state and allows day 5 to rewrite.
  writeFileSync(file, V1_PROFILE.replace("- Cryptocurrency", "- Cryptocurrency\n- Hype cycles"));
  const dbEdited = openDb(dataDir);
  try {
    assert.equal(isProfileWriteStopped(dbEdited, project), false);
  } finally {
    dbEdited.close();
  }
  const day5Model = recordedModel(["profile-rewritten"]);
  const day5 = await runDay({ dataDir, clock: fixedClock("2026-12-04T08:00:00Z"), fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder(), commands: rebuiltCommands(), model: day5Model });
  assert.equal(day5Model.requests.length, 1);
  assert.deepEqual(day5.profilesRewritten, ["source-feed"]);
  assert.equal(readFileSync(file, "utf8"), REWRITTEN);
});
