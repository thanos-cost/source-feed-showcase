// The keys that merge one item seen from two sources: its canonical link and
// its normalised title.

const ARXIV_ID = String.raw`(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})`;
const ARXIV_PAGE = new RegExp(String.raw`^\/(?:abs|pdf|html)\/${ARXIV_ID}(?:v\d+)?(?:\.pdf)?\/?$`);
const HF_PAPER = new RegExp(String.raw`^\/papers\/${ARXIV_ID}\/?$`);

/** The canonical link. A paper's arXiv, PDF and Hugging Face pages all share its arXiv abstract link, without version. */
export function canonicalUrl(raw: string): string {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const arxiv =
    (host === "arxiv.org" || host === "export.arxiv.org") ? ARXIV_PAGE.exec(url.pathname) : host === "huggingface.co" ? HF_PAPER.exec(url.pathname) : null;
  if (arxiv) return `https://arxiv.org/abs/${arxiv[1]}`;
  url.hash = "";
  url.hostname = host;
  if (url.protocol === "http:") url.protocol = "https:";
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || key === "fbclid" || key === "gclid") url.searchParams.delete(key);
  }
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  return url.toString();
}

/**
 * The normalised title: letters and digits only, lower case, single spaces, without the
 * trailing labels Hacker News adds ("[pdf]", "[video]", "(2020)"). Empty when nothing is left,
 * and an empty key never merges.
 */
export function titleKey(title: string): string {
  let t = title.normalize("NFKC").toLowerCase().trim();
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(/\s*(\[(pdf|video|audio)\]|\((\d{4}|pdf|video)\))$/u, "").trim();
  }
  return t.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
