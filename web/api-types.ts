// Shapes returned by the page's interface (src/server/api.ts). Shared by the
// server and the React page.
export type Reaction = "up" | "down" | "neutral";

export type EntryView = {
  itemId: number;
  title: string;
  url: string;
  type: string;
  source: string;
  publishedAt: string | null;
  age: string;
  reaction: Reaction;
  /** When the current reaction was given (ISO time), or null when neutral. */
  reactedAt: string | null;
  saved: boolean;
  why: WhyView;
  /** The two-line note on why the item matters, when one was written. */
  note: string | null;
  /** The source's own summary, shown when there is no note. */
  summary: string | null;
  /** Collected before the edition's date: an earlier unshown item, as on a thin day. */
  fromEarlierDay: boolean;
  /** The briefing written on request (the rewrite when there is one), or null before the owner asks. */
  briefing: BriefingView | null;
  /** Set when focused search found the item: the query and the issue or question it answers. */
  foundBy: FoundByView | null;
};

export type FoundByView = { kind: "specific" | "broad"; query: string; answers: string };

/** A briefing's five parts, in the order the page shows them. */
export type BriefingSectionsView = { solves: string; try: string; community: string; evidence: string; risks: string };

export type BriefingView = {
  model: string;
  /** True for the stronger model's rewrite; a rewrite is asked for once. */
  rewrite: boolean;
  sections: BriefingSectionsView;
  /** What the briefing relied on. */
  sources: { label: string; url: string }[];
  /** False when no public discussion was found; the briefing then says so. */
  foundDiscussion: boolean;
  costUsd: number | null;
  writtenAt: string;
};

/** POST /api/briefing body. rewrite asks the stronger model to rewrite the kept briefing. */
export type BriefingRequest = { profileId: string; itemId: number; rewrite?: boolean };
/** 200 reply; failures reply with ErrorResponse and a plain message. */
export type BriefingResponse = { briefing: BriefingView };

/** "Why shown": the score, its parts, and the entry's rank among the profile's unshown items that day. Null when not measured. */
export type WhyView = {
  score: number | null;
  closeness: number | null;
  model: string | null;
  /**
   * What learning from the owner's thumbs added to the score. adjustment is null while the
   * project has too few reactions; the whole field is null when closeness was not measured.
   */
  learning: { adjustment: number | null; reactions: number } | null;
  /** Closeness to the nearest of the owner's questions, when the profile has any. */
  question?: number;
  /** Closeness to the nearest thing to avoid, when the profile has any. */
  avoid?: number;
  /**
   * The second ranking stage. score is the scorer's rating (0 to 1), null when the item has none;
   * the final score is weight x score + (1 - weight) x local, with average standing in for a missing
   * rating. disagree: the two stages placed this item far apart. Null when the stage did not run.
   */
  usefulness: { score: number | null; model: string | null; weight: number; local: number; average: number; disagree: boolean } | null;
  rank: number | null;
  poolSize: number | null;
  /** The edition's exploration pick, from outside the top of the ranking. */
  exploration: boolean;
};

/**
 * size: the places the edition had (null for editions made before sizes were recorded).
 * notice: a plain statement when the edition is empty or thinner than its size, else null.
 */
export type EditionView = {
  profile: { id: string; name: string };
  date: string;
  size: number | null;
  notice: string | null;
  entries: EntryView[];
};

/** date: the day shown (today unless ?date= asked for another). earlierDates: earlier days with editions, newest first. */
export type TodayResponse = {
  date: string;
  today: string;
  earlierDates: string[];
  editions: EditionView[];
  /** True while the server is refreshing the feed because the data was more than six hours old. */
  refreshing: boolean;
  /** When the last run finished (ISO time), or null if the feed has never run. */
  lastRunAt: string | null;
};

/** POST /api/reaction body and reply. "neutral" is the undo. */
export type ReactionRequest = { profileId: string; itemId: number; reaction: Reaction };
export type ReactionResponse = ReactionRequest;

export type SavedEntryView = {
  profile: { id: string; name: string };
  itemId: number;
  title: string;
  url: string;
  type: string;
  source: string;
  publishedAt: string | null;
  age: string;
  savedAt: string;
  /** The date of the edition the entry was saved from. */
  editionDate: string;
};

export type SavedResponse = { entries: SavedEntryView[] };

/** Allowed range for a project's items per day. */
export const MIN_EDITION_SIZE = 1;
export const MAX_EDITION_SIZE = 50;

/** True for a whole number an edition size may be. */
export function isEditionSize(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_EDITION_SIZE && value <= MAX_EDITION_SIZE;
}

/** A project found in the projects folder. on: whether it gets a feed. hasProfile: whether its profile file exists. profileEmpty: whether an existing profile file has no summary, search terms or other text yet. profileWriting: whether the paid switch that lets a run write a missing profile is on. profileWriteStopped: whether profile writing stopped after three failed days in a row. focusedSearch: whether its richer context may go to a model for focused search. editionSize: the items its next edition holds. */
export type ProjectView = {
  id: string;
  name: string;
  on: boolean;
  hasProfile: boolean;
  profileEmpty: boolean;
  profileWriting: boolean;
  profileWriteStopped: boolean;
  focusedSearch: boolean;
  editionSize: number;
};

export type ProjectsResponse = { folder: string | null; projects: ProjectView[] };
export type SourceHealth = "new" | "healthy" | "failing";
export type MomentView = { at: string; age: string };

export type SourceView = {
  id: number;
  url: string;
  name: string | null;
  health: SourceHealth;
  lastSuccess: MomentView | null;
  lastFailure: MomentView | null;
  lastItem: MomentView | null;
  failureCount: number;
};

export type SourcesResponse = { sources: SourceView[] };
export type SourceResponse = { source: SourceView };
export type ErrorResponse = { error: string };

/** A paid feature's switch and the key it needs. The key's value is never sent. */
export type PaidFeatureView = {
  id: "notes" | "briefings" | "focusedSearch" | "scoring" | "profiles";
  name: string;
  on: boolean;
  key: string;
  keyPresent: boolean;
  /** Further keys the feature needs, when it needs more than one. */
  moreKeys?: { key: string; keyPresent: boolean }[];
};

export type PaidResponse = {
  month: string;
  capUsd: number;
  /** Known costs are summed; requests whose cost the provider did not report are counted, never shown as zero. */
  spent: { knownUsd: number; unknownRequests: number };
  features: PaidFeatureView[];
  /** What a typical briefing and a rewrite cost, shown before the owner asks for one; null when unknown. */
  briefingCostUsd: { write: number | null; rewrite: number | null };
};

/** A profile's editable parts, as in the profile file. Lists are one entry per line. */
export type ProfileParts = {
  approvedSummary: string;
  approvedSearchTerms: string[];
  questions: string[];
  avoid: string[];
};

/** empty: nothing written. unapproved: never approved. changed: edited since it was approved. */
export type ApprovalView = { status: "empty" | "unapproved" | "approved" | "changed"; approvedAt: string | null };

/** GET /api/profiles/:id. version fingerprints the file; send it back with an edit or approval. */
export type ProfileView = {
  id: string;
  name: string;
  file: string;
  version: string;
  parts: ProfileParts;
  approval: { summary: ApprovalView; searchTerms: ApprovalView };
};

/** POST /api/profiles/:id */
export type ProfileEditRequest = { version: string; parts: Partial<ProfileParts> };
/** POST /api/profiles/:id/approve */
export type ProfileApproveRequest = { version: string; part: "summary" | "searchTerms" };

/** One day of focused search for a project: how many different items the searches found. */
export type SearchDayView = { date: string; items: number };

/** GET /api/searches?project=ID: the days focused search ran, newest first, and why the model wrote no searches on a day it failed. */
export type SearchesResponse = { days: SearchDayView[]; failedDays: { date: string; reason: string }[] };

/** An item focused search found. score: the project's ranking score for it (0 to 1), null when it was not ranked. */
export type FoundItemView = { itemId: number; title: string; url: string; publishedAt: string | null; score: number | null };

/** GET /api/searches/items?project=ID&date=YYYY-MM-DD: what that day's searches found, best score first. */
export type FoundItemsResponse = { date: string; items: FoundItemView[] };
