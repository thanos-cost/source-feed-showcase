// The production JevClient: one POST to TypeSafe's System One endpoint. Built
// only by src/cli.ts, with the key read from the owner's secrets file. Errors
// never include the key or the request body.
import type { JevClient, JevRequest } from "./jev-scorer.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
const MAX_REPLY_BYTES = 1_000_000;

export type HttpPost = (url: string, init: RequestInit) => Promise<Response>;

export function createJevClient(apiKey: string, post: HttpPost = fetch, timeoutMs = 60_000): JevClient {
  return {
    async send(request: JevRequest): Promise<unknown> {
      const response = await post(JEV_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(request),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`Jev answered HTTP ${response.status}`);
      if (text.length > MAX_REPLY_BYTES) throw new Error("Jev reply is too large");
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error("Jev reply is not JSON");
      }
    },
  };
}
