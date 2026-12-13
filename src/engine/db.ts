// The engine's one local database (built-in node:sqlite), kept in the data folder.
// Schema changes are append-only migrations: add a new entry to MIGRATIONS,
// never edit a shipped one. PRAGMA user_version records how many have run.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS: string[] = [
  // 1: walking skeleton (#56)
  `
  CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    name TEXT,
    last_success_at TEXT,
    last_failure_at TEXT,
    last_error TEXT
  );
  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    canonical_url TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    summary TEXT,
    published_at TEXT,
    first_seen_at TEXT NOT NULL,
    source_id INTEGER NOT NULL REFERENCES sources(id)
  );
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    location TEXT,
    text TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE editions (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    date TEXT NOT NULL,
    made_at TEXT NOT NULL,
    UNIQUE (profile_id, date)
  );
  CREATE TABLE edition_entries (
    edition_id INTEGER NOT NULL REFERENCES editions(id),
    position INTEGER NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    PRIMARY KEY (edition_id, position)
  );
  `,
  // 2: reactions (#59). reactions holds each profile's current thumbs up or
  // down per item and is what learning reads; undo deletes the row. No row
  // means neutral. reaction_events keeps every change, including undos, for
  // the record; learning must not read it.
  `
  CREATE TABLE reactions (
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    reaction TEXT NOT NULL CHECK (reaction IN ('up', 'down')),
    reacted_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, item_id)
  );
  CREATE TABLE reaction_events (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    reaction TEXT NOT NULL CHECK (reaction IN ('up', 'down', 'neutral')),
    at TEXT NOT NULL
  );
  `,
  // 3: run progress, so an interrupted run resumes (#72)
  `
  CREATE TABLE runs (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE TABLE run_steps (
    run_id INTEGER NOT NULL REFERENCES runs(id),
    step TEXT NOT NULL,
    done_at TEXT NOT NULL,
    PRIMARY KEY (run_id, step)
  );
  `,
  // 4: saved entries (#60). A bookmark per profile and item; not a reaction.
  `
  CREATE TABLE saved_entries (
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    saved_at TEXT NOT NULL,
    edition_date TEXT NOT NULL,
    PRIMARY KEY (profile_id, item_id)
  );
  `,
  // 5: local closeness ranking (#57)
  `
  CREATE TABLE embeddings (
    item_id INTEGER NOT NULL REFERENCES items(id),
    model TEXT NOT NULL,
    vector BLOB NOT NULL,
    PRIMARY KEY (item_id, model)
  );
  CREATE TABLE scores (
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    score REAL,
    parts TEXT NOT NULL,
    scored_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, item_id)
  );
  ALTER TABLE edition_entries ADD COLUMN why TEXT;
  `,
  // 6: projects folder and the per-profile feed switch (#58)
  `
  CREATE TABLE feed_switches (
    profile_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL,
    changed_at TEXT NOT NULL
  );
  `,
  // 7: followed sources and source health (#63)
  `
  ALTER TABLE sources ADD COLUMN followed INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE sources ADD COLUMN failure_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sources ADD COLUMN next_attempt_at TEXT;
  ALTER TABLE sources ADD COLUMN last_item_at TEXT;
  `,
  // 8: paid requests and two-line notes (#65)
  `
  CREATE TABLE paid_requests (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    month TEXT NOT NULL,
    service TEXT NOT NULL,
    feature TEXT NOT NULL,
    model TEXT,
    request TEXT NOT NULL,
    reply TEXT,
    error TEXT,
    cost_usd REAL,
    max_cost_usd REAL NOT NULL
  );
  CREATE INDEX paid_requests_month ON paid_requests (month);
  CREATE TABLE notes (
    edition_id INTEGER NOT NULL REFERENCES editions(id),
    position INTEGER NOT NULL,
    status TEXT NOT NULL,
    text TEXT,
    reason TEXT,
    paid_request_id INTEGER REFERENCES paid_requests(id),
    PRIMARY KEY (edition_id, position)
  );
  `,
  // 9: selection rules (#61). size: the places the edition had; empty_reason: why an
  // empty edition is empty ('nothing-collected' or 'all-shown'); from_earlier_day: the
  // item was collected before the edition's date, as on a thin day.
  `
  ALTER TABLE editions ADD COLUMN size INTEGER;
  ALTER TABLE editions ADD COLUMN empty_reason TEXT;
  ALTER TABLE edition_entries ADD COLUMN from_earlier_day INTEGER NOT NULL DEFAULT 0;
  `,
  // 10: more source types (#64). title_key is the normalised title that merges the
  // same item arriving under two links; collect.ts fills it for older rows.
  `
  ALTER TABLE items ADD COLUMN title_key TEXT;
  CREATE INDEX items_title_key ON items (title_key);
  `,
  // 11: briefings written on request (#69)
  `
  CREATE TABLE briefings (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    rewrite INTEGER NOT NULL,
    model TEXT NOT NULL,
    sections TEXT NOT NULL,
    reading TEXT NOT NULL,
    cost_usd REAL,
    paid_request_id INTEGER NOT NULL REFERENCES paid_requests(id),
    written_at TEXT NOT NULL,
    UNIQUE (profile_id, item_id, rewrite)
  );
  `,
  // 12: profile upkeep (#73). profile_approvals records each explicit owner
  // approval of the summary or search terms, with the exact text approved.
  // profile_drafts keeps every drafted private description: the base the owner
  // started from, and redrafts offered, accepted, dismissed or superseded.
  `
  CREATE TABLE profile_approvals (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    part TEXT NOT NULL CHECK (part IN ('summary', 'searchTerms')),
    text TEXT NOT NULL,
    approved_at TEXT NOT NULL
  );
  CREATE TABLE profile_drafts (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    description TEXT NOT NULL,
    drafted_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('base', 'offered', 'accepted', 'dismissed', 'superseded')),
    change REAL
  );
  CREATE TABLE profile_draft_checks (
    profile_id TEXT PRIMARY KEY REFERENCES profiles(id),
    checked_on TEXT NOT NULL
  );
  `,
  // 13: focused search (#67). The owner's per-profile switch; each day's query
  // set written by the model (with the brief it read); every search with the
  // issue or question behind it; and which pool items each search found.
  `
  CREATE TABLE focused_search_switches (
    profile_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL,
    changed_at TEXT NOT NULL
  );
  CREATE TABLE query_sets (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    date TEXT NOT NULL,
    written_at TEXT NOT NULL,
    brief TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    paid_request_id INTEGER REFERENCES paid_requests(id)
  );
  CREATE INDEX query_sets_profile_date ON query_sets (profile_id, date);
  CREATE TABLE searches (
    id INTEGER PRIMARY KEY,
    query_set_id INTEGER NOT NULL REFERENCES query_sets(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    kind TEXT NOT NULL,
    query TEXT NOT NULL,
    objective TEXT NOT NULL,
    answers TEXT NOT NULL,
    service TEXT NOT NULL,
    status TEXT NOT NULL,
    ran_at TEXT,
    error TEXT,
    result_count INTEGER,
    new_items INTEGER,
    paid_request_id INTEGER REFERENCES paid_requests(id)
  );
  CREATE TABLE search_results (
    search_id INTEGER NOT NULL REFERENCES searches(id),
    position INTEGER NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    PRIMARY KEY (search_id, position)
  );
  CREATE INDEX search_results_item ON search_results (item_id);
  `,
  // 14: usefulness ratings from the second ranking stage (#66). One row per
  // profile, item and day the item was sent to the scorer. status is rated,
  // missing, malformed or failed; only rated rows have a score. summary_hash
  // ties a rating to the approved summary it was judged against.
  `
  CREATE TABLE usefulness (
    profile_id TEXT NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    date TEXT NOT NULL,
    rated_at TEXT NOT NULL,
    summary_hash TEXT NOT NULL,
    status TEXT NOT NULL,
    score REAL,
    reason TEXT,
    model TEXT NOT NULL,
    paid_request_id INTEGER REFERENCES paid_requests(id),
    PRIMARY KEY (profile_id, item_id, date)
  );
  `,
  // 15: the standing query set (#68). A query set is now either the weekly
  // full rewrite or a top-up for a change in the brief. Each written query is a
  // standing query, reused until a rewrite retires it; each row in searches is
  // one run of a standing query on one service (parallel, arxiv, github, hn) on
  // one day, with the date bound it asked for. Older rows become standing queries.
  `
  ALTER TABLE query_sets ADD COLUMN kind TEXT NOT NULL DEFAULT 'full';
  CREATE TABLE standing_queries (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    query_set_id INTEGER NOT NULL REFERENCES query_sets(id),
    kind TEXT NOT NULL,
    query TEXT NOT NULL,
    objective TEXT NOT NULL,
    answers TEXT NOT NULL,
    written_on TEXT NOT NULL,
    retired_on TEXT
  );
  CREATE INDEX standing_queries_profile ON standing_queries (profile_id, retired_on);
  ALTER TABLE searches ADD COLUMN standing_query_id INTEGER REFERENCES standing_queries(id);
  ALTER TABLE searches ADD COLUMN date TEXT;
  ALTER TABLE searches ADD COLUMN since TEXT;
  INSERT INTO standing_queries (profile_id, query_set_id, kind, query, objective, answers, written_on, retired_on)
    SELECT s.profile_id, s.query_set_id, s.kind, s.query, s.objective, s.answers, q.date,
           CASE WHEN q.id = (SELECT MAX(l.id) FROM query_sets l WHERE l.profile_id = q.profile_id AND l.status = 'written') THEN NULL ELSE q.date END
    FROM searches s JOIN query_sets q ON q.id = s.query_set_id ORDER BY s.id;
  UPDATE searches SET
    date = (SELECT q.date FROM query_sets q WHERE q.id = searches.query_set_id),
    standing_query_id = (SELECT MIN(sq.id) FROM standing_queries sq WHERE sq.query_set_id = searches.query_set_id AND sq.query = searches.query);
  CREATE INDEX searches_standing ON searches (standing_query_id, date);
  `,
  // 16: score history. scores holds each item's latest score per profile;
  // score_history keeps one copy per profile, item and run date, so every
  // breakdown is kept. A rerun on the same date replaces that date's row.
  // Existing scores are copied in under the date they were scored.
  `
  CREATE TABLE score_history (
    profile_id TEXT NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    date TEXT NOT NULL,
    score REAL,
    parts TEXT NOT NULL,
    scored_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, item_id, date)
  );
  INSERT INTO score_history (profile_id, item_id, date, score, parts, scored_at)
    SELECT profile_id, item_id, substr(scored_at, 1, 10), score, parts, scored_at FROM scores;
  `,
  // 17: focused-search finds stay with their own project. search_only = 1 marks an
  // item that only focused search brought in; it is a candidate only for the
  // profiles whose searches found it (candidates.ts). A followed source that
  // brings the same item in clears the mark, and the item is shared again.
  // Existing items whose kept source is a search website start marked.
  `
  ALTER TABLE items ADD COLUMN search_only INTEGER NOT NULL DEFAULT 0;
  UPDATE items SET search_only = 1 WHERE source_id IN (SELECT id FROM sources WHERE url LIKE 'search:%');
  `,
  // 18: failing_since is when a source's current run of failures began; a success
  // clears it. A source that has failed for a month is no longer followed (sources.ts).
  // Sources already failing start from their last failure.
  `
  ALTER TABLE sources ADD COLUMN failing_since TEXT;
  UPDATE sources SET failing_since = last_failure_at WHERE failure_count > 0;
  `,
  // 19: profile writing by a model. A profile the run rewrites, because the project
  // changed a lot, replaces the whole file; profile_history keeps the text it
  // replaced, with the paid request that wrote the new one. profile_drafts
  // (migration 12) now holds the project material each profile was written from.
  `
  CREATE TABLE profile_history (
    id INTEGER PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    text TEXT NOT NULL,
    replaced_at TEXT NOT NULL,
    paid_request_id INTEGER REFERENCES paid_requests(id)
  );
  CREATE INDEX profile_history_profile ON profile_history (profile_id);
  `,
  // 20: a first profile whose request or reply failed is asked for again the
  // next day, not on every run. The project has no row in profiles yet, so this
  // table does not refer to it.
  `
  CREATE TABLE profile_write_attempts (
    profile_id TEXT PRIMARY KEY,
    attempted_on TEXT NOT NULL
  );
  `,
  // 21: stop repeating failed profile writes after three failed days in a row;
  // reset when the project's material or the profile file changes.
  `
  ALTER TABLE profile_write_attempts ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE profile_write_attempts ADD COLUMN material_hash TEXT;
  ALTER TABLE profile_write_attempts ADD COLUMN profile_hash TEXT;
  `,
];

export type Db = DatabaseSync;

export function openDb(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "source-feed.sqlite"));
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
