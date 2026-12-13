// The production ModelClient, using the official Anthropic SDK. Built only by
// src/cli.ts, with the key read from the owner's private secrets file.
import Anthropic from "@anthropic-ai/sdk";
import type { ModelClient, ModelRequest, ModelReply } from "./model-client.ts";

export function createAnthropicClient(apiKey: string): ModelClient {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  return {
    async send(request: ModelRequest): Promise<ModelReply> {
      const message = await client.messages.create(request);
      return JSON.parse(JSON.stringify(message)) as ModelReply;
    },
  };
}
