// The run command: does all due work for today and is safe to run again.
// Everything outside the engine (time, network, local tools, data folder) is passed in.
import type { Clock } from "./clock.ts";
import { localDate } from "./clock.ts";
import type { Fetcher } from "./net/fetcher.ts";
import type { Embedder } from "./embed/embedder.ts";
import { openDb } from "./db.ts";
import { editionSize as configuredSize, focusedSearchSettings, readConfig } from "./config.ts";
import { needsProfile, readProjectProfile } from "./profile.ts";
import { collectSource } from "./collect.ts";
import { EDITION_SIZE, makeEdition } from "./editions.ts";
import { keepScoreHistory, rank } from "./rank.ts";
import { isRepositorySearch, repositorySearches } from "./repository-search.ts";
import { discoverProjects } from "./projects/discover.ts";
import { switchedOn } from "./projects/switches.ts";
import { changedALot, markChecked, storeProfile } from "./projects/profile-upkeep.ts";
import { rewriteProfile, shouldMarkChecked, STOPPED_REASON, writeFirstProfile, type NotWritten, type ProfileWriteResult } from "./projects/write-profile.ts";
import { noCommands, type CommandRunner } from "./projects/command-runner.ts";
import { openRunLog } from "./run-log.ts";
import { addUnseenSources, dropLongFailing, followedSources, isDue } from "./sources.ts";
import { sourceKind } from "./feeds/source-kinds.ts";
import { createPacer, realWait, type Wait } from "./pace.ts";
import type { ModelClient } from "./model/model-client.ts";
import { writeNotes, type NotesReport } from "./notes.ts";
import { monthOf } from "./paid/ledger.ts";
import { formatUsd } from "./paid/prices.ts";
import type { SearchClient } from "./search/search-client.ts";
import { runFocusedSearch, type FocusedSearchReport } from "./focused-search.ts";
import { focusedSearchOn } from "./projects/switches.ts";
import { buildBrief } from "./projects/brief.ts";
import type { Scorer } from "./score/scorer.ts";
import { applyUsefulness, rateUsefulness, type ScoringReport } from "./score/usefulness.ts";

/**
 * commands runs git and gh to gather a project's commit and issue titles; without it, only the project's files are read.
 * `model` is absent when the owner has no model key; paid model work is then skipped.
 * wait spaces requests to rate-limited services (arXiv, Hugging Face, Hacker News search); tests pass one that only records.
 * `search` (web search for focused search) is absent when the owner has no search key.
 * `scorer` (the second ranking stage) is absent when the owner has no scorer key; editions then use local scores alone.
 */
export type RunDeps = {
  dataDir: string;
  clock: Clock;
  fetcher: Fetcher;
  embedder: Embedder;
  commands?: CommandRunner;
  model?: ModelClient;
  scorer?: Scorer;
  wait?: Wait;
  search?: SearchClient;
};
export type RunReport = {
  date: string;
  projectsFound: string[];
  /** Projects that had no profile file and got one written by the model this run. */
  profilesWritten: string[];
  /** Profiles written again because their project changed a lot; the text replaced is kept in the database. */
  profilesRewritten: string[];
  /** Profiles the model could not write or rewrite this run, and why. A project without a profile is left out of the run. */
  profilesNotWritten: { id: string; rewrite: boolean; why: NotWritten; reason: string }[];
  newItems: number;
  editionsMade: string[];
  failedSources: { url: string; error: string }[];
  /** Sources skipped because they are waiting out a retry delay after failing. */
  deferredSources: { url: string; nextAttemptAt: string }[];
  /** Set when the local model could not score; editions were then made without closeness. */
  rankingError?: string;
  /** True when this run continued an earlier run that was interrupted. */
  resumed: boolean;
  /** The second ranking stage: requests sent, candidates rated, and why it stopped early. */
  scoring: ScoringReport;
  notes: NotesReport;
  focusedSearch: FocusedSearchReport;
};

export async function runDay({ dataDir, clock, fetcher, embedder, commands = noCommands, model, search, scorer, wait = realWait }: RunDeps): Promise<RunReport> {
  const config = readConfig(dataDir);
  const db = openDb(dataDir);
  try {
    const now = clock.now();
    const date = localDate(now, config.timeZone);
    const found = discoverProjects(config.projectsFolder);
    const on = switchedOn(db);
    const projects = found.filter((p) => on.has(p.id));
    const profilesWritten: string[] = [];
    const profilesRewritten: string[] = [];
    const profilesNotWritten: RunReport["profilesNotWritten"] = [];
    const profiles: { id: string; text: string }[] = [];
    const searchOn = focusedSearchOn(db);
    const searchTargets: { profileId: string; brief: () => ReturnType<typeof buildBrief> }[] = [];
    const log = openRunLog(dataDir, clock, config.timeZone);
    // An unfinished run for today was interrupted: continue it, skipping the
    // profile steps and sources it already finished. Otherwise start a fresh run.
    const unfinished = db.prepare("SELECT id FROM runs WHERE date = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1").get(date) as
      | { id: number }
      | undefined;
    const runId = unfinished
      ? unfinished.id
      : Number(db.prepare("INSERT INTO runs (date, started_at) VALUES (?, ?)").run(date, now.toISOString()).lastInsertRowid);
    if (!unfinished) log.write("Run started");
    const done = new Set(
      (db.prepare("SELECT step FROM run_steps WHERE run_id = ?").all(runId) as { step: string }[]).map((r) => r.step),
    );
    const markDone = db.prepare("INSERT OR IGNORE INTO run_steps (run_id, step, done_at) VALUES (?, ?, ?)");
    const writing = { paid: config.paid, model, commands, date, month: monthOf(now, config.timeZone), now };
    // A failure inside profile writing is one more reason nothing was written; it never stops the run.
    const attempt = (work: Promise<ProfileWriteResult>) =>
      work.catch((err: unknown): ProfileWriteResult => ({ status: "failed", reason: err instanceof Error ? err.message : String(err) }));
    const charge = (r: { model: string; costUsd: number | null }) => `${r.model}, ${r.costUsd === null ? "cost not reported" : `cost ${formatUsd(r.costUsd)}`}`;
    // The projects with a profile: only they are searched for, ranked and given an edition.
    const activeProjects: typeof projects = [];
    for (const project of projects) {
      const step = `profile ${project.id}`;
      let text = readProjectProfile(project);
      if (done.has(step)) {
        if (needsProfile(text)) continue;
        storeProfile(db, project, text!, now);
      } else {
        if (needsProfile(text)) {
          const result = await attempt(writeFirstProfile(db, project, writing, text));
          markDone.run(runId, step, clock.now().toISOString());
          if (result.status !== "written") {
            profilesNotWritten.push({ id: project.id, rewrite: false, why: result.status, reason: result.reason });
            log.write(`No profile was written for ${project.id}, so it has no edition this run: ${result.reason}`);
            if (result.stoppedNow) log.write(`For ${project.id}, ${STOPPED_REASON}`);
            continue;
          }
          text = result.text;
          profilesWritten.push(project.id);
          log.write(`Wrote a profile for ${project.id} with ${charge(result)}`);
        } else {
          storeProfile(db, project, text!, now);
          const changed = await changedALot(db, project, commands, date, now);
          if (changed) {
            const result = await attempt(rewriteProfile(db, project, text!, changed, writing));
            if (result.status === "written") {
              text = result.text;
              profilesRewritten.push(project.id);
              log.write(`Rewrote the profile for ${project.id} with ${charge(result)}: the project has changed a lot, and the text it replaced is kept in the database`);
            } else {
              if (shouldMarkChecked(result.status)) markChecked(db, project.id, date);
              profilesNotWritten.push({ id: project.id, rewrite: true, why: result.status, reason: result.reason });
              if (result.status === "stopped") {
                log.write(`The profile for ${project.id} was not rewritten: ${result.reason}`);
              } else if (result.stoppedNow) {
                log.write(`The profile for ${project.id} was not rewritten after the project changed a lot: ${result.reason}`);
                log.write(`For ${project.id}, ${STOPPED_REASON}`);
              } else {
                log.write(`The profile for ${project.id} was not rewritten after the project changed a lot, and stays as it is until tomorrow's run tries again: ${result.reason}`);
              }
              // The owner may have saved an edit meanwhile: the run goes on with the file as it now is.
              text = readProjectProfile(project) ?? text!;
              storeProfile(db, project, text, now);
            }
          }
          markDone.run(runId, step, clock.now().toISOString());
        }
      }
      activeProjects.push(project);
      profiles.push({ id: project.id, text: text! });
      const profileText = text!;
      if (searchOn.has(project.id)) searchTargets.push({ profileId: project.id, brief: () => buildBrief(db, project, profileText, commands) });
    }
    // The followed list lives in the sources table; config only adds sources it has never seen.
    addUnseenSources(db, config.feeds);
    // Each approved search term of a switched-on profile is a followed GitHub repository search (user story 20).
    // A followed search whose term is not approved today is not fetched: its text must not leave the Mac.
    const repoSearches = config.repositorySearch ? repositorySearches(db, profiles) : [];
    addUnseenSources(db, repoSearches);
    const searchable = new Set(repoSearches.map((s) => s.url));
    const sources = followedSources(db).filter((s) => !isRepositorySearch(s.url) || searchable.has(s.url));
    if (unfinished) {
      const already = sources.filter((s) => done.has(`collect ${s.url}`)).length;
      log.write(`Run resumed: ${already} of ${sources.length} sources already collected`);
    }
    const pacer = createPacer(clock, wait);
    const collected = { newItems: 0, failedSources: [] as RunReport["failedSources"], deferredSources: [] as RunReport["deferredSources"] };
    for (const source of sources) {
      if (done.has(`collect ${source.url}`)) continue;
      if (!isDue(source, clock.now())) {
        collected.deferredSources.push({ url: source.url, nextAttemptAt: source.nextAttemptAt! });
        log.write(`Waiting to retry ${source.url} after ${source.nextAttemptAt}`);
        continue;
      }
      await pacer.before(serviceOf(source.url));
      const result = await collectSource(db, source, fetcher, clock.now());
      markDone.run(runId, `collect ${source.url}`, clock.now().toISOString());
      if ("error" in result) {
        collected.failedSources.push({ url: source.url, error: result.error });
        log.write(`Skipped ${source.url}: ${result.error}`);
      } else {
        collected.newItems += result.newItems;
        log.write(`Collected ${source.url}: ${result.newItems} new items`);
      }
    }
    for (const url of dropLongFailing(db, clock.now())) log.write(`Stopped following ${url}: it has failed for a month`);
    // Focused search adds its results to the pool before ranking, so they are ranked with everything else.
    const focusedSearch = await runFocusedSearch(db, {
      paid: config.paid,
      model,
      search,
      fetcher,
      pace: (service) => pacer.before(service),
      settings: (profileId) => focusedSearchSettings(config, profileId),
      targets: searchTargets,
      date,
      month: monthOf(now, config.timeZone),
      now: () => clock.now(),
      log: (message) => log.write(message),
    });
    if (focusedSearch.stopped === "no-key" || focusedSearch.stopped === "cap") {
      log.write(
        `Focused search stopped: ${focusedSearch.stopped === "cap" ? "monthly cap reached" : "ANTHROPIC_API_KEY and PARALLEL_API_KEY are both needed in the secrets file"}`,
      );
    }
    const ranked = await rank(db, profiles, embedder, clock.now());
    if (ranked.error) log.write(`Not ranked by closeness, editions are newest first: ${ranked.error}`);
    // The profile's questions go to the scorer only where focused search is on (owner decision, spec #54).
    const withQuestions = config.paid.focusedSearch ? searchOn : new Set<string>();
    const scoring = await rateUsefulness(db, {
      paid: config.paid,
      scoring: config.scoring,
      scorer,
      profiles,
      withQuestions,
      ranked: !ranked.error,
      date,
      month: monthOf(now, config.timeZone),
      now: clock.now(),
    });
    if (!ranked.error) {
      applyUsefulness(db, profiles, config.scoring.weight, withQuestions);
      keepScoreHistory(db, profiles, date);
    }
    if (scoring.requests > 0 || scoring.stopped === "cap" || scoring.stopped === "no-key") {
      const why = { off: "", "not-ranked": "", "no-key": " (no TYPESAFE_API_KEY in the secrets file)", cap: " (monthly cap reached)" };
      log.write(
        `Usefulness: ${scoring.rated} of ${scoring.sent} candidates rated from ${scoring.requests} paid requests${scoring.stopped ? why[scoring.stopped] : ""}`,
      );
    }
    const editionsMade: string[] = [];
    for (const p of activeProjects) {
      if (makeEdition(db, p.id, date, now, { size: configuredSize(config, p.id, EDITION_SIZE), timeZone: config.timeZone })) {
        editionsMade.push(p.id);
        log.write(`Made the edition for ${p.id}: ${editionSize(db, p.id, date)} items`);
      } else {
        log.write(`The edition for ${p.id} was already made today`);
      }
    }
    const notes = await writeNotes(db, {
      paid: config.paid,
      model,
      profileIds: activeProjects.map((p) => p.id),
      date,
      month: monthOf(now, config.timeZone),
      now: clock.now(),
    });
    if (notes.requests > 0 || notes.stopped === "cap" || notes.stopped === "no-key") {
      const why = { off: "", "no-key": " (no ANTHROPIC_API_KEY in the secrets file)", cap: " (monthly cap reached)" };
      log.write(`Notes: ${notes.written} written from ${notes.requests} paid requests${notes.stopped ? why[notes.stopped] : ""}`);
    }
    db.prepare("UPDATE runs SET finished_at = ? WHERE id = ?").run(clock.now().toISOString(), runId);
    log.write("Run finished");
    return {
      date,
      projectsFound: found.map((p) => p.id),
      profilesWritten,
      profilesRewritten,
      profilesNotWritten,
      newItems: collected.newItems,
      editionsMade,
      failedSources: collected.failedSources,
      deferredSources: collected.deferredSources,
      resumed: Boolean(unfinished),
      ...(ranked.error ? { rankingError: ranked.error } : {}),
      scoring,
      notes,
      focusedSearch,
    };
  } finally {
    db.close();
  }
}

function editionSize(db: ReturnType<typeof openDb>, profileId: string, date: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM edition_entries e JOIN editions d ON d.id = e.edition_id WHERE d.profile_id = ? AND d.date = ?")
    .get(profileId, date) as { n: number };
  return row.n;
}

/** The rate-limited service a source belongs to, if any. A malformed address has none; collecting it fails on its own. */
function serviceOf(url: string) {
  try {
    return sourceKind(url).service;
  } catch {
    return undefined;
  }
}
