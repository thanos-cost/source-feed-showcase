// The production SearchClient: Parallel's Search API. Built only by
// src/cli.ts, with the key read from the owner's private secrets file.
// The key goes in a request header and is never logged or stored.
import type { SearchClient, SearchReply, SearchRequest } from "./search-client.ts";

const MAX_ERROR_TEXT = 60;

export const PARALLEL_SEARCH_URL = "https://api.parallel.ai/v1/search";

export function createParallelClient(apiKey: string, fetchImpl: typeof fetch = fetch): SearchClient {
  return {
    async search(request: SearchRequest): Promise<SearchReply> {
      const res = await fetchImpl(PARALLEL_SEARCH_URL, {
        method: "POST",
        headers: { "x-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Parallel search answered HTTP ${res.status}: ${safeExcerpt(text)}`);
      try {
        return JSON.parse(text) as SearchReply;
      } catch {
        throw new Error("Parallel search reply is not JSON");
      }
    },
  };
}

/** A short, single-line excerpt of provider text for an error message. */
function safeExcerpt(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_TEXT);
}
