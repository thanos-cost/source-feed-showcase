// What paid requests cost. Prices are US dollars per million tokens, from
// the providers' published price lists (checked 2026-11-29). A model missing here,
// or a reply without usage, has an unknown cost: it is never counted as zero.
const PER_MILLION: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  // TypeSafe's published price for Jev (checked 2026-11-29): input only; output tokens are free.
  "jev-1.14.0": { input: 0.042, output: 0 },
};

/** The cost of one reply from its reported token usage, or null when it cannot be known. */
export function costOfReply(model: string, reply: unknown): number | null {
  const price = PER_MILLION[model];
  const usage = (reply as { usage?: Record<string, unknown> } | null)?.usage;
  if (!price || !usage) return null;
  const input = usage["input_tokens"];
  const output = usage["output_tokens"];
  if (typeof input !== "number" || typeof output !== "number") return null;
  const cacheWrite = typeof usage["cache_creation_input_tokens"] === "number" ? (usage["cache_creation_input_tokens"] as number) : 0;
  const cacheRead = typeof usage["cache_read_input_tokens"] === "number" ? (usage["cache_read_input_tokens"] as number) : 0;
  return ((input + cacheWrite * 1.25 + cacheRead * 0.1) * price.input + output * price.output) / 1_000_000;
}

/** The most a request could cost, used to keep spending under the cap before it is sent. */
export function maxCostOfRequest(model: string, request: { max_tokens: number; system?: string; messages: { content: string }[] }): number {
  const price = PER_MILLION[model] ?? { input: 10, output: 50 };
  const chars = (request.system?.length ?? 0) + request.messages.reduce((n, m) => n + m.content.length, 0);
  const inputTokens = Math.ceil(chars / 2) + 50; // generous: real text averages about 4 characters per token
  return (inputTokens * price.input + request.max_tokens * price.output) / 1_000_000;
}

/** Dollars for the page and messages: cents to two places, smaller sums to one significant figure, so $0.0009 is not shown as $0.00. */
export function formatUsd(usd: number): string {
  if (usd === 0) return "$0.00";
  if (usd >= 0.01) return `$${usd.toFixed(2)}`;
  return `$${Number(usd.toPrecision(1))}`;
}

/**
 * What a typical request costs, for the page to show before the owner asks:
 * about 3,000 tokens in and 1,200 out (thinking included), the size of the
 * briefings recorded on 2026-11-29. Null for a model without a price.
 */
export function typicalCostUsd(model: string, inputTokens = 3000, outputTokens = 1200): number | null {
  const price = PER_MILLION[model];
  return price ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000 : null;
}

/** Parallel Search, US dollars per request with up to 10 results (docs.parallel.ai pricing, checked 2026-11-29). */
const PARALLEL_PER_REQUEST: Record<string, number> = { turbo: 0.001, fast: 0.001, basic: 0.005, advanced: 0.005 };
const PARALLEL_PER_EXTRA_RESULT = 0.001;

/** The most a search request could cost. */
export function maxCostOfSearch(request: { mode: string; advanced_settings: { max_results: number } }): number {
  const base = PARALLEL_PER_REQUEST[request.mode] ?? 0.005;
  return base + Math.max(0, request.advanced_settings.max_results - 10) * PARALLEL_PER_EXTRA_RESULT;
}

/**
 * The cost of one search from the usage the service reported (sku_search
 * counts), or null when the response has no usage. Results beyond ten would
 * be billed extra; requests here ask for at most ten.
 */
export function costOfSearch(mode: string, reply: unknown): number | null {
  const base = PARALLEL_PER_REQUEST[mode];
  const usage = (reply as { usage?: unknown } | null)?.usage;
  if (base === undefined || !Array.isArray(usage)) return null;
  const searches = usage.find((u) => (u as { name?: unknown })?.name === "sku_search") as { count?: unknown } | undefined;
  return typeof searches?.count === "number" ? searches.count * base : null;
}
