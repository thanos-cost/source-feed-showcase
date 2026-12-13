/**
 * The engine's only way to reach a language model. Like Fetcher, it is passed
 * in: src/cli.ts builds the real one (anthropic-client.ts) and tests pass a
 * client that replays recorded real replies (test/support/recorded-model.ts).
 */
export type ModelRequest = {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: "user"; content: string }[];
  output_config?: { effort: "low" | "medium" | "high" };
};

/**
 * A model reply as the provider returned it, kept as plain JSON so it can be
 * stored and replayed unchanged. Callers read it leniently (see notes.ts).
 */
export type ModelReply = unknown;

export type ModelClient = {
  /** Send one request. Throws when the provider answers with an error or cannot be reached. */
  send(request: ModelRequest): Promise<ModelReply>;
};
