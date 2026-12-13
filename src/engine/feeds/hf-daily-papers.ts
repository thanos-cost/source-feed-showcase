// Hugging Face daily papers (https://huggingface.co/api/daily_papers): a JSON
// list of the papers picked for the day. Lenient: entries without an arXiv id
// or a title are skipped and unknown fields are ignored.
import type { ParsedEntry, ParsedFeed } from "./parse-feed.ts";
import { list, obj, str } from "./json-fields.ts";

export function parseHfDailyPapers(body: string): ParsedFeed {
  const doc = JSON.parse(body) as unknown;
  if (!Array.isArray(doc)) throw new Error("Not a Hugging Face daily papers response");
  const entries: ParsedEntry[] = [];
  for (const raw of list(doc)) {
    const paper = obj(obj(raw)?.["paper"]);
    const id = str(paper?.["id"]);
    const title = str(paper?.["title"]) ?? str(obj(raw)?.["title"]);
    if (!id || !title || !/^[\w./-]+$/.test(id)) continue;
    const entry: ParsedEntry = { title, url: `https://huggingface.co/papers/${id}`, type: "paper" };
    const published = date(str(paper?.["publishedAt"]));
    if (published) entry.publishedAt = published;
    const summary = str(paper?.["summary"]);
    if (summary) entry.summary = summary;
    entries.push(entry);
  }
  return { title: "Hugging Face daily papers", entries };
}

function date(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
