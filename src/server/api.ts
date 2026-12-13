// What the page's interface returns. The response shapes live in
// web/api-types.ts so the page and the server share one definition.
import type { Db } from "../engine/db.ts";
import type { Clock } from "../engine/clock.ts";
import { localDate } from "../engine/clock.ts";
import { editionSize, readConfig, setEditionSize, type Config, type ProjectConfig } from "../engine/config.ts";
import { EDITION_SIZE, getEdition } from "../engine/editions.ts";
import { formatAge } from "../engine/age.ts";
import { needsProfile, readProjectProfile } from "../engine/profile.ts";
import { discoverProjects } from "../engine/projects/discover.ts";
import { isProfileWriteStopped } from "../engine/projects/profile-upkeep.ts";
import { focusedSearchOn, setFeedSwitch, setFocusedSearch, switchedOn } from "../engine/projects/switches.ts";
import { followedSources, type SourceRow } from "../engine/sources.ts";
import { REACTIONS, setReaction, wasShown, type Reaction } from "../engine/reactions.ts";
import { listSaved } from "../engine/saved.ts";
import { secretNames } from "../engine/secrets.ts";
import { monthOf, monthSpend } from "../engine/paid/ledger.ts";
import { typicalCostUsd } from "../engine/paid/prices.ts";
import { currentBriefing } from "../engine/briefings/briefings.ts";
import { BRIEFING_MODEL, REWRITE_MODEL } from "../engine/briefings/briefing-prompt.ts";
import type {
  FoundItemsResponse,
  MomentView,
  PaidResponse,
  ProjectView,
  ProjectsResponse,
  ReactionResponse,
  SavedResponse,
  SearchesResponse,
  SourceView,
  SourcesResponse,
  TodayResponse,
} from "../../web/api-types.ts";

/**
 * One day's editions (today unless date is given) for the switched-on profiles, or for one
 * profile when profileId is given, with the earlier dates that have editions, newest first.
 */
export function todayView(
  db: Db,
  dataDir: string,
  clock: Clock,
  profileId?: string,
  date?: string,
): Omit<TodayResponse, "refreshing" | "lastRunAt"> {
  const today = localDate(clock.now(), readConfig(dataDir).timeZone);
  const day = date ?? today;
  const on = switchedOn(db);
  const profiles = (db.prepare("SELECT id, name FROM profiles ORDER BY name").all() as { id: string; name: string }[]).filter(
    (p) => on.has(p.id) && (profileId === undefined || p.id === profileId),
  );
  const editions = profiles.flatMap((profile) => {
    const edition = getEdition(db, clock, profile.id, day);
    return edition ? [{ profile, date: day, size: edition.size, notice: edition.notice, entries: edition.entries.map((e) => ({ ...e, briefing: currentBriefing(db, profile.id, e.itemId) })) }] : [];
  });
  const ids = profiles.map((p) => p.id);
  const earlierDates = (
    db
      .prepare(
        `SELECT DISTINCT date FROM editions WHERE date < ? AND profile_id IN (SELECT value FROM json_each(?))
         ORDER BY date DESC LIMIT ${EARLIER_DATES}`,
      )
      .all(day, JSON.stringify(ids)) as { date: string }[]
  ).map((r) => r.date);
  return { date: day, today, earlierDates, editions };
}

/** How many earlier dates the page is offered at once. */
const EARLIER_DATES = 60;

/** True for a real calendar date written YYYY-MM-DD. */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

export function projectsView(db: Db, dataDir: string): ProjectsResponse {
  const config = readConfig(dataDir);
  const folder = config.projectsFolder;
  return { folder: folder ?? null, projects: discoverProjects(folder).map((p) => projectView(db, config, p)) };
}

/**
 * Switches a project's feed, or its focused search, on or off, or sets how many
 * items its next edition holds. Returns undefined if no such project is in the folder.
 */
export function updateProject(
  db: Db,
  dataDir: string,
  clock: Clock,
  id: string,
  change: { on?: boolean; focusedSearch?: boolean; editionSize?: number },
): ProjectView | undefined {
  const project = discoverProjects(readConfig(dataDir).projectsFolder).find((p) => p.id === id);
  if (!project) return undefined;
  if (change.on !== undefined) setFeedSwitch(db, id, change.on, clock.now());
  if (change.focusedSearch !== undefined) setFocusedSearch(db, id, change.focusedSearch, clock.now());
  if (change.editionSize !== undefined) setEditionSize(dataDir, id, change.editionSize);
  return projectView(db, readConfig(dataDir), project);
}

function projectView(db: Db, config: Config, project: ProjectConfig): ProjectView {
  const text = readProjectProfile(project);
  return {
    id: project.id,
    name: project.name,
    on: switchedOn(db).has(project.id),
    hasProfile: text !== undefined,
    profileEmpty: text !== undefined && needsProfile(text),
    profileWriting: config.paid.profiles,
    profileWriteStopped: isProfileWriteStopped(db, project),
    focusedSearch: focusedSearchOn(db).has(project.id),
    editionSize: editionSize(config, project.id, EDITION_SIZE),
  };
}

/** The days focused search ran for one profile, newest first, each with how many different items they found, and the days the model wrote none. */
export function searchesView(db: Db, profileId: string): SearchesResponse {
  const days = db
    .prepare(
      `SELECT COALESCE(s.date, q.date) AS date, COUNT(DISTINCT r.item_id) AS items
       FROM searches s JOIN query_sets q ON q.id = s.query_set_id LEFT JOIN search_results r ON r.search_id = s.id
       WHERE s.profile_id = ? GROUP BY 1 ORDER BY 1 DESC LIMIT 60`,
    )
    .all(profileId)
    .map((r) => ({ ...r }) as SearchesResponse["days"][number]);
  const failedDays = db
    .prepare("SELECT date, reason FROM query_sets WHERE profile_id = ? AND status != 'written' ORDER BY date DESC LIMIT 30")
    .all(profileId)
    .map((r) => ({ ...r }) as { date: string; reason: string });
  return { days, failedDays };
}

/** The items one day's focused searches found for a profile, each once, best ranking score first; unranked items come last. */
export function foundItemsView(db: Db, profileId: string, date: string): FoundItemsResponse {
  const items = db
    .prepare(
      `SELECT itemId, title, url, publishedAt, score FROM (
         SELECT i.id AS itemId, i.title, i.url, i.published_at AS publishedAt,
                CASE WHEN sh.item_id IS NOT NULL THEN sh.score ELSE sc.score END AS score
         FROM items i
         LEFT JOIN score_history sh ON sh.item_id = i.id AND sh.profile_id = ?1 AND sh.date = ?2
         LEFT JOIN scores sc ON sc.item_id = i.id AND sc.profile_id = ?1
         WHERE i.id IN (
           SELECT r.item_id FROM search_results r JOIN searches s ON s.id = r.search_id JOIN query_sets q ON q.id = s.query_set_id
           WHERE s.profile_id = ?1 AND COALESCE(s.date, q.date) = ?2)
       ) ORDER BY score IS NULL, score DESC, itemId`,
    )
    .all(profileId, date)
    .map((r) => ({ ...r }) as FoundItemsResponse["items"][number]);
  return { date, items };
}

export type ApiResult<T> = { status: 200; body: T } | { status: 400 | 404; body: { error: string } };

/** POST /api/reaction: set or undo a profile's thumbs up or down on an item shown to it. */
export function reactionView(db: Db, clock: Clock, input: unknown): ApiResult<ReactionResponse> {
  const { profileId, itemId, reaction } = (input ?? {}) as Record<string, unknown>;
  if (typeof profileId !== "string" || !Number.isInteger(itemId) || !REACTIONS.includes(reaction as Reaction)) {
    return { status: 400, body: { error: "Expected profileId, itemId and a reaction of up, down or neutral." } };
  }
  if (!wasShown(db, profileId, itemId as number)) {
    return { status: 404, body: { error: "That item was not shown to that profile." } };
  }
  setReaction(db, profileId, itemId as number, reaction as Reaction, clock.now());
  return { status: 200, body: { profileId, itemId: itemId as number, reaction: reaction as Reaction } };
}

export function savedView(db: Db, clock: Clock, query: string): SavedResponse {
  return { entries: listSaved(db, clock, query) };
}

export function sourcesView(db: Db, clock: Clock): SourcesResponse {
  const now = clock.now();
  const byName = (s: SourceRow) => (s.name ?? s.url).toLowerCase();
  const sources = followedSources(db).sort((a, b) => byName(a).localeCompare(byName(b)));
  return { sources: sources.map((s) => sourceView(s, now)) };
}

export function sourceView(s: SourceRow, now: Date): SourceView {
  const moment = (at: string | null): MomentView | null => (at ? { at, age: formatAge(new Date(at), now) } : null);
  const health =
    !s.lastSuccessAt && !s.lastFailureAt ? "new" : s.lastFailureAt && (!s.lastSuccessAt || s.lastFailureAt > s.lastSuccessAt) ? "failing" : "healthy";
  return {
    id: s.id,
    url: s.url,
    name: s.name,
    health,
    lastSuccess: moment(s.lastSuccessAt),
    lastFailure: moment(s.lastFailureAt),
    lastItem: moment(s.lastItemAt),
    failureCount: s.failureCount,
  };
}

export function paidView(db: Db, dataDir: string, clock: Clock, secretsFile: string): PaidResponse {
  const config = readConfig(dataDir);
  const spend = monthSpend(db, monthOf(clock.now(), config.timeZone));
  const keys = secretNames(secretsFile);
  return {
    month: spend.month,
    capUsd: config.paid.monthlyCapUsd,
    spent: { knownUsd: spend.knownUsd, unknownRequests: spend.unknownRequests },
    features: [
      { id: "notes", name: "Two-line notes", on: config.paid.notes, key: "ANTHROPIC_API_KEY", keyPresent: keys.has("ANTHROPIC_API_KEY") },
      { id: "briefings", name: "Briefings", on: config.paid.briefings, key: "ANTHROPIC_API_KEY", keyPresent: keys.has("ANTHROPIC_API_KEY") },
      {
        id: "focusedSearch",
        name: "Focused search",
        on: config.paid.focusedSearch,
        key: "PARALLEL_API_KEY",
        keyPresent: keys.has("PARALLEL_API_KEY"),
        moreKeys: [{ key: "ANTHROPIC_API_KEY", keyPresent: keys.has("ANTHROPIC_API_KEY") }],
      },
      { id: "scoring", name: "Usefulness scoring", on: config.paid.scoring, key: "TYPESAFE_API_KEY", keyPresent: keys.has("TYPESAFE_API_KEY") },
      { id: "profiles", name: "Profile writing", on: config.paid.profiles, key: "ANTHROPIC_API_KEY", keyPresent: keys.has("ANTHROPIC_API_KEY") },
    ],
    briefingCostUsd: { write: typicalCostUsd(BRIEFING_MODEL), rewrite: typicalCostUsd(REWRITE_MODEL) },
  };
}
