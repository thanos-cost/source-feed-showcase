// The owner's settings, read from config.json in the data folder.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STARTER_SOURCES } from "./starter-sources.ts";
import { RESULTS_PER_SEARCH, SEARCH_MODE, SEARCHES_PER_DAY } from "./focused-search-prompt.ts";
import type { SearchMode } from "./search/search-client.ts";
import { isEditionSize, MAX_EDITION_SIZE, MIN_EDITION_SIZE } from "../../web/api-types.ts";

export { isEditionSize, MAX_EDITION_SIZE, MIN_EDITION_SIZE };

/** A project found in the projects folder (see projects/discover.ts). */
export type ProjectConfig = { id: string; name: string; path: string };
export type FeedConfig = { url: string; name?: string };
/**
 * Focused search settings for one profile (#68). searchesPerDay: broad standing
 * queries run each day (default 4); resultsPerSearch (default 10); tier: Parallel's
 * search mode (default "fast", the cheapest; "basic" or "advanced" cost more).
 */
export type FocusedSearchSettings = { searchesPerDay: number; resultsPerSearch: number; tier: SearchMode };
/** The owner's settings for one profile. editionSize: how many items its edition holds (default 5). */
export type ProfileSettings = { editionSize?: number; focusedSearch?: Partial<FocusedSearchSettings> };
/** Paid features: each is off until the owner switches it on, all under one monthly cap. */
/** focusedSearch: query writing and web search; each project must also be switched on for it on the Profiles page. */
/** profiles: a model writes a switched-on project's profile from the project's own material, and rewrites it when the project has changed a lot. */
export type PaidConfig = { monthlyCapUsd: number; notes: boolean; briefings: boolean; focusedSearch: boolean; scoring: boolean; profiles: boolean };
/**
 * The second ranking stage. dailyLimit: candidates per profile per day sent to the scorer,
 * chosen by local score. weight: the scorer's share of the final score (the local score has the rest).
 */
export type ScoringConfig = { dailyLimit: number; weight: number };
/**
 * projectsFolder: the folder whose sub-folders are the owner's projects.
 * profiles: per-profile settings, keyed by profile id.
 */
export type Config = {
  timeZone: string;
  projectsFolder?: string;
  feeds: FeedConfig[];
  /** New GitHub repositories for each switched-on profile's approved search terms; free, on unless set to false. */
  repositorySearch: boolean;
  paid: PaidConfig;
  scoring: ScoringConfig;
  profiles: Record<string, ProfileSettings>;
  /**
   * Extra host names the page server answers to besides the loopback names, such as
   * the Mac's Tailscale name (owner-mac.tail1234.ts.net). Writes from these names are
   * accepted only from their https:// origin.
   */
  allowedHosts: string[];
  /** Where Desk (the task app) listens; the Send to Desk button posts items here. */
  deskUrl: string;
};

export const DEFAULT_MONTHLY_CAP_USD = 5;
export const DEFAULT_DESK_URL = "http://127.0.0.1:7780";
export const DEFAULT_SCORING: ScoringConfig = { dailyLimit: 200, weight: 0.7 };

export function readConfig(dataDir: string): Config {
  // A brand-new data folder has no config.json yet; every setting then takes its default.
  const file = join(dataDir, "config.json");
  const raw = (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}) as Partial<Omit<Config, "paid" | "scoring">> & {
    paid?: Partial<PaidConfig>;
    scoring?: Partial<ScoringConfig>;
  };
  const cap = raw.paid?.monthlyCapUsd;
  const limit = raw.scoring?.dailyLimit;
  const weight = raw.scoring?.weight;
  return {
    timeZone: raw.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(raw.projectsFolder ? { projectsFolder: raw.projectsFolder } : {}),
    // No "feeds" key at all means the starter set; an empty list means none.
    feeds: raw.feeds ?? STARTER_SOURCES,
    repositorySearch: raw.repositorySearch !== false,
    paid: {
      monthlyCapUsd: typeof cap === "number" && cap >= 0 ? cap : DEFAULT_MONTHLY_CAP_USD,
      notes: raw.paid?.notes === true,
      briefings: raw.paid?.briefings === true,
      focusedSearch: raw.paid?.focusedSearch === true,
      scoring: raw.paid?.scoring === true,
      profiles: raw.paid?.profiles === true,
    },
    scoring: {
      dailyLimit: Number.isInteger(limit) && limit! >= 0 ? limit! : DEFAULT_SCORING.dailyLimit,
      weight: typeof weight === "number" && weight >= 0 && weight <= 1 ? weight : DEFAULT_SCORING.weight,
    },
    profiles: raw.profiles ?? {},
    allowedHosts: Array.isArray(raw.allowedHosts)
      ? raw.allowedHosts.filter((h): h is string => typeof h === "string").map((h) => h.trim().toLowerCase().replace(/\.$/, "")).filter((h) => h !== "")
      : [],
    deskUrl: typeof raw.deskUrl === "string" && raw.deskUrl.trim() !== "" ? raw.deskUrl.trim().replace(/\/+$/, "") : DEFAULT_DESK_URL,
  };
}

/** A profile's edition size: a whole number from 1 to 50, or the default when unset or invalid. */
export function editionSize(config: Config, profileId: string, fallback: number): number {
  const size = config.profiles[profileId]?.editionSize;
  return isEditionSize(size) ? size : fallback;
}

/**
 * Stores a profile's edition size in config.json, keeping every other setting as it is.
 * The file is replaced in one step, so a reader never sees half of it.
 */
export function setEditionSize(dataDir: string, profileId: string, size: number): void {
  const file = join(dataDir, "config.json");
  const raw = (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}) as { profiles?: Record<string, ProfileSettings> };
  raw.profiles = { ...raw.profiles, [profileId]: { ...raw.profiles?.[profileId], editionSize: size } };
  const draft = `${file}.tmp`;
  writeFileSync(draft, `${JSON.stringify(raw, null, 2)}\n`);
  renameSync(draft, file);
}

const TIERS: SearchMode[] = ["turbo", "fast", "basic", "advanced"];

/** A profile's focused search settings; each invalid or unset value takes its default. */
export function focusedSearchSettings(config: Config, profileId: string): FocusedSearchSettings {
  const raw = config.profiles[profileId]?.focusedSearch ?? {};
  const whole = (n: unknown, min: number, max: number, fallback: number) =>
    typeof n === "number" && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  return {
    searchesPerDay: whole(raw.searchesPerDay, 0, 10, SEARCHES_PER_DAY),
    resultsPerSearch: whole(raw.resultsPerSearch, 1, 40, RESULTS_PER_SEARCH),
    tier: TIERS.includes(raw.tier as SearchMode) ? (raw.tier as SearchMode) : SEARCH_MODE,
  };
}
