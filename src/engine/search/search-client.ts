/**
 * The engine's only way to reach a web search service. Like ModelClient, it is
 * passed in: src/cli.ts builds the real one (parallel-client.ts) and tests pass
 * a client that replays recorded real responses (recordedSearch in test/support/world.ts).
 */
export type SearchMode = "turbo" | "fast" | "basic" | "advanced";

/** A Parallel Search request body (POST /v1/search). */
export type SearchRequest = {
  objective: string;
  search_queries: string[];
  mode: SearchMode;
  max_chars_total: number;
  advanced_settings: { max_results: number; source_policy?: { after_date: string } };
};

/** The response as the service returned it, kept as plain JSON so it can be stored and replayed. Read leniently. */
export type SearchReply = unknown;

export type SearchClient = {
  /** Run one search. Throws when the service answers with an error or cannot be reached. */
  search(request: SearchRequest): Promise<SearchReply>;
};
