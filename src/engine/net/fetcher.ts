/**
 * The engine's only way to reach the outside world. Every stage that needs
 * the network receives a Fetcher; nothing calls `fetch` directly.
 * Production uses `createGuardedFetcher` (guarded-fetcher.ts); tests pass
 * a fetcher that serves recorded responses.
 */
export type Fetcher = {
  /** Fetch a URL and return its body as text. Throws on any refusal or failure. */
  fetchText(url: string): Promise<string>;
};
