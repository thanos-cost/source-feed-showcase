// Lenient RSS 2.0 / Atom parser. Unknown elements are ignored, entries
// without a usable link or title are skipped, and nothing is rejected for
// carrying extra fields.
import { XMLParser, XMLValidator } from "fast-xml-parser";

export const MAX_FEED_BYTES = 5 * 1024 * 1024;

/** The kinds of item the pool holds. */
export type ItemType = "article" | "paper" | "discussion" | "release" | "video" | "podcast" | "repository";
/** type is set when the entry itself says what it is (an audio enclosure is a podcast episode). */
export type ParsedEntry = { title: string; url: string; publishedAt?: Date; summary?: string; type?: ItemType };
export type ParsedFeed = { title?: string; entries: ParsedEntry[] };

export class FeedTooLargeError extends Error {}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  textNodeName: "#text",
  processEntities: true,
  htmlEntities: true,
  // Never expand entities declared inside the document (billion-laughs style input).
  // fast-xml-parser ignores DOCTYPE entities unless enabled.
});

export function parseFeed(xml: string, maxBytes = MAX_FEED_BYTES): ParsedFeed {
  if (Buffer.byteLength(xml, "utf8") > maxBytes) throw new FeedTooLargeError(`Feed is larger than ${maxBytes} bytes`);
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error(`Feed is not well-formed XML: ${valid.err.msg} (line ${valid.err.line})`);
  const doc = parser.parse(xml) as Record<string, unknown>;
  const rss = obj(doc["rss"]);
  if (rss) return parseRss(obj(rss["channel"]) ?? {});
  const atom = obj(doc["feed"]);
  if (atom) return parseAtom(atom);
  const rdf = obj(doc["rdf:RDF"]);
  if (rdf) return parseRss({ ...(obj(rdf["channel"]) ?? {}), item: rdf["item"] });
  throw new Error("Not an RSS or Atom feed");
}

function parseRss(channel: Record<string, unknown>): ParsedFeed {
  const entries: ParsedEntry[] = [];
  for (const raw of list(channel["item"])) {
    const item = obj(raw);
    if (!item) continue;
    const title = text(item["title"]);
    const media = enclosure(item["enclosure"]);
    const url = text(item["link"]) ?? permalinkGuid(item["guid"]) ?? media?.url;
    if (!title || !url) continue;
    const entry = withOptional({ title, url }, date(text(item["pubDate"]) ?? text(item["dc:date"])), text(item["description"]));
    if (media?.type) entry.type = media.type;
    entries.push(entry);
  }
  return { title: text(channel["title"]), entries };
}

function parseAtom(feed: Record<string, unknown>): ParsedFeed {
  const entries: ParsedEntry[] = [];
  for (const raw of list(feed["entry"])) {
    const entry = obj(raw);
    if (!entry) continue;
    const title = text(entry["title"]);
    const url = atomLink(entry["link"]);
    if (!title || !url) continue;
    entries.push(
      withOptional(
        { title, url },
        date(text(entry["published"]) ?? text(entry["updated"])),
        text(entry["summary"]) ?? text(entry["content"]) ?? text(obj(entry["media:group"])?.["media:description"]),
      ),
    );
  }
  return { title: text(feed["title"]), entries };
}

function withOptional(entry: ParsedEntry, publishedAt?: Date, summary?: string): ParsedEntry {
  if (publishedAt) entry.publishedAt = publishedAt;
  if (summary) entry.summary = summary;
  return entry;
}

/** An RSS enclosure: audio makes the item a podcast episode, video a video. */
function enclosure(value: unknown): { url?: string; type?: ItemType } | undefined {
  const e = list(value).map(obj).find((x) => x && typeof x["@url"] === "string");
  if (!e) return undefined;
  const mime = typeof e["@type"] === "string" ? e["@type"] : "";
  const type: ItemType | undefined = mime.startsWith("audio/") ? "podcast" : mime.startsWith("video/") ? "video" : undefined;
  const url = text(e["@url"]);
  return { ...(url ? { url } : {}), ...(type ? { type } : {}) };
}

function atomLink(value: unknown): string | undefined {
  const links = list(value).map(obj).filter((l): l is Record<string, unknown> => !!l);
  const alternate = links.find((l) => !l["@rel"] || l["@rel"] === "alternate") ?? links[0];
  return alternate ? text(alternate["@href"]) : undefined;
}

function permalinkGuid(value: unknown): string | undefined {
  const guid = obj(value);
  if (guid && guid["@isPermaLink"] === "false") return undefined;
  const t = text(value);
  return t && /^https?:\/\//.test(t) ? t : undefined;
}

function list(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function obj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return text(value[0]);
  const o = obj(value);
  return o ? text(o["#text"]) : undefined;
}

function date(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
