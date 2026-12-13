// The production Fetcher. It refuses anything that is not public http(s),
// checks every redirect hop the same way, and stops reading at a size limit.
import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import type { Fetcher } from "./fetcher.ts";

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
export type Transport = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export type GuardedFetcherOptions = {
  lookup?: Lookup;
  transport?: Transport;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  userAgent?: string;
};

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const)
  blocked.addSubnet(net, prefix, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPrivateAddress(mapped[1]!);
  const family = isIP(address);
  if (family === 0) return true;
  return blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export function createGuardedFetcher(options: GuardedFetcherOptions = {}): Fetcher {
  const lookup: Lookup = options.lookup ?? ((host) => dnsLookup(host, { all: true }));
  const userAgent = options.userAgent ?? "source-feed (personal feed reader)";
  const transport: Transport =
    options.transport ??
    ((url, init) => fetch(url, { ...init, redirect: "manual", headers: { "user-agent": userAgent } }));
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxRedirects = options.maxRedirects ?? 5;

  async function assertPublic(raw: string): Promise<URL> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`Refused: not a valid URL: ${raw}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`Refused: ${url.protocol} is not http(s)`);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (host === "localhost" || host.endsWith(".localhost")) throw new Error(`Refused: ${host} is a private address`);
    const addresses = isIP(host) ? [host] : (await lookup(host)).map((a) => a.address);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new Error(`Refused: ${host} is a private address`);
    return url;
  }

  return {
    async fetchText(start) {
      const signal = AbortSignal.timeout(timeoutMs);
      let current = start;
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const url = await assertPublic(current);
        const response = await transport(url.toString(), { signal });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location) throw new Error(`Redirect without a location from ${url}`);
          current = new URL(location, url).toString();
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`HTTP ${response.status} from ${url}`);
        }
        return readLimited(response, maxBytes);
      }
      throw new Error(`Too many redirects from ${start}`);
    },
  };
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new Error(`Response too large: ${declared} bytes, limit ${maxBytes}`);
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Response too large: over ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
